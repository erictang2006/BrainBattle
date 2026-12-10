import SwiftUI
import UIKit

/// A single UIKit drawing surface avoids an animated SwiftUI color transaction.
/// Color, text and the monotonic start are committed in the same drawing callback.
struct ReactionTapArea: UIViewRepresentable {
  let waitMs: Double
  var scheduledGreenAt: Double? = nil
  var remoteCue = false
  let onResult: (String, Int?) -> Void
  func makeUIView(context: Context) -> ReactionSurface {
    ReactionSurface(waitMs: waitMs, scheduledGreenAt: remoteCue ? nil : scheduledGreenAt,
      waitForServer: remoteCue, onResult: onResult)
  }
  func updateUIView(_ view: ReactionSurface, context: Context) {
    view.onResult = onResult
    if remoteCue, scheduledGreenAt != nil { view.releaseCue() }
  }
  static func dismantleUIView(_ view: ReactionSurface, coordinator: ()) { view.stop() }
}

final class ReactionSurface: UIView {
  private var scheduled: Double?
  private var timer: ReactionTimer
  private var link: CADisplayLink?
  private var message = "Wait for green."
  private var announcedGreen = false
  var onResult: (String, Int?) -> Void
  init(waitMs: Double, scheduledGreenAt: Double? = nil, waitForServer: Bool = false, onResult: @escaping (String, Int?) -> Void)
  {
    scheduled = scheduledGreenAt
    timer = ReactionTimer(waitMs: waitMs, scheduledGreenAt: scheduledGreenAt, waitForServer: waitForServer)
    self.onResult = onResult
    super.init(frame: .zero)
    isOpaque = true
    isMultipleTouchEnabled = false
    isAccessibilityElement = true
    accessibilityIdentifier = "reactionTapArea"
    // Direct interaction lets VoiceOver users tap once, without a double-tap that inflates their time.
    accessibilityTraits = [.button, .allowsDirectInteraction]
    accessibilityLabel = message
    layer.cornerRadius = 28
    clipsToBounds = true
    // Deliver touch-down immediately, including inside the room's ScrollView.
    let touch = ReactionTouchRecognizer { [weak self] timestamp in
      self?.registerTap(at: timestamp)
    }
    addGestureRecognizer(touch)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil, link == nil, timer.phase != .finished {
      let display = CADisplayLink(target: self, selector: #selector(frameTick))
      display.add(to: .main, forMode: .common)
      link = display
      setNeedsDisplay()
    } else if window == nil {
      stop()
    }
  }
  func releaseCue() {
    guard timer.phase == .waiting, timer.scheduledGreenAt == nil else { return }
    timer.scheduledGreenAt = CACurrentMediaTime()
    setNeedsDisplay()
  }
  func stop() {
    link?.invalidate()
    link = nil
    timer.interrupt()
  }
  @objc private func frameTick() {
    let now = CACurrentMediaTime()
    if timer.expired(at: now) {
      resolve("timeout", nil)
    } else if timer.needsGreen(at: now) {
      setNeedsDisplay()
    }
  }
  override func draw(_ rect: CGRect) {
    let now = CACurrentMediaTime()
    if timer.phase == .waiting, let scheduled, now > scheduled + 0.15 {
      resolve("interrupted", nil)
      return
    }
    timer.rendered(at: now)
    let green = timer.phase == .green
    let color: UIColor =
      timer.phase == .finished
      ? UIColor(red: 0.88, green: 0.85, blue: 0.97, alpha: 1)
      : green
        ? UIColor(red: 0.26, green: 0.82, blue: 0.49, alpha: 1)
        : UIColor(red: 0.94, green: 0.36, blue: 0.37, alpha: 1)
    color.setFill()
    UIRectFill(bounds)
    if timer.phase != .finished { message = green ? "TAP!" : "Wait for green." }
    accessibilityLabel = message
    if green && !announcedGreen {
      announcedGreen = true
      UIAccessibility.post(notification: .announcement, argument: "Tap now")
    }
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = .center
    let font = UIFontMetrics(forTextStyle: .largeTitle)
      .scaledFont(for: .systemFont(ofSize: green ? 52 : 30, weight: .bold), maximumPointSize: 84)
    let text = NSAttributedString(
      string: message,
      attributes: [
        .font: font, .foregroundColor: UIColor.black, .paragraphStyle: paragraph,
      ])
    text.draw(
      in: CGRect(
        x: 12, y: (bounds.height - font.lineHeight) / 2,
        width: bounds.width - 24, height: font.lineHeight + 12))
  }
  override func accessibilityActivate() -> Bool {
    registerTap(at: CACurrentMediaTime())
    return true
  }
  private func registerTap(at now: Double) {
    guard let result = timer.tap(at: now) else { return }
    resolve(result.outcome, result.milliseconds)
  }
  private func resolve(_ outcome: String, _ ms: Int?) {
    message = outcome == "early" ? "Too Soon!" : ms.map { "\($0) ms" } ?? "1,000 ms penalty"
    stop()
    setNeedsDisplay()
    onResult(outcome, ms)
  }
}

/// A touch-down recognizer keeps UIScrollView from delaying the reaction tap.
private final class ReactionTouchRecognizer: UIGestureRecognizer {
  let onTouch: (Double) -> Void
  init(onTouch: @escaping (Double) -> Void) {
    self.onTouch = onTouch
    super.init(target: nil, action: nil)
    delaysTouchesBegan = false
    cancelsTouchesInView = true
  }
  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard state == .possible, let touch = touches.first else { return }
    state = .began
    onTouch(touch.timestamp)
  }
  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { state = .ended }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    state = .cancelled
  }
}
