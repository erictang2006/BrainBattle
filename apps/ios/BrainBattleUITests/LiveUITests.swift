import XCTest

/// Run scripts/live-ui-fixture.ts. Set BRAIN_TEST_API to exercise hosted Release rooms.
@MainActor final class LiveUITests: XCTestCase {
  func testNativeJoinReadyPlayAndResult() async throws { try await play(party: false) }
  func testEightPlayerPartyAndRematch() async throws { try await play(party: true) }
  func testLocalRevealDuel() async throws { try await play(party: false, localReveal: true) }
  func testLocalRevealParty() async throws { try await play(party: true, localReveal: true) }
  // scripts/multiplayer-fixture.ts owns in-memory ports 4024/4025.
  func testPolishedMixedDuel() async throws { try await playPolished(party: false, mixed: true) }
  func testPolishedMixedEightPlayerParty() async throws {
    try await playPolished(party: true, mixed: true)
  }
  func testPolishedCountingDuel() async throws {
    try await playPolished(party: false, mixed: false)
  }
  func testPolishedCountingEightPlayerParty() async throws {
    try await playPolished(party: true, mixed: false)
  }
  func testHostCanCancelOrConfirmRemovalInBothThemes() async throws {
    continueAfterFailure = false
    for theme in ["social-rivalry", "game-night"] {
      let app = XCUIApplication()
      app.launchArguments = [
        "-debug.apiOrigin", "http://127.0.0.1:4024", "-debug.webOrigin", "http://127.0.0.1:4024",
        "-appearance.theme", theme,
      ]
      app.launch()
      if app.textFields["onboardingName"].waitForExistence(timeout: 4) {
        app.textFields["onboardingName"].tap()
        app.textFields["onboardingName"].typeText("Lobby Host")
        app.buttons["onboardingContinue"].tap()
      }
      let friends = app.buttons["playLive"]
      XCTAssertTrue(friends.waitForExistence(timeout: 8))
      reveal(friends, app: app)
      friends.tap()
      let create = app.buttons["createLiveRoom"]
      XCTAssertTrue(create.waitForExistence(timeout: 8))
      create.tap()
      let roomCode = app.staticTexts["liveRoomCode"]
      XCTAssertTrue(roomCode.waitForExistence(timeout: 12))
      let (_, response) = try await URLSession.shared.data(
        from: URL(string: "http://127.0.0.1:4025/join/\(roomCode.label)/duel")!)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
      let playerOptions = app.buttons.matching(
        NSPredicate(format: "label BEGINSWITH %@", "Safety actions for ")).firstMatch
      XCTAssertTrue(playerOptions.waitForExistence(timeout: 12))
      let playerName = String(playerOptions.label.dropFirst("Safety actions for ".count))
      reveal(playerOptions, app: app)
      playerOptions.tap()
      XCTAssertTrue(app.staticTexts["Report Player"].waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["Block Player"].exists)
      let kick = app.buttons["Kick from Room"]
      reveal(kick, app: app)
      kick.tap()
      let alert = app.alerts["Remove \(playerName)?"]
      XCTAssertTrue(alert.waitForExistence(timeout: 5))
      XCTAssertTrue(alert.staticTexts["They will be removed from this room."].exists)
      alert.buttons["Cancel"].tap()

      app.buttons["Done"].tap()
      XCTAssertTrue(playerOptions.waitForExistence(timeout: 5))
      playerOptions.tap()
      reveal(kick, app: app)
      kick.tap()
      alert.buttons["Kick Player"].tap()
      XCTAssertTrue(roomCode.waitForExistence(timeout: 5))
      let removed = XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "exists == false"), object: playerOptions)
      XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 8), .completed)
      XCTAssertFalse(kick.exists)
      app.buttons["leaveLiveRoom"].tap()
      app.buttons["Leave Room"].tap()
      XCTAssertTrue(app.buttons["tab.home"].waitForExistence(timeout: 5))
      app.terminate()
    }
  }
  private func playPolished(party: Bool, mixed: Bool) async throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = [
      "-debug.apiOrigin", "http://127.0.0.1:4024", "-debug.webOrigin", "http://127.0.0.1:4024",
    ]
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout: 4) {
      app.textFields["onboardingName"].tap()
      app.textFields["onboardingName"].typeText("Multiplayer Tester")
      app.buttons["onboardingContinue"].tap()
    }
    for _ in 0..<8 {
      if app.buttons["tab.home"].exists { app.buttons["tab.home"].tap() }
      if app.buttons["playLive"].waitForExistence(timeout: 1) { break }
      if app.navigationBars.buttons.firstMatch.exists {
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
    reveal(app.buttons["playLive"], app: app)
    app.buttons["playLive"].tap()
    XCTAssertTrue(app.buttons["createLiveRoom"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.segmentedControls["liveMode"].exists)
    app.buttons["createLiveRoom"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:12))
    let code = app.staticTexts["liveRoomCode"].label
    if mixed {
      reveal(app.buttons["chooseRoomGame"],app:app);app.buttons["chooseRoomGame"].tap()
      app.buttons["Mixed Battle"].tap()
    }
    let (_,response) = try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:4025/join/\(code)/\(party ? "party" : "duel")")!)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode,200)
    XCTAssertTrue(app.buttons["liveReady"].waitForExistence(timeout: 12))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label, code)
    reveal(app.buttons["liveReady"], app: app)
    app.buttons["liveReady"].tap()
    do {
      XCTAssertTrue(app.buttons["liveStart"].waitForExistence(timeout: 8))
      let ready = XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "enabled == true"), object: app.buttons["liveStart"])
      XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 8), .completed)
      reveal(app.buttons["liveStart"], app: app)
      app.buttons["liveStart"].tap()
    }
    for round in 1...1 {
      XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout: 20))
      reveal(app.buttons["liveSubmit"], app: app)
      app.buttons["liveSubmit"].tap()
      if !mixed && round < 1 {
        XCTAssertTrue(app.staticTexts["Round \(round) complete"].waitForExistence(timeout: 8))
      }
    }
    if mixed {
      XCTAssertTrue(app.staticTexts["Game 1 complete"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.buttons["memoryRetry"].waitForExistence(timeout: 20))
      XCUIDevice.shared.press(.home)
      app.activate()
      app.terminate()
      app.launch()
      let resume = app.buttons["resumeLiveRoom"]
      XCTAssertTrue(resume.waitForExistence(timeout: 15))
      reveal(resume, app: app)
      resume.tap()
      for _ in 0..<3 {
        XCTAssertTrue(app.buttons["memoryRetry"].waitForExistence(timeout: 20))
        reveal(app.buttons["memoryRetry"], app: app)
        app.buttons["memoryRetry"].tap()
        app.buttons["Retry · Lose 1 heart"].tap()
      }
      XCTAssertTrue(app.staticTexts["Game 2 complete"].waitForExistence(timeout: 10))
      XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout: 20))
      app.textFields["numberAnswer"].tap()
      app.textFields["numberAnswer"].typeText("0")
      reveal(app.buttons["numberSubmit"], app: app)
      app.buttons["numberSubmit"].tap()
      XCTAssertTrue(app.staticTexts["Game 3 complete"].waitForExistence(timeout: 10))
      for attempt in 1...5 {
        if app.buttons["reactionStart"].waitForExistence(timeout:0.5) {
          reveal(app.buttons["reactionStart"],app:app);app.buttons["reactionStart"].tap()
        }
        XCTAssertTrue(app.buttons["reactionTapArea"].waitForExistence(timeout:20))
        app.buttons["reactionTapArea"].tap()
        if attempt<5 {
          let next=XCTNSPredicateExpectation(predicate:NSPredicate(format:"label == %@","Attempt \(attempt+1)/5"),object:app.staticTexts["reactionAttempt"])
          XCTAssertEqual(XCTWaiter.wait(for:[next],timeout:10),.completed)
        }
      }
      XCTAssertTrue(app.staticTexts["Game 4 complete"].waitForExistence(timeout: 10))
      for round in 1...5 {
        let tile = app.buttons["oddTile.0"]
        XCTAssertTrue(tile.waitForExistence(timeout: 20))
        reveal(tile, app: app)
        tile.tap()
        if round < 5 {
          XCTAssertTrue(app.staticTexts["oddFeedback"].waitForExistence(timeout: 6))
          let next = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label CONTAINS %@", "Round \(round + 1)"),
            object: app.staticTexts["oddLevel"])
          // The next grid has a new identity and must be ready before the next tap.
          XCTAssertEqual(XCTWaiter.wait(for: [next], timeout: 8), .completed)
        }
      }
    }
    XCTAssertTrue(app.buttons["liveRematch"].waitForExistence(timeout: 20))
    XCTAssertTrue(app.staticTexts["resultTitle"].exists)
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = "\(mixed ? "Mixed" : "Counting") \(party ? "Party" : "Duel") final results"
    attachment.lifetime = .keepAlways
    add(attachment)
    reveal(app.buttons["liveRematch"], app: app)
    app.buttons["liveRematch"].tap()
    XCTAssertTrue(app.buttons["liveReady"].waitForExistence(timeout: 20))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label, code)
    XCTAssertTrue(app.staticTexts[mixed ? "Mixed Battle" : "Counting Boxes"].exists)
  }
  private func play(party: Bool, localReveal: Bool = false) async throws {
    #if !DEBUG
      if localReveal {
        throw XCTSkip("Local reveal regressions require Debug and the isolated API on 4013.")
      }
    #endif
    continueAfterFailure = false
    var code = ""
    if !party {
      let (data, _) = try await URLSession.shared.data(from: URL(string: "http://127.0.0.1:4011")!)
      let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
      code = try XCTUnwrap(object["code"] as? String)
    }
    let app = XCUIApplication()
    if localReveal {
      app.launchArguments = [
        "-debug.apiOrigin", "http://127.0.0.1:4013",
        "-debug.webOrigin", "http://127.0.0.1:4013",
        "-lastMatch.http://127.0.0.1:4013", "",
        "-onboarded.http://127.0.0.1:4013", "NO",
      ]
    }
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout: localReveal ? 10 : 2) {
      app.textFields["onboardingName"].tap()
      app.textFields["onboardingName"].typeText("Live Rival")
      app.buttons["onboardingContinue"].tap()
    }
    for _ in 0..<4 {
      if app.buttons["tab.home"].exists { app.buttons["tab.home"].tap() }
      if app.buttons["playLive"].waitForExistence(timeout: 2) { break }
      if app.navigationBars.buttons.firstMatch.exists {
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
    reveal(app.buttons["playLive"], app: app)
    app.buttons["playLive"].tap()
    try require(app.buttons["createLiveRoom"].waitForExistence(timeout: 15))
    if party {
      app.segmentedControls.buttons["Party Mode"].tap()
      app.buttons["createLiveRoom"].tap()
      app.buttons["confirmCreateLiveRoom"].tap()
      try require(app.buttons["liveReady"].waitForExistence(timeout: 20))
      code = app.staticTexts["liveRoomCode"].label
      let (_, response) = try await URLSession.shared.data(
        from: URL(string: "http://127.0.0.1:4011/join/\(code)/party")!)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    } else {
      let field =
        app.textFields["liveCode"].exists ? app.textFields["liveCode"] : app.textViews["liveCode"]
      try require(field.waitForExistence(timeout: 10))
      field.tap()
      field.typeText(code)
      reveal(app.buttons["joinLiveRoom"], app: app)
      app.buttons["joinLiveRoom"].tap()
    }
    let ready = app.buttons["liveReady"]
    try require(ready.waitForExistence(timeout: 20))
    reveal(ready, app: app)
    ready.tap()
    if party {
      let start = app.buttons["liveStart"]
      try require(start.waitForExistence(timeout: 10))
      for _ in 0..<50 {
        if start.isEnabled { break }
        try await Task.sleep(for: .milliseconds(100))
      }
      try require(start.isEnabled)
      reveal(start, app: app)
      start.tap()
    }
    for number in 1...5 {
      try require(app.staticTexts["Round \(number) · Counting Boxes"].waitForExistence(timeout: 15))
      let done = app.buttons["liveSubmit"]
      try require(done.waitForExistence(timeout: 12))
      reveal(done, app: app)
      done.tap()
      if number < 5 {
        try require(app.staticTexts["Round \(number) complete"].waitForExistence(timeout: 10))
        if localReveal {
          try require(app.staticTexts["revealCount"].waitForExistence(timeout: 3))
        }
      }
    }
    let finalReveal = app.buttons["liveViewResults"]
    if finalReveal.waitForExistence(timeout: 8) {
      XCTAssertTrue(app.descendants(matching: .any)["correctAnswer"].exists)
      reveal(finalReveal, app: app)
      finalReveal.tap()
    } else if localReveal {
      XCTFail("The final Counting Boxes reveal must precede results.")
    }
    try require(app.buttons["leaveLiveRoom"].waitForExistence(timeout: 12))
    XCTAssertTrue(app.buttons["leaveLiveRoom"].isHittable)
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = "Native live final result"
    attachment.lifetime = .keepAlways
    add(attachment)
    reveal(app.buttons["Rematch"], app: app)
    app.buttons["Rematch"].tap()
    try require(app.buttons["liveReady"].waitForExistence(timeout: 10))
    XCTAssertNotEqual(app.staticTexts["liveRoomCode"].label, code)
  }
  private func require(_ condition: Bool) throws {
    guard condition else { throw NSError(domain: "Live UI condition timed out", code: 1) }
  }
  private func reveal(_ element: XCUIElement, app: XCUIApplication) {
    for _ in 0..<5 {
      if element.isHittable { return }
      app.swipeUp()
    }
  }
}
