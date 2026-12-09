import XCTest

/// Requires scripts/odd-one-out-fixture.ts; uses a dedicated Simulator guest on 4021.
@MainActor final class OddOneOutUITests: XCTestCase {
  private func launch(dark: Bool = false) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = [
      "-debug.apiOrigin", "http://127.0.0.1:4021", "-debug.webOrigin", "http://127.0.0.1:4021",
    ]
    if dark { app.launchArguments += ["-AppleInterfaceStyle", "Dark"] }
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout: 5) {
      app.textFields["onboardingName"].tap()
      app.textFields["onboardingName"].typeText("Odd Tester")
      app.buttons["onboardingContinue"].tap()
    }
    for _ in 0..<8 {
      if app.buttons["tab.games"].exists { break }
      if app.navigationBars.buttons.firstMatch.exists {
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
    XCTAssertTrue(app.buttons["tab.games"].waitForExistence(timeout: 10))
    return app
  }
  private func reveal(_ element: XCUIElement, _ app: XCUIApplication) {
    for _ in 0..<6 {
      if element.isHittable { return }
      app.swipeUp()
    }
    XCTAssertTrue(element.isHittable)
  }
  private func puzzleAnswer(_ app: XCUIApplication) -> Int {
    let tiles = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'oddTile.'"))
      .allElementsBoundByIndex
    let glyphs = tiles.map { String($0.label.split(separator: ":", maxSplits: 1).last!) }
    return Int(
      tiles[glyphs.firstIndex { glyph in glyphs.filter { $0 == glyph }.count == 1 }!].identifier
        .split(separator: ".").last!)!
  }
  func testSoloCorrectWrongTimeoutResultsSharingHistoryAndReplay() throws {
    continueAfterFailure = false
    let app = launch()
    app.buttons["practiceSolo"].tap()
    let game = app.buttons["game.odd-one-out"]
    reveal(game, app)
    game.tap()
    let first = app.buttons["oddTile.0"]
    XCTAssertTrue(first.waitForExistence(timeout: 12))
    let answer = puzzleAnswer(app)
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = "Odd One Out grid"
    screenshot.lifetime = .keepAlways
    add(screenshot)
    app.buttons["oddTile.\(answer)"].tap()
    XCTAssertTrue(app.staticTexts["oddFeedback"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["oddFeedback"].label.contains("Nice spot"))
    let levelTwo = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "label == 'Level 2'"), object: app.staticTexts["oddLevel"])
    XCTAssertEqual(XCTWaiter.wait(for: [levelTwo], timeout: 8), .completed)
    XCTAssertTrue(first.waitForExistence(timeout: 8))
    let wrong = (puzzleAnswer(app) + 1) % 9
    app.buttons["oddTile.\(wrong)"].tap()
    XCTAssertTrue(app.staticTexts["oddFeedback"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["oddFeedback"].label.contains("Not quite"))
    // Relaunch preserves the original clock. Two unattended puzzles consume the remaining hearts.
    app.terminate()
    app.launch()
    let results = app.buttons["oddViewResults"]
    XCTAssertTrue(results.waitForExistence(timeout: 36))
    reveal(results, app)
    results.tap()
    XCTAssertTrue(app.staticTexts["oddGameOver"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["oddGameOver"].isHittable)
    XCTAssertTrue(app.staticTexts["oddPersonalBest"].waitForExistence(timeout: 5))
    let final = XCTAttachment(screenshot: app.screenshot())
    final.name = "Odd One Out results"
    final.lifetime = .keepAlways
    add(final)
    reveal(app.buttons["Share Results"], app)
    app.buttons["Share Results"].tap()
    XCTAssertTrue(app.buttons["Close"].waitForExistence(timeout: 5) || app.cells.firstMatch.exists)
    if app.buttons["Close"].exists {
      app.buttons["Close"].tap()
    } else if app.otherElements["PopoverDismissRegion"].exists {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
    } else {
      app.swipeDown()
    }
    reveal(app.buttons["oddPlayAgain"], app)
    app.buttons["oddPlayAgain"].tap()
    XCTAssertTrue(first.waitForExistence(timeout: 12))
    XCTAssertEqual(app.staticTexts["oddLevel"].label, "Level 1")
    for _ in 0..<5 {
      if app.buttons["tab.profile"].exists { break }
      app.navigationBars.buttons.firstMatch.tap()
    }
    XCTAssertTrue(app.buttons["tab.profile"].waitForExistence(timeout: 5))
    app.buttons["tab.profile"].tap()
    reveal(app.buttons["History & Personal Bests"], app)
    app.buttons["History & Personal Bests"].tap()
    XCTAssertTrue(
      app.buttons.matching(
        NSPredicate(format: "identifier BEGINSWITH 'activity.' AND label CONTAINS 'Odd One Out'")
      ).firstMatch.waitForExistence(timeout: 8))
  }
  func testCompactDarkProgressionToDenseGrid() throws {
    continueAfterFailure = false
    let app = launch(dark: true)
    app.buttons["practiceSolo"].tap()
    let game = app.buttons["game.odd-one-out"]
    reveal(game, app)
    game.tap()
    for level in 1...11 {
      let expected = XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "label == %@", "Level \(level)"),
        object: app.staticTexts["oddLevel"])
      XCTAssertEqual(XCTWaiter.wait(for: [expected], timeout: 10), .completed)
      XCTAssertTrue(app.buttons["oddTile.0"].waitForExistence(timeout: 5))
      if level == 11 {
        let tiles = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'oddTile.'"))
        XCTAssertEqual(tiles.count, 36)
        for index in [0, 5, 30, 35] {
          let tile = app.buttons["oddTile.\(index)"]
          XCTAssertGreaterThanOrEqual(tile.frame.width, 44)
          XCTAssertGreaterThanOrEqual(tile.frame.height, 44)
          XCTAssertGreaterThanOrEqual(tile.frame.minX, 0)
          XCTAssertLessThanOrEqual(tile.frame.maxX, app.frame.maxX)
          XCTAssertTrue(tile.isHittable)
        }
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = "Odd One Out compact dark 6 by 6"
        image.lifetime = .keepAlways
        add(image)
      } else {
        app.buttons["oddTile.\(puzzleAnswer(app))"].tap()
      }
    }
  }
  func testModeAvailabilityAndPartyLobby() throws {
    let app = launch()
    app.buttons["createChallenge"].tap()
    XCTAssertTrue(app.buttons["game.counting-boxes"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["game.odd-one-out"].exists)
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["tab.games"].tap()
    app.segmentedControls["gamesMode"].buttons["Live"].tap()
    let game = app.buttons["game.odd-one-out"]
    reveal(game, app)
    game.tap()
    app.segmentedControls["liveMode"].buttons["Party Mode"].tap()
    app.buttons["createLiveRoom"].tap()
    reveal(app.buttons["game.odd-one-out"], app)
    app.buttons["confirmCreateLiveRoom"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout: 12))
    XCTAssertTrue(app.staticTexts["Odd One Out"].exists)
    XCTAssertTrue(app.staticTexts["5 rounds · Same tiles, same clock"].exists)
    XCTAssertFalse(app.buttons["liveStart"].isEnabled)
  }
}
