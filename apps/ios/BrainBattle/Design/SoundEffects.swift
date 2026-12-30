import AVFoundation
import UIKit

/// Bundled UI samples and synthesized gameplay cues. Hardware setup never blocks UI.
@MainActor final class SoundEffects {
  enum Effect: CaseIterable, Hashable, Sendable {
    case flip, correct, incorrect, heartLoss, completion, menu
    nonisolated var sample: (name: String, volume: Float)? {
      switch self {
      case .menu: ("menu-click", 0.45)
      case .incorrect: ("incorrect-action", 0.65)
      default: nil
      }
    }
  }
  static let shared = SoundEffects()
  nonisolated static let preferenceKey = "soundEffectsEnabled"
  private let queue=DispatchQueue(label:"brain-battle.sound-effects",qos:.userInteractive)
  private let playback=SoundPlayback()
  private let gate=SoundScopeGate()
  private var scope:UUID?
  private var consumed=Set<String>()
  private var interrupted=false
  private var lastPlayed:TimeInterval=0
  private var observer:NSObjectProtocol?
  private init() {
    observer=NotificationCenter.default.addObserver(forName:AVAudioSession.interruptionNotification,object:nil,queue:.main) { [weak self] note in
      let began=(note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
      Task { @MainActor in self?.interrupted=began;if began {self?.stop()} }
    }
  }
  func preload() {
    guard enabled else { return }
    queue.async { [playback] in playback.prepare { true } }
  }
  private var enabled: Bool { UserDefaults.standard.object(forKey: Self.preferenceKey) as? Bool ?? true }
  func menu() { playAction(.menu) }
  func incorrect() { playAction(.incorrect) }
  private func playAction(_ effect: Effect) {
    guard enabled, !interrupted, UIApplication.shared.applicationState == .active else { return }
    let started = ProcessInfo.processInfo.systemUptime
    queue.async { [playback] in
      playback.play(effect) {
        ProcessInfo.processInfo.systemUptime - started < 0.25 &&
          (UserDefaults.standard.object(forKey: SoundEffects.preferenceKey) as? Bool ?? true)
      }
    }
  }
  func begin(_ id:UUID) {
    // An interruption's .ended notification is not guaranteed; a new game scope must not stay muted.
    guard scope != id else {return};scope=id;consumed=[];interrupted=false
    let token=gate.set(id)
    queue.async { [playback,gate] in playback.stop(preservingMenu: true);playback.prepare {gate.matches(id,token)} }
  }
  func end(_ id:UUID) {
    guard scope == id else {return};scope=nil;_ = gate.set(nil)
    queue.async { [playback] in playback.stop(deactivate: true, preservingMenu: true) }
  }
  func stop() {
    _ = gate.set(scope)
    queue.async { [playback] in playback.stop(deactivate:true) }
  }
  func play(_ effect:Effect,scope id:UUID,event:String) {
    guard scope == id,UIApplication.shared.applicationState == .active,!interrupted,
      (UserDefaults.standard.object(forKey:Self.preferenceKey) as? Bool ?? true),consumed.insert(event).inserted else {return}
    let now=ProcessInfo.processInfo.systemUptime
    if effect != .incorrect && effect != .heartLoss && effect != .completion && now-lastPlayed < 0.035 {return}
    lastPlayed=now;let token=gate.current()
    queue.async { [playback,gate] in
      playback.play(effect) {gate.matches(id,token) && ProcessInfo.processInfo.systemUptime-now <= 0.25 && (UserDefaults.standard.object(forKey:SoundEffects.preferenceKey) as? Bool ?? true)}
    }
  }
  nonisolated static func wave(_ effect: Effect) -> Data? {
    let duration: Double
    let frequency: (Double) -> Double
    switch effect {
    case .flip: duration = 0.045; frequency = { 1100 - 700 * $0 }
    case .correct: duration = 0.07; frequency = { 1050 + 250 * $0 }
    case .heartLoss: duration = 0.18; frequency = { 520 - 260 * $0 }
    case .completion: duration = 0.22; frequency = { $0 < 0.45 ? 784 : 1047 }
    case .incorrect, .menu: return nil
    }
    let rate=44100, count=Int(duration*Double(rate))
    var samples=Data();samples.reserveCapacity(count*2)
    var phase=0.0
    for index in 0..<count {
      let t=Double(index)/Double(rate), u=t/duration
      phase += 2 * .pi * frequency(u)/Double(rate)
      let envelope=min(1,t/0.006)*pow(max(0,1-u),2)
      let amplitude=0.12*envelope*(sin(phase)+0.15*sin(phase*2))/1.15
      var sample=Int16(amplitude*Double(Int16.max)).littleEndian
      withUnsafeBytes(of:&sample){samples.append(contentsOf:$0)}
    }
    var result=Data()
    func ascii(_ value:String){result.append(contentsOf:value.utf8)}
    func integer<T:FixedWidthInteger>(_ value:T){var little=value.littleEndian;withUnsafeBytes(of:&little){result.append(contentsOf:$0)}}
    ascii("RIFF");integer(UInt32(36+samples.count));ascii("WAVEfmt ");integer(UInt32(16));integer(UInt16(1));integer(UInt16(1));integer(UInt32(rate));integer(UInt32(rate*2));integer(UInt16(2));integer(UInt16(16));ascii("data");integer(UInt32(samples.count));result.append(samples)
    return result
  }
}

/// All playback state is confined to SoundEffects' serial queue.
private nonisolated final class SoundPlayback: @unchecked Sendable {
  private var voices:[SoundEffects.Effect:[AVAudioPlayer]]=[:]
  private var sessionReady=false
  func prepare(valid:()->Bool) {
    guard valid() else {return}
    if !sessionReady {
      do {try AVAudioSession.sharedInstance().setCategory(.ambient,mode:.default);try AVAudioSession.sharedInstance().setActive(true);sessionReady=true}
      catch {return}
    }
    for effect in SoundEffects.Effect.allCases where voices[effect]?.isEmpty != false {
      guard valid() else {return}
      voices[effect]=(0..<2).compactMap { _ in
        guard valid() else {return nil}
        let player: AVAudioPlayer
        if let sample = effect.sample {
          guard let url = Bundle.main.url(forResource: sample.name, withExtension: "mp3"),
                let loaded = try? AVAudioPlayer(contentsOf: url) else {return nil}
          player = loaded
          player.volume = sample.volume
        } else {
          guard let data = SoundEffects.wave(effect), let loaded = try? AVAudioPlayer(data: data) else {return nil}
          player = loaded
          player.volume = 0.65
        }
        player.prepareToPlay();return player
      }
    }
  }
  func play(_ effect:SoundEffects.Effect,valid:()->Bool) {
    guard valid() else {return};prepare(valid:valid);guard valid(),sessionReady else {return}
    if effect == .heartLoss || effect == .completion {stop()}
    let playing=voices.values.flatMap{$0}.filter(\.isPlaying)
    if playing.count >= 3 {playing.first?.stop()}
    guard let player=voices[effect]?.first(where:{!$0.isPlaying}) ?? voices[effect]?.first else {return}
    player.currentTime=0;player.play()
  }
  func stop(deactivate: Bool = false, preservingMenu: Bool = false) {
    for (effect, players) in voices where !preservingMenu || effect != .menu {
      for player in players { player.stop() }
    }
    if preservingMenu && voices[.menu]?.contains(where: { $0.isPlaying }) == true { return }
    if deactivate {try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation);sessionReady=false}
  }
}

/// Invalidate queued work synchronously when a screen exits or effects are disabled.
private nonisolated final class SoundScopeGate: @unchecked Sendable {
  private let lock=NSLock()
  private var scope:UUID?
  private var generation=0
  func set(_ id:UUID?)->Int {lock.lock();defer{lock.unlock()};scope=id;generation+=1;return generation}
  func current()->Int {lock.lock();defer{lock.unlock()};return generation}
  func matches(_ id:UUID,_ token:Int)->Bool {lock.lock();defer{lock.unlock()};return scope == id && generation == token}
}
