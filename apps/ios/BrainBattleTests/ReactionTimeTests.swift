import XCTest
import QuartzCore

@testable import BrainBattle

final class ReactionTimeTests: XCTestCase {
  func testAveragesPreserveAuthoritativeDecimalAndPenaltiesHaveALabel() {
    XCTAssertEqual(ReactionTimeText.average(248), 248.formatted())
    XCTAssertNotEqual(ReactionTimeText.average(248), ReactionTimeText.average(248.2))
    XCTAssertEqual(ReactionTimeText.average(nil), "—")
    XCTAssertEqual(ReactionTimeText.elapsed(1000, outcome: "interrupted"), "Penalty · \(1000.formatted()) ms")
  }
  func testRemoteCueWaitsForReleaseAndStartsAtTheFirstGreenFrame() {
    var timer = ReactionTimer(waitMs: 0, waitForServer: true)
    timer.rendered(at: 10)
    timer.rendered(at: 15)
    XCTAssertEqual(timer.phase, .waiting)
    XCTAssertFalse(timer.needsGreen(at: 15))
    timer.scheduledGreenAt = 16
    timer.rendered(at: 16.02)
    XCTAssertEqual(timer.greenAt, 16.02)
    XCTAssertEqual(timer.tap(at: 16.21)?.milliseconds, 190)
  }
  func testSharedGreenUsesAbsoluteMonotonicTargetAndActualDrawing() {
    var timer=ReactionTimer(waitMs:4000,scheduledGreenAt:20)
    timer.rendered(at:10)
    XCTAssertFalse(timer.needsGreen(at:19.999));XCTAssertTrue(timer.needsGreen(at:20))
    timer.rendered(at:20.016)
    XCTAssertEqual(timer.greenAt,20.016)
    XCTAssertEqual(timer.tap(at:20.196)?.milliseconds,180)
  }
  @MainActor func testLateSharedPresentationIsInterruptedRatherThanTimed() {
    var outcome:String?
    let surface=ReactionSurface(waitMs:4000,scheduledGreenAt:CACurrentMediaTime()-1){value,_ in outcome=value}
    surface.draw(CGRect(x:0,y:0,width:200,height:200))
    XCTAssertEqual(outcome,"interrupted")
  }

  func testGreenClockStartsWhenRenderedEvenAfterAStall() throws {
    var timer = ReactionTimer(waitMs: 2000)
    timer.rendered(at: 10)
    XCTAssertFalse(timer.needsGreen(at: 11.999))
    XCTAssertTrue(timer.needsGreen(at: 12))
    XCTAssertEqual(timer.phase, .waiting)
    timer.rendered(at: 15)  // main thread stalled well beyond the intended wait
    XCTAssertEqual(timer.phase, .green)
    XCTAssertEqual(timer.greenAt, 15)
    XCTAssertEqual(timer.tap(at: 15.243)?.milliseconds, 243)
  }
  func testFalseStartsCountOnceIncludingATouchBeforeTheGreenFrame() {
    var timer = ReactionTimer(waitMs: 6000)
    timer.rendered(at: 1)
    XCTAssertEqual(timer.tap(at: 3)?.outcome, "early")
    XCTAssertNil(timer.tap(at: 3.01))
    XCTAssertEqual(timer.phase, .finished)
    timer.rendered(at: 10)
    XCTAssertNil(timer.greenAt)
    var stalled = ReactionTimer(waitMs: 2000)
    stalled.rendered(at: 0)
    XCTAssertEqual(stalled.tap(at: 4)?.outcome, "early")
  }
  func testUsesTouchTimestampAndRejectsDuplicateAndInterruptedTaps() {
    var timer = ReactionTimer(waitMs: 2000)
    timer.rendered(at: 10)
    timer.rendered(at: 12)
    timer.rendered(at: 12.5)  // redrawing never resets green
    XCTAssertEqual(timer.greenAt, 12)
    XCTAssertEqual(timer.tap(at: 12.235)?.milliseconds, 235)
    XCTAssertNil(timer.tap(at: 12.240))
    var interrupted = ReactionTimer(waitMs: 2000)
    interrupted.rendered(at: 1)
    interrupted.interrupt()
    interrupted.rendered(at: 9)
    XCTAssertNil(interrupted.tap(at: 9.2))
  }
  func testOneSecondTimeoutAndQueuedPreGreenTouch() {
    var timer = ReactionTimer(waitMs: 2000)
    timer.rendered(at: 10)
    timer.rendered(at: 12)
    XCTAssertFalse(timer.expired(at: 12.999))
    XCTAssertTrue(timer.expired(at: 13))
    XCTAssertEqual(timer.tap(at: 13)?.outcome, "timeout")
    var queued = ReactionTimer(waitMs: 2000)
    queued.rendered(at: 10)
    queued.rendered(at: 12)
    XCTAssertEqual(queued.tap(at: 11.99)?.outcome, "early")
  }
  func testPenaltyCommandEncodesNullAndRoundTripsForDurableRetry() throws {
    let command = ReactionCommand(
      action: "reaction-submit", attempt: 3, token: UUID().uuidString,
      submissionId: UUID().uuidString, outcome: "interrupted")
    let data = try JSONEncoder().encode(command)
    let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertTrue(json["reactionMs"] is NSNull)
    XCTAssertNil(json["score"])
    let restored = try JSONDecoder().decode(ReactionCommand.self, from: data)
    XCTAssertEqual(restored.token, command.token)
    XCTAssertEqual(restored.submissionId, command.submissionId)
    XCTAssertEqual(restored.attempt, 3)
    let start = ReactionCommand(action: "reaction-start", attempt: 1)
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: JSONEncoder().encode(start)) as? [String: Any])
    XCTAssertEqual(Set(object.keys), ["action", "attempt"])
  }
  func testPrivateProgressAndFinalStatsDecode() throws {
    let progress = try JSONDecoder().decode(
      ReactionPlayer.self,
      from: Data(
        #"{"playerId":"other","completedAttempts":3,"phase":"ready"}"#.utf8))
    XCTAssertNil(progress.active)
    XCTAssertNil(progress.averageMs)
    XCTAssertNil(progress.attempts)
    let result = try JSONDecoder().decode(
      ReactionPlayer.self,
      from: Data(
        #"{"playerId":"you","completedAttempts":5,"phase":"finished","averageMs":235.2,"fastestMs":218,"attempts":[{"attempt":1,"milliseconds":1000,"outcome":"early"}]}"#
          .utf8))
    XCTAssertEqual(result.averageMs, 235.2)
    XCTAssertEqual(result.fastestMs, 218)
    XCTAssertFalse(try XCTUnwrap(result.attempts?.first).valid)
  }
}
