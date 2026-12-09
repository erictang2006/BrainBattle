import XCTest
import SwiftUI

@testable import BrainBattle

final class NumberMemoryTests: XCTestCase {
  @MainActor func testSharedDigitFeedbackMarksPositionsMissingAndExtraDigits() {
    let wrong=NumberAnswerComparison.highlighted(original:"152",answer:"153")
    XCTAssertEqual(String(wrong.characters),"153")
    XCTAssertTrue(wrong.runs.contains{$0.foregroundColor == .green})
    XCTAssertTrue(wrong.runs.contains{$0.foregroundColor == .red})
    XCTAssertEqual(String(NumberAnswerComparison.highlighted(original:"152",answer:"15").characters),"15_")
    XCTAssertEqual(String(NumberAnswerComparison.highlighted(original:"152",answer:"1527").characters),"1527")
  }

  private func player(deadline: Double? = nil, phase: String = "display") throws
    -> NumberMemoryPlayer
  {
    var object: [String: Any] = [
      "playerId": "you", "level": 20, "completedLevel": 19, "score": 19000,
      "phase": phase, "startsAt": 1000, "displayUntil": 22000,
      "number": "12345678901234567890",
    ]
    if let deadline { object["answerDeadline"] = deadline }
    return try JSONDecoder().decode(
      NumberMemoryPlayer.self, from: JSONSerialization.data(withJSONObject: object))
  }
  func testHidesNumberAtExactDeadlineUsingMonotonicClock() throws {
    let p = try player()
    XCTAssertEqual(p.phase(at: 999), "prepare")
    XCTAssertEqual(p.phase(at: 1000), "display")
    XCTAssertEqual(p.phase(at: 21999), "display")
    XCTAssertFalse(p.canSubmit(at: 21999, endsAt: nil))
    XCTAssertEqual(p.phase(at: 22000), "recall")
    XCTAssertTrue(p.canSubmit(at: 22000, endsAt: nil))
    let clock = ServerClock(serverMilliseconds: 1000, uptime: 10)
    XCTAssertEqual(p.phase(at: clock.milliseconds(uptime: 31)), "recall")
    XCTAssertEqual(p.number, "12345678901234567890")
  }
  func testSoloHasNoAnswerTimeoutAndLiveClocksCannotExtend() throws {
    XCTAssertTrue(try player().canSubmit(at: 99_999_999, endsAt: nil))
    let live = try player(deadline: 52000)
    XCTAssertTrue(live.canSubmit(at: 51999, endsAt: 100000))
    XCTAssertEqual(live.phase(at: 52000), "waiting")
    XCTAssertFalse(live.canSubmit(at: 52000, endsAt: 100000))
    XCTAssertFalse(live.canSubmit(at: 30000, endsAt: 30000))
    for phase in ["cleared", "finished"] {
      XCTAssertFalse(try player(phase: phase).canSubmit(at: 30000, endsAt: nil))
    }
  }
  func testDelayedNumberUsesOneBoundedPresentationDeadline() throws {
    let object: [String: Any] = [
      "playerId": "you", "level": 1, "completedLevel": 0, "score": 0,
      "phase": "display", "startsAt": 1000, "displayUntil": 4250,
      "deliveryAllowanceMs": 1250, "number": "3"
    ]
    let p = try JSONDecoder().decode(NumberMemoryPlayer.self, from: JSONSerialization.data(withJSONObject: object))
    let visibleUntil = p.presentationDeadline(receivedAt: 1380)
    XCTAssertEqual(visibleUntil, 3380)
    XCTAssertEqual(p.phase(at: 3379, visibleUntil: visibleUntil), "display")
    XCTAssertEqual(p.phase(at: 3380, visibleUntil: visibleUntil), "recall")
    XCTAssertEqual(p.presentationDeadline(receivedAt: 2900), 4250)
    XCTAssertTrue(p.canSubmit(at: 3380, endsAt: nil, visibleUntil: visibleUntil))
  }
  func testLongNumberLayoutAndCommandNeverDropOrConvertDigits() throws {
    let digits = String(repeating: "9012345678", count: 100)
    let rows = NumberDigitsView.rows(digits)
    XCTAssertEqual(rows.replacingOccurrences(of: "\n", with: ""), digits)
    XCTAssertTrue(rows.split(separator: "\n").allSatisfy { $0.count == 10 })
    let data = try JSONEncoder().encode(
      NumberMemoryCommand(level: 1000, answer: digits, submissionId: UUID().uuidString))
    let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(object["answer"] as? String, digits)
    XCTAssertEqual(object["level"] as? Int, 1000)
    XCTAssertNil(object["score"])
    XCTAssertNil(object["correct"])
  }
  func testDifferenceFeedbackRetainsEverySubmittedDigit() {
    let highlighted = NumberAnswerComparison.highlighted(
      original: "12345678901234567890", answer: "123456780012345678901")
    XCTAssertEqual(
      String(highlighted.characters).replacingOccurrences(of: "\n", with: ""),
      "123456780012345678901")
  }
}
