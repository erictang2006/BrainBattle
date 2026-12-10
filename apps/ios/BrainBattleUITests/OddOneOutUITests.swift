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
  private func startSolo(_ count: Int, app: XCUIApplication) {
    app.buttons["practiceSolo"].tap()
    let game = app.buttons["game.odd-one-out"]
    reveal(game, app)
    game.tap()
    let option = app.segmentedControls["oddRoundCount"].buttons["\(count) rounds"]
    reveal(option, app)
    option.tap()
    let start = app.buttons["oddSolo"]
    reveal(start, app)
    start.tap()
  }

  private func waitForRound(_ round: Int, count: Int, app: XCUIApplication) {
    let roundLabel = app.staticTexts["oddLevel"]
    let expected = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "label == %@", "Round \(round) of \(count)"), object: roundLabel)
    XCTAssertEqual(XCTWaiter.wait(for: [expected], timeout: 12), .completed)
    XCTAssertTrue(app.buttons["oddTile.0"].waitForExistence(timeout: 5))
  }

  func testSoloCorrectWrongTimeoutResultsSharingHistoryAndReplay() throws {
    continueAfterFailure = false
    let app = launch()
    startSolo(5, app: app)
    waitForRound(1, count: 5, app: app)
    let first = app.buttons["oddTile.0"]
    let answer = puzzleAnswer(app)
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = "Odd One Out grid"
    screenshot.lifetime = .keepAlways
    add(screenshot)
    app.buttons["oddTile.\(answer)"].tap()
    XCTAssertTrue(app.staticTexts["oddFeedback"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["oddFeedback"].label.contains("Nice spot"))
    waitForRound(2, count: 5, app: app)
    let wrong = (puzzleAnswer(app) + 1) % 9
    app.buttons["oddTile.\(wrong)"].tap()
    let feedback = app.staticTexts["oddFeedback"]
    XCTAssertTrue(feedback.waitForExistence(timeout: 5))
    XCTAssertTrue(feedback.label.contains("Not quite"))
    app.terminate()
    app.launch()
    let resume = app.buttons["resumeSoloGame"]
    XCTAssertTrue(resume.waitForExistence(timeout: 8))
    reveal(resume, app)
    resume.tap()
    for round in 3...4 {
      waitForRound(round, count: 5, app: app)
      app.buttons["oddTile.\(puzzleAnswer(app))"].tap()
    }
    waitForRound(5, count: 5, app: app)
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
    XCTAssertEqual(app.staticTexts["oddLevel"].label, "Round 1 of 5")
    for _ in 0..<5 {
      if app.buttons["tab.profile"].exists { break }
      if app.buttons["activeMatchBack"].exists {
        app.buttons["activeMatchBack"].tap()
        app.buttons["Return Home"].tap()
      } else { app.navigationBars.buttons.firstMatch.tap() }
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
    startSolo(15, app: app)
    for level in 1...11 {
      waitForRound(level, count: 15, app: app)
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
  func testStandaloneFriendsDefaultsToTenAndAllowsChangingTheLobby() {
    let app = launch()
    app.buttons["tab.games"].tap()
    let game = app.buttons["game.odd-one-out"]
    reveal(game, app)
    game.tap()
    app.buttons["Play with Friends"].tap()
    app.buttons["createLiveRoom"].tap()
    if app.buttons["Leave and Create Room"].waitForExistence(timeout: 1) {
      app.buttons["Leave and Create Room"].tap()
    }
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout: 12))
    let rounds = app.segmentedControls["oddRoundCount"]
    reveal(rounds.buttons["10 rounds"], app)
    XCTAssertTrue(rounds.buttons["10 rounds"].isSelected)
    rounds.buttons["20 rounds"].tap()
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "selected == true"), object: rounds.buttons["20 rounds"])], timeout: 5), .completed)
  }
}
