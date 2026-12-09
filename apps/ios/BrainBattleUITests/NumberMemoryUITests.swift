import XCTest

/// Requires scripts/number-memory-fixture.ts on its isolated port 4017.
@MainActor final class NumberMemoryUITests: XCTestCase {
  func testSoloRecallProgressionBackgroundingFailureAndRematch() throws {
    #if !DEBUG
      throw XCTSkip("Use Debug and the isolated Number Memory API on 4017.")
    #else
      continueAfterFailure = false
      let app = launch()
      app.buttons["tab.games"].tap()
      reveal(app.buttons["game.number-memory"], app: app)
      app.buttons["game.number-memory"].tap()
      let number = app.staticTexts["numberToRemember"]
      XCTAssertTrue(number.waitForExistence(timeout: 12))
      let digits = number.label.filter { $0.isASCII && $0.isNumber }
      XCTAssertEqual(digits.count, 1)
      XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout: 5))
      XCTAssertFalse(number.exists)
      let input = app.textFields["numberAnswer"]
      input.tap()
      input.typeText("9")
      input.typeText(XCUIKeyboardKey.delete.rawValue + digits)
      reveal(app.buttons["numberSubmit"], app: app)
      app.buttons["numberSubmit"].tap()
      XCTAssertTrue(number.waitForExistence(timeout: 8))
      XCTAssertEqual(app.staticTexts["numberLevel"].label, "Level 2")
      let display = XCTAttachment(screenshot: app.screenshot())
      display.name = "Number Memory memorization"
      display.lifetime = .keepAlways
      add(display)
      XCUIDevice.shared.press(.home)
      Thread.sleep(forTimeInterval: 4)
      app.activate()
      XCTAssertTrue(input.waitForExistence(timeout: 15))
      XCTAssertFalse(number.exists)
      input.tap()
      input.typeText("000")
      let recall = XCTAttachment(screenshot: app.screenshot())
      recall.name = "Number Memory numeric entry"
      recall.lifetime = .keepAlways
      add(recall)
      reveal(app.buttons["numberSubmit"], app: app)
      app.buttons["numberSubmit"].tap()
      XCTAssertTrue(app.staticTexts["numberGameOver"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["numberFinalLevel"].label.contains("1"))
      XCTAssertTrue(app.staticTexts["numberCorrectAnswer"].exists)
      XCTAssertTrue(app.staticTexts["numberSubmittedAnswer"].label.contains("000"))
      let result = XCTAttachment(screenshot: app.screenshot())
      result.name = "Number Memory results"
      result.lifetime = .keepAlways
      add(result)
      reveal(app.buttons["numberPlayAgain"], app: app)
      app.buttons["numberPlayAgain"].tap()
      XCTAssertTrue(app.staticTexts["numberLevel"].waitForExistence(timeout: 12))
      XCTAssertEqual(app.staticTexts["numberLevel"].label, "Level 1")
    #endif
  }
  func testLiveDuelAndPartySelection() throws {
    #if !DEBUG
      throw XCTSkip("Use Debug and the isolated Number Memory API on 4017.")
    #else
      let app = launch()
      app.buttons["tab.games"].tap()
      app.segmentedControls["gamesMode"].buttons["Live"].tap()
      reveal(app.buttons["game.number-memory"], app: app)
      app.buttons["game.number-memory"].tap()
      XCTAssertTrue(app.buttons["createLiveRoom"].waitForExistence(timeout: 5))
      app.segmentedControls.buttons["Party Mode"].tap()
      app.buttons["createLiveRoom"].tap()
      app.buttons["confirmCreateLiveRoom"].tap()
      XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout: 12))
      XCTAssertTrue(app.staticTexts["Number Memory"].exists)
    #endif
  }
  private func launch() -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = [
      "-debug.apiOrigin", "http://127.0.0.1:4017", "-debug.webOrigin", "http://127.0.0.1:4017",
    ]
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout: 5) {
      app.textFields["onboardingName"].tap()
      app.textFields["onboardingName"].typeText("Number Tester")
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
  private func reveal(_ element: XCUIElement, app: XCUIApplication) {
    for _ in 0..<6 {
      if element.isHittable { return }
      app.swipeUp()
    }
    XCTAssertTrue(element.isHittable)
  }
}
