import AVFoundation
import XCTest
import SwiftUI

@testable import BrainBattle

final class VisualMemoryTests: XCTestCase {
  private func player(
    phase: String = "prepare", lives: Int = 3,
    correct: [Int] = [], wrong: [Int] = []
  ) throws -> MemoryPlayer {
    let object: [String: Any] = [
      "playerId": "you", "level": 3, "attempt": 1, "lives": lives,
      "mistakes": wrong.count, "totalMistakes": wrong.count, "score": 2000,
      "gridSize": 4, "targetCount": 5, "phase": phase,
      "startsAt": 1000, "displayUntil": 2500, "correct": correct, "wrong": wrong,
    ]
    return try JSONDecoder().decode(
      MemoryPlayer.self,
      from: JSONSerialization.data(withJSONObject: object))
  }
  @MainActor func testReceiptRevisionDoesNotDiscardAnUnseenRoomUpdate() throws {
    let model = LiveRoomModel(code: "ABC234", playerID: "you",
      apiURL: URL(string: "https://api.example.invalid")!)
    var state = LiveSnapshot(matchNumber: 1, format: "visual-memory",
      memory: MemoryGame(startsAt: 1000, endsAt: nil, players: [try player(phase: "recall")]),
      id: "room", code: "ABC234", revision: 3, rulesVersion: 1, status: "running",
      hostId: "you", mode: "party", capacity: 8, lineup: [], roundCount: 1,
      expiresAt: 60_000, serverNow: 3000, players: [], standings: [], nextAt: nil,
      rematchCode: nil, round: nil)
    model.reconcile(state)
    let latest = try player(phase: "recall", correct: [0, 2], wrong: [4])
    model.reconcileMemory(MemoryUpdate(code: state.code, matchNumber: 1, revision: 5,
      startsAt: 1000, player: latest))
    model.reconcileMemory(MemoryUpdate(code: state.code, matchNumber: 1, revision: 4,
      startsAt: 1000, player: try player(phase: "recall", correct: [0])))
    state.revision = 4
    state.serverNow += 100
    model.reconcile(state)
    XCTAssertEqual(model.room?.revision, 4)
    XCTAssertEqual(model.memoryPlayer?.correct, [0, 2])
    XCTAssertEqual(model.memoryPlayer?.wrong, [4])
    state.revision = 6
    state.memory?.players = [try player(phase: "cleared", correct: [0, 2, 3])]
    model.reconcile(state)
    model.reconcileMemory(MemoryUpdate(code: state.code, matchNumber: 1, revision: 5,
      startsAt: 1000, player: latest))
    XCTAssertEqual(model.memoryPlayer?.phase, "cleared")
    XCTAssertEqual(model.memoryPlayer?.correct, [0, 2, 3])
  }

