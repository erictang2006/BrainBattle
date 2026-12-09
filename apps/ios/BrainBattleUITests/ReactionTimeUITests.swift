import XCTest

/// Requires the isolated Reaction Time fixture on port 4018.
@MainActor final class ReactionTimeUITests: XCTestCase {
  func testFiveAttemptsFalseStartsBackgroundingResultsRecordsAndReplay() throws {
    continueAfterFailure = false
    let app = launch()
    openMenu(app)
    let start = app.buttons["reactionStart"]
    XCTAssertTrue(start.waitForExistence(timeout: 12))
    start.tap()
    let area = app.buttons["reactionTapArea"]
    XCTAssertTrue(area.waitForExistence(timeout: 5))
    XCTAssertEqual(area.label, "Wait for green.")
    area.tap()
    XCTAssertTrue(app.staticTexts["reactionFeedback"].waitForExistence(timeout: 8))
    XCTAssertEqual(app.staticTexts["reactionFeedback"].label, "Too Soon!")
    XCTAssertEqual(app.staticTexts["reactionAttempt"].label, "Attempt 2/5")
    // An active attempt interrupted by backgrounding is a scored penalty.
    XCTAssertTrue(start.waitForExistence(timeout: 5))
    start.tap()
    XCTAssertTrue(area.waitForExistence(timeout: 5))
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(start.waitForExistence(timeout: 15))
    XCTAssertEqual(app.staticTexts["reactionAttempt"].label, "Attempt 3/5")
    for _ in 3...5 {
      start.tap()
      XCTAssertTrue(area.waitForExistence(timeout: 5))
      area.tap()
      if app.staticTexts["reactionGameOver"].waitForExistence(timeout: 1) { break }
      XCTAssertTrue(start.waitForExistence(timeout: 5))
    }
    XCTAssertTrue(app.staticTexts["reactionGameOver"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.staticTexts["reactionAverage"].label.filter { $0.isNumber }, "1000")
    XCTAssertEqual(app.staticTexts["reactionFastest"].label, "No valid reactions this game")
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = "Reaction Time five-attempt results"
    screenshot.lifetime = .keepAlways
    add(screenshot)
    reveal(app.buttons["reactionPlayAgain"], app: app)
    app.buttons["reactionPlayAgain"].tap()
    XCTAssertTrue(start.waitForExistence(timeout: 12))
    XCTAssertEqual(app.staticTexts["reactionAttempt"].label, "Attempt 1/5")
  }
  func testGreenTapAndLivePartySelection() throws {
    let app = launch()
    openMenu(app)
    let start = app.buttons["reactionStart"]
    XCTAssertTrue(start.waitForExistence(timeout: 12))
    start.tap()
    let area = app.buttons["reactionTapArea"]
    XCTAssertTrue(area.waitForExistence(timeout: 5))
    let green = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "label == %@", "TAP!"), object: area)
    XCTAssertEqual(XCTWaiter.wait(for: [green], timeout: 8), .completed)
    area.tap()
    XCTAssertTrue(app.staticTexts["reactionFeedback"].waitForExistence(timeout: 8))
    XCTAssertEqual(app.staticTexts["reactionFeedback"].label, "Quick thinking.")
    XCTAssertEqual(app.staticTexts["reactionAttempt"].label, "Attempt 2/5")
    app.navigationBars.buttons.firstMatch.tap()
    app.segmentedControls["gamesMode"].buttons["Live"].tap()
    app.buttons["game.reaction-time"].tap()
    app.segmentedControls.buttons["Party Mode"].tap()
    app.buttons["createLiveRoom"].tap()
    app.buttons["confirmCreateLiveRoom"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout: 12))
    XCTAssertTrue(app.staticTexts["Reaction Time"].exists)
  }
  private func launch() -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = [
      "-debug.apiOrigin", "http://127.0.0.1:4018", "-debug.webOrigin", "http://127.0.0.1:4018",
    ]
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout: 5) {
      app.textFields["onboardingName"].tap()
      app.textFields["onboardingName"].typeText("Reaction Tester")
      app.buttons["onboardingContinue"].tap()
    }
    for _ in 0..<8 {
      if app.buttons["tab.games"].exists { break }
      if app.navigationBars.buttons.firstMatch.exists {
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
    XCTAssertTrue(app.buttons["tab.games"].waitForExistence(timeout: 12))
    return app
  }
  private func openMenu(_ app: XCUIApplication) {
    app.buttons["tab.games"].tap()
    reveal(app.buttons["game.reaction-time"], app: app)
    app.buttons["game.reaction-time"].tap()
  }
  private func reveal(_ element: XCUIElement, app: XCUIApplication) {
    for _ in 0..<6 {
      if element.isHittable { return }
      app.swipeUp()
    }
    XCTAssertTrue(element.isHittable)
  }
}
