import XCTest

/// Start scripts/visual-memory-fixture.ts; uses only its isolated in-memory API on 4016.
@MainActor final class VisualMemoryUITests: XCTestCase {
  func testSoloPracticeStartsAllSevenGamesFromHome() throws {
    #if !DEBUG
      throw XCTSkip("Use Debug and the isolated API on 4016.")
    #else
      continueAfterFailure = false
      let app = XCUIApplication()
      app.launchArguments = [
        "-debug.apiOrigin", "http://127.0.0.1:4016",
        "-debug.webOrigin", "http://127.0.0.1:4016",
      ]
      app.launch()
      if app.textFields["onboardingName"].waitForExistence(timeout: 5) {
        app.textFields["onboardingName"].tap()
        app.textFields["onboardingName"].typeText("Solo Practice Tester")
        app.buttons["onboardingContinue"].tap()
      }
      let cases = [
        ("counting-boxes", "liveSubmit"), ("visual-memory", "memoryTile.0"),
        ("number-memory", "numberAnswer"), ("object-memory", "objectMemoryYes"),
        ("reaction-time", "reactionStart"), ("odd-one-out", "oddTile.0"),
        ("quick-math", "quickMathExpression"),
      ]
      for (game, control) in cases {
        let practice = app.buttons["practiceSolo"]
        XCTAssertTrue(practice.waitForExistence(timeout: 12), game)
        reveal(practice, app: app)
        practice.tap()
        let card = app.buttons["game." + game]
        reveal(card, app: app)
        card.tap()
        if game == "odd-one-out" { app.buttons["oddSolo"].tap() }
        XCTAssertTrue(app.descendants(matching: .any)[control].firstMatch.waitForExistence(timeout: 15), game)
        XCTAssertFalse(app.buttons["liveReady"].exists, game)
        XCTAssertFalse(app.buttons["liveStart"].exists, game)
        app.buttons["activeMatchBack"].tap()
        app.buttons["Return Home"].tap()
      }
      XCTAssertTrue(app.buttons["practiceSolo"].waitForExistence(timeout: 10))
    #endif
  }

  func testSoloBoardStaysInPlaceAcrossRecallAndCanResumeFromHome() throws {
    #if !DEBUG
      throw XCTSkip("Use Debug and the isolated Visual Memory API on 4016.")
    #else
      continueAfterFailure = false
      let app = XCUIApplication()
      app.launchArguments = [
        "-debug.apiOrigin", "http://127.0.0.1:4016",
        "-debug.webOrigin", "http://127.0.0.1:4016",
      ]
      app.launch()
      if app.textFields["onboardingName"].waitForExistence(timeout: 5) {
        app.textFields["onboardingName"].tap()
        app.textFields["onboardingName"].typeText("Memory Tester")
        app.buttons["onboardingContinue"].tap()
      }
      XCTAssertTrue(app.buttons["practiceSolo"].waitForExistence(timeout: 12))
      app.buttons["practiceSolo"].tap()
      let game = app.buttons["game.visual-memory"]
      reveal(game, app: app)
      game.tap()
      let tile = app.buttons["memoryTile.0"]
      XCTAssertTrue(tile.waitForExistence(timeout: 8))
      let frame = tile.frame
      let phase = app.staticTexts["memoryPhase"]
      XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "label == %@", "Tap the pattern"), object: phase)], timeout: 8), .completed)
      XCTAssertEqual(tile.frame, frame)
      XCTAssertTrue(tile.isEnabled)
      let capture = XCTAttachment(screenshot: app.screenshot())
      capture.name = "Visual Memory recall"
      capture.lifetime = .keepAlways
      add(capture)
      app.buttons["activeMatchBack"].tap()
      app.buttons["Return Home"].tap()
      let resume = app.buttons["resumeSoloGame"]
      XCTAssertTrue(resume.waitForExistence(timeout: 8))
      reveal(resume, app: app)
      resume.tap()
      XCTAssertTrue(tile.waitForExistence(timeout: 8))
      XCTAssertEqual(app.staticTexts["memoryLevel"].label, "Level 1")
      XCTAssertEqual(phase.label, "Tap the pattern")
      XCTAssertFalse(app.buttons["memoryRetry"].exists)
    #endif
  }

  private func reveal(_ element: XCUIElement, app: XCUIApplication) {
    for _ in 0..<8 {
      if element.exists && element.isHittable { return }
      app.swipeUp()
    }
  }
}