  func testObservationAndRecallFollowOriginalServerDeadlines() throws {
    let p = try player()
    XCTAssertEqual(p.phase(at: 999), "prepare")
    XCTAssertEqual(p.phase(at: 1000), "display")
    XCTAssertEqual(p.phase(at: 2499), "display")
    XCTAssertEqual(p.phase(at: 2500), "recall")
    XCTAssertFalse(p.canSelect(0, at: 2499))
    XCTAssertTrue(p.canSelect(0, at: 2500))
    let clock = ServerClock(serverMilliseconds: 1000, uptime: 10)
    XCTAssertEqual(p.phase(at: clock.milliseconds(uptime: 11.5)), "recall")
  }
  func testDuplicateSelectionsAndEliminatedPlayersAreDisabled() throws {
    let p = try player(phase: "recall", correct: [0, 2], wrong: [4])
    XCTAssertFalse(p.canSelect(0, at: 5000))
    XCTAssertFalse(p.canSelect(4, at: 5000))
    XCTAssertFalse(p.canSelect(-1, at: 5000))
    XCTAssertFalse(p.canSelect(16, at: 5000))
    XCTAssertTrue(p.canSelect(15, at: 5000))
    XCTAssertFalse(try player(phase: "finished", lives: 0).canSelect(1, at: 5000))
    for phase in ["cleared", "lifeLost", "finished"] {
      XCTAssertFalse(try player(phase: phase).canSelect(1, at: 5000))
    }
  }
  @MainActor func testGhostSelectionAndTerminalReceiptKeepTheRoomRevisionIndependent() throws {
    let model = LiveRoomModel(code: "ABC234", playerID: "you",
      apiURL: URL(string: "https://api.example.invalid")!)
    let ghost = try player(phase: "recall", lives: 0, wrong: [4, 5, 6, 7])
    XCTAssertTrue(ghost.canSelect(15, at: 3000, ghost: true))
    XCTAssertFalse(ghost.canSelect(4, at: 3000, ghost: true))
    XCTAssertFalse(ghost.canSelect(15, at: 3000))
    let standing = try JSONDecoder().decode(LiveStanding.self, from: Data(
      #"{"playerId":"you","points":0,"roundWins":0,"totalScore":0,"rank":3,"ghostPoints":0}"#.utf8))
    XCTAssertEqual(standing.ghostPoints, 0)
    let state = LiveSnapshot(matchNumber: 1, format: "visual-memory",
      memory: MemoryGame(startsAt: 1000, endsAt: nil, players: [ghost]),
      id: "room", code: "ABC234", revision: 3, rulesVersion: 1, status: "running",
      hostId: "other", mode: "party", capacity: 8, lineup: [], roundCount: 1,
      expiresAt: 60_000, serverNow: 3000, players: [], standings: [standing], nextAt: nil,
      rematchCode: nil, round: nil)
    model.reconcile(state)
    let cleared = try player(phase: "cleared", lives: 0, correct: [0, 1, 2, 3, 8])
    model.reconcileMemory(MemoryUpdate(code: state.code, matchNumber: 1, revision: 4,
      startsAt: 1000, player: cleared))
    XCTAssertEqual(model.memoryPlayer?.phase, "cleared")
    XCTAssertEqual(model.room?.revision, 3)
    XCTAssertNil(model.ghostIntroductionMatch)
  }
  func testLiveProjectionDecodesIndependentLifeCountersAndFinalResults() throws {
    let object: [String: Any] = [
      "startsAt": 1000, "endsAt": 121000,
      "players": [
        [
          "playerId": "a", "level": 4, "attempt": 2, "lives": 2, "mistakes": 1,
          "totalMistakes": 4, "score": 3016, "gridSize": 4, "targetCount": 6,
          "phase": "recall", "startsAt": 4000, "displayUntil": 5500, "correct": [2, 6],
          "wrong": [4],
        ],
        [
          "playerId": "b", "level": 2, "attempt": 3, "lives": 0, "mistakes": 0,
          "totalMistakes": 9, "score": 1001, "gridSize": 3, "targetCount": 4,
          "phase": "finished", "startsAt": 3000, "displayUntil": 4500, "correct": [], "wrong": [],
          "finishReason": "eliminated", "lifeLossReason": "mistakes",
        ],
      ],
    ]
    let game = try JSONDecoder().decode(
      MemoryGame.self,
      from: JSONSerialization.data(withJSONObject: object))
    XCTAssertEqual(game.players.map(\.lives), [2, 0])
    XCTAssertEqual(game.players.map(\.level), [4, 2])
    XCTAssertNil(game.players[0].highlighted)
    XCTAssertEqual(game.players[1].finishReason, "eliminated")
    XCTAssertEqual(game.players[1].lifeLossReason, "mistakes")
  }
  func testTapCarriesTurnIdentityAndNoClientScore() throws {
    let data = try JSONEncoder().encode(
      MemoryCommand(action: "memory-tap", level: 5, attempt: 2, tile: 6))
    let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(object["tile"] as? Int, 6)
    XCTAssertEqual(object["level"] as? Int, 5)
    XCTAssertEqual(object["attempt"] as? Int, 2)
    XCTAssertNil(object["score"])
    XCTAssertNil(object["lives"])
  }
  func testTapBatchKeepsTheOrderedPrefixAndItsMatchIdentity() throws {
    let command = MemoryCommand(matchNumber: 7, action: "memory-taps", level: 1, attempt: 2,
      tiles: [8, 1, 4, 2])
    let data = try JSONEncoder().encode(command)
    let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(object["tiles"] as? [Int], [8, 1, 4, 2])
    XCTAssertEqual(object["matchNumber"] as? Int, 7)
    XCTAssertEqual(object["attempt"] as? Int, 2)
    XCTAssertNil(object["tile"])
    XCTAssertNil(object["highlighted"])
  }
  private func fadingPlayer(phase: String = "prepare") throws -> MemoryPlayer {
    let object: [String: Any] = [
      "playerId":"you", "level":1, "attempt":1, "lives":3,
      "mistakes":0, "totalMistakes":0, "score":0, "gridSize":3, "targetCount":3,
      "phase":phase, "startsAt":1000, "fullyVisibleAt":1350, "fadeOutAt":2850,
      "displayUntil":3100, "correct":[], "wrong":[], "highlighted":[0,3,5],
    ]
    return try JSONDecoder().decode(MemoryPlayer.self,from:JSONSerialization.data(withJSONObject:object))
  }
  func testPatternFadesSurroundTheFullMemorizationIntervalAndLockInput() throws {
    let p = try fadingPlayer()
    for (time,opacity) in [(999.0,0.0),(1000,0),(1175,0.5),(1350,1),(2100,1),(2850,1),(2975,0.5),(3100,0)] {
      XCTAssertEqual(p.patternOpacity(at:time,reduceMotion:false),opacity,accuracy:0.001)
      XCTAssertEqual(p.canSelect(1,at:time),time >= 3100)
    }
    XCTAssertEqual(p.memorizationRemaining(at:1175),1)
    XCTAssertEqual(p.memorizationRemaining(at:1350),1)
    XCTAssertEqual(p.memorizationRemaining(at:2100),0.5)
    XCTAssertEqual(p.memorizationRemaining(at:2850),0)
    // An ahead-of-clock recall packet cannot unlock the still-fading grid.
    XCTAssertFalse(try fadingPlayer(phase:"recall").canSelect(1,at:3099))
  }
  func testPatternFadeReducedMotionAndSavedRoomFallback() throws {
    let p = try fadingPlayer()
    XCTAssertEqual(p.patternOpacity(at:999,reduceMotion:true),0)
    XCTAssertEqual(p.patternOpacity(at:1000,reduceMotion:true),1)
    XCTAssertEqual(p.patternOpacity(at:1175,reduceMotion:true),1)
    XCTAssertEqual(p.patternOpacity(at:2850,reduceMotion:true),0)
    XCTAssertFalse(p.canSelect(1,at:2975))
    let old = try player()
    XCTAssertNil(old.fullyVisibleAt)
    XCTAssertEqual(old.patternOpacity(at:1000,reduceMotion:false),1)
    XCTAssertEqual(old.patternOpacity(at:2500,reduceMotion:false),0)
    XCTAssertEqual(try fadingPlayer(phase:"lifeLost").patternOpacity(at:4000,reduceMotion:false),1)
  }
  @MainActor func testSimultaneousPatternFadeRenderingWithoutChangingResultFaces() throws {
    let p = try fadingPlayer()
    let stages = [1000.0,1175,1350,2850,2975,3100]
    let content = VStack(spacing:8) {
      ForEach(stages,id:\.self) { time in
        HStack(spacing:8) {
          ForEach(0..<3) { tile in
            MemoryFlipTile(correct:false,wrong:false,highlighted:tile != 1,pending:false,cornerRadius:9,enabled:false,
              highlightOpacity:tile == 1 ? 0 : p.patternOpacity(at:time,reduceMotion:false)) {}
              .frame(width:60,height:60)
          }
        }
      }
    }.padding(8)
    let renderer = ImageRenderer(content:content);renderer.scale=2
    let image = try XCTUnwrap(renderer.uiImage)
    let attachment = XCTAttachment(image:image);attachment.name="Simultaneous pattern fade stages";attachment.lifetime = .keepAlways;add(attachment)
  }
}

@MainActor final class FollowupTests: XCTestCase {
  func testCorrectTileIsFlatMintWithACheckmark() throws {
    let renderer=ImageRenderer(content:MemoryFlipTile(correct:true,wrong:false,highlighted:false,pending:false,cornerRadius:9,enabled:false,reduceMotionOverride:true){}.frame(width:80,height:80))
    renderer.scale=1
    let cg=try XCTUnwrap(renderer.uiImage?.cgImage)
    var pixels=[UInt8](repeating:0,count:80*80*4)
    let context=try XCTUnwrap(CGContext(data:&pixels,width:80,height:80,bitsPerComponent:8,bytesPerRow:320,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue))
    context.draw(cg,in:CGRect(x:0,y:0,width:80,height:80))
    func pixel(_ x:Int,_ y:Int) -> [UInt8] {Array(pixels[(y*80+x)*4..<(y*80+x)*4+4])}
    let mint=pixel(25,25)
    XCTAssertEqual(mint,[217,234,223,255],"Correct tiles use the mint fill, 0xD9EADF")
    let symbol=28...52
    var marked=0
    // Flat mint everywhere inside the border, apart from the checkmark in the middle.
    for y in 8...71 {for x in 8...71 {
      if symbol.contains(x) && symbol.contains(y) {if pixel(x,y) != mint {marked+=1}}
      else {XCTAssertEqual(pixel(x,y),mint)}
    }}
    XCTAssertGreaterThan(marked,20,"The correct tile should show its checkmark")
    let attachment=XCTAttachment(image:try XCTUnwrap(renderer.uiImage));attachment.name="Correct mint tile with checkmark";attachment.lifetime = .keepAlways;add(attachment)
  }
  func testWrongShakeHasStableLayoutAndReturnsExactlyToOrigin() {
    let size=CGSize(width:80,height:80)
    XCTAssertEqual(MemoryTileShake(progress:0).effectValue(size:size).m31,0)
    XCTAssertEqual(MemoryTileShake(progress:1).effectValue(size:size).m31,0)
    for n in 0...100 {XCTAssertLessThanOrEqual(abs(MemoryTileShake(progress:CGFloat(n)/100).effectValue(size:size).m31),6)}
  }
  func testOriginalSoundBuffersAreFiniteQuietPCMAndDistinct() throws {
    var sounds=Set<Data>()
    for effect in SoundEffects.Effect.allCases {
      if let sample = effect.sample {
        let url = try XCTUnwrap(Bundle.main.url(forResource: sample.name, withExtension: "mp3"))
        XCTAssertGreaterThan(try AVAudioPlayer(contentsOf: url).duration, 0)
        continue
      }
      let data=try XCTUnwrap(SoundEffects.wave(effect));XCTAssertEqual(String(data:data.prefix(4),encoding:.ascii),"RIFF")
      XCTAssertGreaterThan(data.count,44);XCTAssertLessThan(data.count,25000)
      let samples=Array(data.dropFirst(44));var maxAmplitude=0
      for i in stride(from:0,to:samples.count,by:2){let value=Int16(bitPattern:UInt16(samples[i])|UInt16(samples[i+1])<<8);maxAmplitude=max(maxAmplitude,abs(Int(value)))}
      XCTAssertGreaterThan(maxAmplitude,100);XCTAssertLessThan(maxAmplitude,5000);sounds.insert(data)
    }
    XCTAssertEqual(sounds.count,4)
  }
}
