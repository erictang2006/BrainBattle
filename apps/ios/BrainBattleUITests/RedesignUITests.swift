import XCTest

/// Requires scripts/redesign-fixture.ts. All writes use the in-memory API on 4020.
@MainActor final class RedesignUITests: XCTestCase {
  func testCompletedSoloRecordAppearsInBothProfileThemes() throws {
    #if !DEBUG
      throw XCTSkip("Requires the in-memory API on 4024.")
    #else
      let app = launch()
      app.buttons["practiceSolo"].tap()
      app.buttons["game.counting-boxes"].tap()
      let submit = app.buttons["liveSubmit"]
      XCTAssertTrue(submit.waitForExistence(timeout: 15))
      // Submit zero on the first level for a deterministic completed run.
      submit.tap()
      XCTAssertTrue(app.buttons["liveRematch"].waitForExistence(timeout: 12))
      for theme in ["social-rivalry", "game-night"] {
        app.terminate()
        app.launchArguments = ["-debug.apiOrigin", "http://127.0.0.1:4024",
          "-debug.webOrigin", "http://127.0.0.1:4024", "-appearance.theme", theme]
        app.launch()
        home(app)
        app.buttons["tab.profile"].tap()
        XCTAssertTrue(app.staticTexts["Solo personal bests"].waitForExistence(timeout: 8))
        let record = app.descendants(matching: .any).matching(
          NSPredicate(format: "label CONTAINS 'Counting Boxes' AND label CONTAINS 'Level'")).firstMatch
        XCTAssertTrue(record.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["retryProfileStats"].exists)
        capture(app, "Solo records \(theme)")
      }
    #endif
  }

  func testOverhaulProgressiveGridParty() async throws {
    let app=try await startOverhaulParty(game:"counting-boxes")
    let code=app.staticTexts["liveRoomCode"].exists ? app.staticTexts["liveRoomCode"].label : lastOverhaulCode
    for level in 1...8 {
      var snapshot:[String:Any]?
      for _ in 0..<220 {
        let(data,_)=try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:4025/view/\(code)")!)
        if let round=try JSONSerialization.jsonObject(with:data) as? [String:Any],round["number"] as? Int == level,round["puzzle"] != nil {snapshot=round;break}
        try await Task.sleep(for:.milliseconds(100))
      }
      let round=try XCTUnwrap(snapshot),puzzle=try XCTUnwrap(round["puzzle"] as? [String:Any]),cubes=try XCTUnwrap(puzzle["cubes"] as? [[String:Any]])
      XCTAssertEqual(puzzle["gridSize"] as? Int,level<=3 ? 4 : level<=7 ? 5 : 6)
      let starts=try XCTUnwrap(round["startsAt"] as? Double)
      try await Task.sleep(for:.seconds(max(0,(starts-Date().timeIntervalSince1970*1000+200)/1000)))
      capture(app,"Progressive grid level \(level)")
      XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:15))
      app.segmentedControls.buttons["Type Answer"].tap()
      reveal(app.textFields["liveTypedAnswer"],app)
      app.textFields["liveTypedAnswer"].tap();app.textFields["liveTypedAnswer"].typeText(String(cubes.count))
      reveal(app.buttons["liveSubmit"],app);app.buttons["liveSubmit"].tap()
      XCTAssertTrue(app.staticTexts["Level \(level) complete"].waitForExistence(timeout:8))
    }
  }
  private var lastOverhaulCode = ""
  func testOverhaulSharedNumberParty() async throws {
    let app=try await startOverhaulParty(game:"number-memory")
    XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout:15))
    app.textFields["numberAnswer"].tap();app.textFields["numberAnswer"].typeText("0")
    reveal(app.buttons["numberSubmit"],app);app.buttons["numberSubmit"].tap()
    XCTAssertTrue(app.staticTexts["Level 1 results"].waitForExistence(timeout:6))
    capture(app,"Shared number reveal")
    XCTAssertTrue(app.buttons["numberPlayAgain"].waitForExistence(timeout:12))
    capture(app,"Shared number party results")
  }
  func testOverhaulSharedReactionParty() async throws {
    let app=try await startOverhaulParty(game:"reaction-time")
    for attempt in 1...5 {
      let area=app.buttons["reactionTapArea"]
      XCTAssertTrue(area.waitForExistence(timeout:20));area.tap()
      if attempt<5 {
        let next=XCTNSPredicateExpectation(predicate:NSPredicate(format:"label == %@","Attempt \(attempt+1)/5"),object:app.staticTexts["reactionAttempt"])
        XCTAssertEqual(XCTWaiter.wait(for:[next],timeout:10),.completed)
      }
    }
    XCTAssertTrue(app.buttons["reactionPlayAgain"].waitForExistence(timeout:12))
    capture(app,"Shared reaction party results")
  }
  func testFriendsCountingEightPlayerFinishAndRematch() async throws {
    let app=try await startOverhaulParty(game:"counting-boxes",finish:true)
    var answer:Int?
    for _ in 0..<60 {
      let(data,_)=try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:4025/view/\(lastOverhaulCode)")!)
      if let round=try JSONSerialization.jsonObject(with:data) as? [String:Any],let puzzle=round["puzzle"] as? [String:Any],let cubes=puzzle["cubes"] as? [[String:Any]] {answer=cubes.count;break}
      try await Task.sleep(for:.milliseconds(100))
    }
    let total=try XCTUnwrap(answer)
    XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:15))
    app.segmentedControls.buttons["Type Answer"].tap()
    app.textFields["liveTypedAnswer"].tap();app.textFields["liveTypedAnswer"].typeText(String(total))
    app.buttons["liveSubmit"].tap()
    XCTAssertTrue(app.staticTexts["You Won!"].waitForExistence(timeout:20))
    capture(app,"Eight player cube survival final")
    reveal(app.buttons["liveRematch"],app);app.buttons["liveRematch"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label,lastOverhaulCode)
  }
  func testFriendsVisualEightPlayerParty() async throws {
    let app = try await startOverhaulParty(game:"visual-memory")
    for attempt in 1...3 {
      var observation: [String: Any]?
      for _ in 0..<200 {
        let url = URL(string: "http://127.0.0.1:4025/observation/\(lastOverhaulCode)")!
        let (data, _) = try await URLSession.shared.data(from: url)
        let response = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        if let player = response?["memory"] as? [String: Any], player["attempt"] as? Int == attempt {
          observation = player
          break
        }
        try await Task.sleep(for: .milliseconds(100))
      }
      let pattern = try XCTUnwrap(observation?["highlighted"] as? [Int])
      let size = try XCTUnwrap(observation?["gridSize"] as? Int)
      let wrong = (0..<size * size).filter { !pattern.contains($0) }.prefix(3)
      for tile in wrong {
        let button = app.buttons["memoryTile.\(tile)"]
        XCTAssertTrue(button.waitForExistence(timeout: 10))
        reveal(button, app)
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: button)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 10), .completed)
        button.tap()
      }
      if attempt < 3 {
        XCTAssertTrue(app.staticTexts["memorySharedResults"].waitForExistence(timeout: 12))
        capture(app, "Eight-player shared hearts, attempt \(attempt)")
      }
    }
    XCTAssertTrue(app.buttons["memoryPlayAgain"].waitForExistence(timeout:15))
    reveal(app.buttons["memoryPlayAgain"],app);app.buttons["memoryPlayAgain"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label,lastOverhaulCode)
  }
  private func startOverhaulParty(game:String, finish:Bool = false) async throws -> XCUIApplication {
    continueAfterFailure=false
    let app=XCUIApplication();app.launchArguments=["-debug.apiOrigin","http://127.0.0.1:4024","-debug.webOrigin","http://127.0.0.1:4024"];app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout:3){app.textFields["onboardingName"].tap();app.textFields["onboardingName"].typeText("Party Tester");app.buttons["onboardingContinue"].tap()}
    home(app);app.buttons["tab.games"].tap();reveal(app.buttons["game.\(game)"],app);app.buttons["game.\(game)"].tap()
    app.buttons["Play with Friends"].tap()
    XCTAssertFalse(app.segmentedControls["liveMode"].exists)
    app.buttons["createLiveRoom"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:12))
    let code=app.staticTexts["liveRoomCode"].label
    lastOverhaulCode = code
    let (_,response)=try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:4025/join/\(code)/\(finish ? "party-fail" : "party" )")!)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode,200)
    reveal(app.buttons["liveReady"],app);app.buttons["liveReady"].tap()
    XCTAssertTrue(app.buttons["liveStart"].waitForExistence(timeout:5));reveal(app.buttons["liveStart"],app);app.buttons["liveStart"].tap()
    return app
  }
  func testOverhaulGameFirstAndSoloSurvival() throws {
    continueAfterFailure = false
    let app=XCUIApplication()
    app.launchArguments=["-debug.apiOrigin","http://127.0.0.1:4024","-debug.webOrigin","http://127.0.0.1:4024"]
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout:3){app.textFields["onboardingName"].tap();app.textFields["onboardingName"].typeText("Survivor");app.buttons["onboardingContinue"].tap()}
    home(app);app.buttons["tab.games"].tap()
    XCTAssertFalse(app.segmentedControls["gamesMode"].exists)
    app.buttons["game.counting-boxes"].tap()
    XCTAssertTrue(app.buttons["Practice Solo"].waitForExistence(timeout:5))
    app.buttons["Practice Solo"].tap()
    XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:20))
    app.segmentedControls.buttons["Type Answer"].tap()
    app.textFields["liveTypedAnswer"].tap();app.textFields["liveTypedAnswer"].typeText("12")
    capture(app,"Centered counting answer and keyboard")
    app.segmentedControls.buttons["Quick Count"].tap()
    XCTAssertEqual(app.staticTexts["liveCount"].label,"12")
    app.segmentedControls.buttons["Type Answer"].tap()
    XCTAssertEqual(app.textFields["liveTypedAnswer"].value as? String,"12")
    app.buttons["Clear"].tap()
    reveal(app.buttons["liveSubmit"],app);app.buttons["liveSubmit"].tap()
    XCTAssertTrue(app.buttons["liveViewResults"].waitForExistence(timeout:10))
    reveal(app.buttons["liveViewResults"],app);app.buttons["liveViewResults"].tap()
    XCTAssertTrue(app.buttons["Play Again"].waitForExistence(timeout:5))
    capture(app,"Survival results")
    reveal(app.buttons["Play Again"],app);app.buttons["Play Again"].tap()
    XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:20))
    app.buttons["activeMatchBack"].tap()
    app.buttons["Return Home"].tap()
    XCTAssertTrue(app.buttons["resumeSoloGame"].waitForExistence(timeout:5))
    reveal(app.buttons["practiceSolo"],app);app.buttons["practiceSolo"].tap()
    app.buttons["game.counting-boxes"].tap()
    XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:20))
    XCTAssertFalse(app.buttons["Play with Friends"].exists)
  }
  func testAvatarCollectionsSaveAndRelaunch() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-debug.apiOrigin", "http://127.0.0.1:4024", "-debug.webOrigin", "http://127.0.0.1:4024"]
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout: 4) {
      app.textFields["onboardingName"].tap(); app.textFields["onboardingName"].typeText("Avatar Tester")
      app.buttons["onboardingContinue"].tap()
    }
    home(app)
    for id in ["bunny", "planet"] {
      app.buttons["tab.profile"].tap()
      reveal(app.buttons["editProfile"], app)
      app.buttons["editProfile"].tap()
      XCTAssertTrue(app.navigationBars["Edit Profile"].waitForExistence(timeout: 5))
      XCTAssertFalse(app.buttons["Take a Photo"].exists)
      XCTAssertFalse(app.buttons["Choose from Photos"].exists)
      if id == "planet" {
        let icons = app.segmentedControls.buttons["Icons"]
        reveal(icons, app)
        icons.tap()
      }
      reveal(app.buttons["avatar.\(id)"], app)
      app.buttons["avatar.\(id)"].tap()
      XCTAssertTrue(app.buttons["avatar.\(id)"].isSelected)
      capture(app, "Avatar picker \(id)")
      reveal(app.buttons["Save Profile"], app)
      app.buttons["Save Profile"].tap()
      XCTAssertTrue(app.buttons["editProfile"].waitForExistence(timeout: 8))
      app.terminate(); app.launch(); home(app)
      app.buttons["tab.profile"].tap()
      XCTAssertTrue(app.otherElements["profileAvatar"].waitForExistence(timeout: 5) || app.images["profileAvatar"].exists)
      XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "profileAvatar").firstMatch.label.contains(id))
    }
    capture(app, "Saved profile avatar")
  }
  func testHomeLiveFirstNavigationAndBack() throws {
    let app = launch()
    XCTAssertTrue(app.buttons["playLive"].exists)
    XCTAssertTrue(app.buttons["practiceSolo"].exists)
    XCTAssertFalse(app.buttons["createChallenge"].exists)
    XCTAssertFalse(app.buttons["openInvitation"].exists)
    app.buttons["practiceSolo"].tap()
    XCTAssertTrue(app.buttons["game.counting-boxes"].waitForExistence(timeout:5))
    XCTAssertFalse(app.segmentedControls["gamesMode"].exists)
    home(app)
    app.buttons["tab.games"].tap()
    app.buttons["game.counting-boxes"].tap()
    XCTAssertTrue(app.buttons["Play with Friends"].exists)
    XCTAssertTrue(app.buttons["Practice Solo"].exists)
    XCTAssertFalse(app.buttons["Challenge a Friend"].exists)
    app.buttons["Play with Friends"].tap()
    XCTAssertTrue(app.buttons["createLiveRoom"].waitForExistence(timeout:5))
    XCTAssertFalse(app.segmentedControls["liveMode"].exists)
    capture(app,"Unified room entry")
  }

  func testCreateCopyShareAndJoinRooms() async throws {
    let app = launch()
    app.buttons["playLive"].tap();app.buttons["createLiveRoom"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:12))
    let code = app.staticTexts["liveRoomCode"].label
    XCTAssertEqual(code.count,6)
    app.buttons["copyRoomCode"].tap()
    XCTAssertEqual(app.buttons["copyRoomCode"].label,"Room code copied")
    reveal(app.buttons["chooseRoomGame"],app);app.buttons["chooseRoomGame"].tap()
    app.buttons["Number Memory"].tap()
    XCTAssertTrue(app.staticTexts["Number Memory"].waitForExistence(timeout:5))
    home(app)
    reveal(app.buttons["resumeLiveRoom"],app);app.buttons["resumeLiveRoom"].tap()
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
    capture(app,"Resumed unified room")
  }
  func testTwoHomeActionsWithLargeText() {
    let app = launch(largeText:true)
    XCTAssertFalse(app.buttons["createChallenge"].exists)
    reveal(app.buttons["playLive"],app)
    XCTAssertLessThanOrEqual(app.buttons["playLive"].frame.maxX,app.frame.maxX)
    capture(app,"Friends accessibility home")
  }

  func testTwoSimulatorHost() async throws { try await pairedPlay(host:true) }
  func testTwoSimulatorGuest() async throws { try await pairedPlay(host:false) }
  private func pairedPlay(host:Bool) async throws {
    let app=launch()
    XCTAssertFalse(app.buttons["createChallenge"].exists)
    reveal(app.buttons["playLive"],app);app.buttons["playLive"].tap()
    XCTAssertFalse(app.segmentedControls["liveMode"].exists)
    var code=""
    if host {
      app.buttons["createLiveRoom"].tap()
      XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:15))
      code=app.staticTexts["liveRoomCode"].label
      _ = try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:4025/pair/\(code)")!)
    } else {
      for _ in 0..<150 {
        let(data,_)=try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:4025/pair")!)
        let object=try JSONSerialization.jsonObject(with:data) as? [String:Any]
        if let value=object?["code"] as? String {code=value;break}
        try await Task.sleep(for:.milliseconds(200))
      }
      XCTAssertEqual(code.count,6)
      app.textFields["liveCode"].tap();app.textFields["liveCode"].typeText(code.lowercased())
      reveal(app.buttons["joinLiveRoom"],app);app.buttons["joinLiveRoom"].tap()
      XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:15))
    }
    reveal(app.buttons["liveReady"],app);app.buttons["liveReady"].tap()
    if host {
      let start=app.buttons["liveStart"]
      XCTAssertTrue(start.waitForExistence(timeout:15))
      let ready=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:start)
      XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:60),.completed)
      reveal(start,app);start.tap()
    }
    XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:35))
    app.segmentedControls.buttons["Type Answer"].tap()
    app.textFields["liveTypedAnswer"].tap();app.textFields["liveTypedAnswer"].typeText("0")
    reveal(app.buttons["liveSubmit"],app);app.buttons["liveSubmit"].tap()
    XCTAssertTrue(app.staticTexts["Level 1 complete"].waitForExistence(timeout:12))
    XCTAssertTrue(app.staticTexts["It’s a Draw!"].waitForExistence(timeout:20))
    capture(app,host ? "Two Simulator host results" : "Two Simulator guest results")
    if host {
      reveal(app.buttons["liveRematch"],app);app.buttons["liveRematch"].tap()
    }
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:25))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
    if host {
      reveal(app.buttons["chooseRoomGame"],app);app.buttons["chooseRoomGame"].tap()
      app.buttons["Visual Memory"].tap()
    }
    XCTAssertTrue(app.staticTexts["Visual Memory"].waitForExistence(timeout:25))
    reveal(app.buttons["liveReady"],app);app.buttons["liveReady"].tap()
    if host {
      let start=app.buttons["liveStart"]
      XCTAssertTrue(start.waitForExistence(timeout:15))
      let ready=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:start)
      XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:60),.completed)
      reveal(start,app);start.tap()
    }
    // Both real clients let the original recall deadlines expire.
    for attempt in 1...2 {
      let review = app.staticTexts["memorySharedResults"]
      XCTAssertTrue(review.waitForExistence(timeout: 45))
      capture(app, "Two-device shared timeout, attempt \(attempt)")
      let next = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: review)
      XCTAssertEqual(XCTWaiter.wait(for: [next], timeout: 10), .completed)
    }
    XCTAssertTrue(app.staticTexts["memoryGameOver"].waitForExistence(timeout: 45))
    XCTAssertTrue(app.buttons["leaveLiveRoom"].isHittable)
    if host { XCTAssertTrue(app.buttons["memoryPlayAgain"].isHittable) }
    capture(app,"Two Simulator Visual final results")
  }

  private func launch(largeText: Bool = false) -> XCUIApplication {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-debug.apiOrigin", "http://127.0.0.1:4024", "-debug.webOrigin", "http://127.0.0.1:4024"]
    if largeText { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"] }
    app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout: 5) {
      app.textFields["onboardingName"].tap()
      app.textFields["onboardingName"].typeText("Brain Tester")
      app.buttons["onboardingContinue"].tap()
    }
    home(app)
    return app
  }
  private func home(_ app: XCUIApplication) {
    for _ in 0..<8 {
      if app.buttons["tab.home"].waitForExistence(timeout: 1) { app.buttons["tab.home"].tap(); break }
      if app.buttons["activeMatchBack"].exists {
        app.buttons["activeMatchBack"].tap()
        app.buttons["Return Home"].tap()
      } else if app.navigationBars.buttons.firstMatch.exists { app.navigationBars.buttons.firstMatch.tap() }
    }
    XCTAssertTrue(app.buttons["playLive"].waitForExistence(timeout: 12))
    reveal(app.buttons["playLive"], app, down: true)
  }
  private func reveal(_ element: XCUIElement, _ app: XCUIApplication, down: Bool = false) {
    for _ in 0..<8 {
      if element.isHittable { return }
      if down { app.swipeDown() } else { app.swipeUp() }
    }
    XCTAssertTrue(element.isHittable)
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
  private func createRoom() async throws -> String {
    let base = URL(string: "http://127.0.0.1:4024/api/")!
    var request = URLRequest(url: base.appendingPathComponent("native/session"))
    request.httpMethod = "POST"
    let (_, response) = try await URLSession.shared.data(for: request)
    let token = try XCTUnwrap((response as? HTTPURLResponse)?.value(forHTTPHeaderField: "X-Brain-Session"))
    request = URLRequest(url: base.appendingPathComponent("live/rooms"))
    request.httpMethod = "POST"
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data(#"{"mode":"duel","capacity":2,"format":"counting-boxes","roundCount":5}"#.utf8)
    let (data, _) = try await URLSession.shared.data(for: request)
    let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    return try XCTUnwrap(object["code"] as? String)
  }
}

/// Current refinement checks: disposable API 4024, authenticated public-observation peers 4025.
@MainActor final class RefinementUITests: XCTestCase {
  private var code=""
  private func launch() -> XCUIApplication {
    continueAfterFailure=false
    let app=XCUIApplication();app.launchArguments=["-debug.apiOrigin","http://127.0.0.1:4024","-debug.webOrigin","http://127.0.0.1:4024"];app.launch()
    if app.textFields["onboardingName"].waitForExistence(timeout:3){app.textFields["onboardingName"].tap();app.textFields["onboardingName"].typeText("Refinement Tester");app.buttons["onboardingContinue"].tap()}
    home(app);return app
  }
  private func home(_ app:XCUIApplication){
    for _ in 0..<12 {
      if app.buttons["tab.home"].exists {app.buttons["tab.home"].tap();break}
      if app.buttons["activeMatchBack"].exists {
        app.buttons["activeMatchBack"].tap()
        app.buttons["Return Home"].tap()
      } else if app.navigationBars.buttons.firstMatch.exists {app.navigationBars.buttons.firstMatch.tap()}
    }
    XCTAssertTrue(app.buttons["homeJoinCode"].waitForExistence(timeout:12))
  }
  private func reveal(_ element:XCUIElement,_ app:XCUIApplication){
    for _ in 0..<8 {
      if element.isHittable{return}
      if element.exists && element.frame.minY < app.frame.midY {app.swipeDown()} else {app.swipeUp()}
    }
    XCTAssertTrue(element.isHittable)
  }
  private func capture(_ app:XCUIApplication,_ name:String){let a=XCTAttachment(screenshot:app.screenshot());a.name=name;a.lifetime = .keepAlways;add(a)}
  private func helper(_ path:String) async throws -> [String:Any] {
    let(data,response)=try await URLSession.shared.data(from:URL(string:"http://127.0.0.1:4025/\(path)")!)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode,200)
    return (try JSONSerialization.jsonObject(with:data,options:.fragmentsAllowed)) as? [String:Any] ?? [:]
  }
  private func tapCreate(_ app:XCUIApplication){
    reveal(app.buttons["createLiveRoom"],app);app.buttons["createLiveRoom"].tap()
    if app.buttons["Leave and Create Room"].waitForExistence(timeout:1){app.buttons["Leave and Create Room"].tap()}
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:12));code=app.staticTexts["liveRoomCode"].label
  }
  private func choose(_ game:String,_ app:XCUIApplication){
    reveal(app.buttons["chooseRoomGame"],app);app.buttons["chooseRoomGame"].tap()
    XCTAssertTrue(app.navigationBars["Choose a Game"].waitForExistence(timeout:5))
    XCTAssertFalse(app.buttons["tab.home"].isHittable)
    reveal(app.buttons["roomGame.\(game)"],app);app.buttons["roomGame.\(game)"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:5))
  }
  private func start(_ game:String,peers:String="party",oddRounds:Int? = nil) async throws -> XCUIApplication {
    let app=launch();reveal(app.buttons["playLive"],app);app.buttons["playLive"].tap();tapCreate(app)
    if game != "counting-boxes" {choose(game,app)}
    if let oddRounds {
      let selection = app.segmentedControls["oddRoundCount"].buttons["\(oddRounds) rounds"]
      reveal(selection, app)
      selection.tap()
      XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "selected == true"), object: selection)], timeout: 5), .completed)
    }
    _ = try await helper("join/\(code)/\(peers)")
    reveal(app.buttons["liveReady"],app);app.buttons["liveReady"].tap()
    let button=app.buttons["liveStart"];XCTAssertTrue(button.waitForExistence(timeout:10))
    let ready=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:button)
    XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:20),.completed)
    reveal(button,app);button.tap();return app
  }
  private func memory(_ level:Int,attempt:Int) async throws -> [String:Any] {
    for _ in 0..<200 {
      if let p=try await helper("observation/\(code)")["memory"] as? [String:Any],p["level"] as? Int==level,p["attempt"] as? Int==attempt{return p}
      try await Task.sleep(for:.milliseconds(100))
    }
    throw NSError(domain:"Memory public observation",code:1)
  }
  private func tapTiles(_ tiles:[Int],_ app:XCUIApplication){
    guard let first=tiles.first else{return}
    let button=app.buttons["memoryTile.\(first)"];XCTAssertTrue(button.waitForExistence(timeout:10))
    reveal(button,app)
    let ready=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:button)
    XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:12),.completed)
    for tile in tiles {reveal(app.buttons["memoryTile.\(tile)"],app);app.buttons["memoryTile.\(tile)"].tap()}
  }
  func testFollowupHomeAndSoundPreference() throws {
    let app=launch();XCTAssertFalse(app.staticTexts["Recent Battles"].exists)
    XCTAssertTrue(app.buttons["homeJoinCode"].isHittable);capture(app,"Focused Home with Create a room and lavender join pill")
    app.buttons["openProfile"].tap()
    let sound=app.switches["soundEffectsToggle"];reveal(sound,app)
    let previous=sound.value as? String
    if previous != "0" {sound.coordinate(withNormalizedOffset:CGVector(dx:0.94,dy:0.5)).tap()}
    let off=XCTNSPredicateExpectation(predicate:NSPredicate(format:"value == %@","0"),object:sound)
    XCTAssertEqual(XCTWaiter.wait(for:[off],timeout:4),.completed)
    app.buttons["Done"].tap();app.terminate();app.launch();home(app);app.buttons["openProfile"].tap()
    reveal(app.switches["soundEffectsToggle"],app);XCTAssertEqual(app.switches["soundEffectsToggle"].value as? String,"0")
    if previous != "0" {app.switches["soundEffectsToggle"].coordinate(withNormalizedOffset:CGVector(dx:0.94,dy:0.5)).tap()};app.buttons["Done"].tap()
    app.buttons["homeJoinCode"].tap();XCTAssertTrue(app.textFields["liveCode"].waitForExistence(timeout:5))
  }
  func testFollowupConnectedCountingReadyBarrierAndRematch() async throws {
    let app=try await start("counting-boxes",peers:"duel-perfect")
    _ = try await helper("fail-after/\(code)/2")
    for level in 1...2 {
      var current:[String:Any]=[:]
      for _ in 0..<200 {let view=try await helper("view/\(code)");if view["number"] as? Int==level,view["puzzle"] != nil {current=view;break};try await Task.sleep(for:.milliseconds(100))}
      let puzzle=try XCTUnwrap(current["puzzle"] as? [String:Any]),cubes=try XCTUnwrap(puzzle["cubes"] as? [[String:Any]])
      XCTAssertEqual(puzzle["columnSpacing"] as? Int,1)
      XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:12))
      app.segmentedControls.buttons["Type Answer"].tap();app.textFields["liveTypedAnswer"].tap();app.textFields["liveTypedAnswer"].typeText(String(cubes.count));app.buttons["liveSubmit"].tap()
      if level==1 {
        let ready=app.buttons["liveNextReady"];XCTAssertTrue(ready.waitForExistence(timeout:8));XCTAssertFalse(app.buttons["skipReveal"].exists)
        capture(app,"Connected structure and survivor Ready barrier")
        try await Task.sleep(for:.seconds(2));XCTAssertTrue(ready.exists)
        reveal(ready,app);ready.tap()
      }
    }
    XCTAssertTrue(app.buttons["liveRematch"].waitForExistence(timeout: 12))
    XCTAssertTrue(app.buttons["liveRematch"].isHittable)
    XCTAssertTrue(app.buttons["leaveLiveRoom"].isHittable)
    let nextGame = app.buttons["chooseNextRoomGame"]
    XCTAssertTrue(nextGame.isHittable)
    capture(app, "Pinned Counting Boxes results actions")
    nextGame.tap()
    app.buttons["roomGame.visual-memory"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label, code)
    XCTAssertTrue(app.staticTexts["Visual Memory"].exists)
  }
  func testFollowupVisualCountdownAndFinalTileFeedback() async throws {
    let app=try await start("visual-memory",peers:"party-perfect")
    let first=try await memory(1,attempt:1),pattern=try XCTUnwrap(first["highlighted"] as? [Int])
    tapTiles(pattern,app)
    XCTAssertTrue(app.staticTexts["memorySharedResults"].waitForExistence(timeout:6));capture(app,"Perfect recap during the next-pattern countdown")
    try await Task.sleep(for:.seconds(1));XCTAssertTrue(app.staticTexts["memorySharedResults"].exists)
    let second=try await memory(2,attempt:1),next=try XCTUnwrap(second["highlighted"] as? [Int]),size=try XCTUnwrap(second["gridSize"] as? Int)
    let wrong=try XCTUnwrap((0..<size*size).first{!next.contains($0)})
    tapTiles([wrong]+next,app)
    XCTAssertTrue(app.staticTexts["memorySharedResults"].waitForExistence(timeout:6));capture(app,"Mistake recap during the synchronized countdown")
    XCTAssertFalse(app.buttons["memoryRetry"].exists)
  }
  func testAppearanceSwitchPersistsWithTheSameProfileAndRoom() {
    let app = launch()
    let profile = app.buttons["openProfile"]
    let profileLabel = profile.label
    let social = app.buttons["appearance.social-rivalry"]
    let night = app.buttons["appearance.game-night"]
    let hero = app.staticTexts["Gather your friends"]

    profile.tap()
    XCTAssertTrue(social.waitForExistence(timeout: 5))
    social.tap()
    XCTAssertTrue(social.isSelected)
    capture(app, "Appearance previews")
    app.buttons["Done"].tap()
    XCTAssertTrue(app.staticTexts["Play with Friends"].exists)
    capture(app, "Social Rivalry Home")
    app.buttons["tab.games"].tap()
    XCTAssertTrue(app.buttons["game.mixed-battle"].waitForExistence(timeout: 5))
    capture(app, "Social Rivalry Games")
    home(app)
    app.buttons["playLive"].tap()
    tapCreate(app)
    let roomCode = code
    app.buttons["liveReady"].tap()
    let undoReady = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "label == %@", "Undo Ready"),
      object: app.buttons["liveReady"]
    )
    XCTAssertEqual(XCTWaiter.wait(for: [undoReady], timeout: 5), .completed)
    capture(app, "Social Rivalry lobby")

    home(app)
    profile.tap()
    XCTAssertTrue(night.waitForExistence(timeout: 5))
    night.tap()
    XCTAssertTrue(night.isSelected)
    XCTAssertFalse(social.isSelected)
    capture(app, "Game Night Settings")
    app.buttons["Done"].tap()
    XCTAssertTrue(hero.waitForExistence(timeout: 5))
    XCTAssertEqual(profile.label, profileLabel)
    capture(app, "Game Night Home")
    app.buttons["tab.games"].tap()
    XCTAssertTrue(app.buttons["game.mixed-battle"].waitForExistence(timeout: 5))
    capture(app, "Game Night Games")
    home(app)
    XCTAssertTrue(hero.exists)
    app.terminate()
    app.launch()
    XCTAssertTrue(hero.waitForExistence(timeout: 12))
    XCTAssertEqual(profile.label, profileLabel)

    let resume = app.buttons["resumeLiveRoom"]
    XCTAssertTrue(resume.waitForExistence(timeout: 10))
    reveal(resume, app)
    resume.tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label, roomCode)
    XCTAssertEqual(app.buttons["liveReady"].label, "Undo Ready")
    capture(app, "Game Night lobby")

    home(app)
    profile.tap()
    XCTAssertTrue(night.waitForExistence(timeout: 5))
    XCTAssertTrue(night.isSelected)
    social.tap()
    app.buttons["Done"].tap()
    XCTAssertTrue(app.staticTexts["Play with Friends"].waitForExistence(timeout: 5))
    XCTAssertFalse(hero.exists)
  }

  func testHomeJoinSharingPickerAndProfileHistory() throws {
    let app=launch();XCTAssertFalse(app.staticTexts["Recent Battles"].exists)
    XCTAssertTrue(app.buttons["practiceSolo"].exists)
    app.buttons["playLive"].tap();tapCreate(app)
    app.buttons["chooseRoomGame"].tap()
    XCTAssertTrue(app.buttons["roomGame.counting-boxes"].waitForExistence(timeout:5))
    XCTAssertTrue(app.buttons["roomGame.counting-boxes"].isSelected)
    capture(app,"Room picker reuses Games cards")
    app.buttons["roomGame.number-memory"].tap()
    XCTAssertTrue(app.staticTexts["Number Memory"].waitForExistence(timeout:5))
    app.terminate();app.launch()
    let resume = app.buttons["resumeLiveRoom"]
    XCTAssertTrue(resume.waitForExistence(timeout:10))
    XCTAssertFalse(app.staticTexts["liveRoomCode"].exists)
    reveal(resume,app);resume.tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10))
    XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
    app.buttons["copyRoomCode"].tap();XCTAssertEqual(app.buttons["copyRoomCode"].label,"Room code copied")
    home(app);XCTAssertTrue(app.buttons["resumeLiveRoom"].waitForExistence(timeout:8))
    app.buttons["homeJoinCode"].tap();XCTAssertTrue(app.textFields["liveCode"].waitForExistence(timeout:5))
    XCTAssertFalse(app.buttons["createLiveRoom"].exists)
    app.buttons["pasteLiveCode"].tap()
    XCTAssertEqual(app.textFields["liveCode"].value as? String,code)
    reveal(app.buttons["joinLiveRoom"],app);app.buttons["joinLiveRoom"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10));XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
    app.buttons["shareRoomInvite"].tap()
    XCTAssertTrue(app.buttons["Close"].waitForExistence(timeout:5) || app.otherElements["ActivityListView"].exists || app.cells.firstMatch.exists)
    capture(app,"Short native room invite")
    app.terminate();app.launch();home(app);app.buttons["tab.profile"].tap()
    reveal(app.buttons["profileMatchHistory"],app);app.buttons["profileMatchHistory"].tap()
    XCTAssertTrue(app.navigationBars["Battle History"].waitForExistence(timeout:5))
  }
  func testNumberPerfectThenEliminationParty() async throws {
    let app=try await start("number-memory",peers:"party-perfect")
    var number=""
    for _ in 0..<80 {
      if let p=try await helper("observation/\(code)")["number"] as? [String:Any],p["level"] as? Int==1,let n=p["number"] as? String {number=n;break}
      try await Task.sleep(for:.milliseconds(100))
    }
    XCTAssertFalse(number.isEmpty);XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout:12))
    app.textFields["numberAnswer"].tap();app.textFields["numberAnswer"].typeText(number);reveal(app.buttons["numberSubmit"],app);app.buttons["numberSubmit"].tap()
    XCTAssertTrue(app.staticTexts["Level 1 results"].waitForExistence(timeout:3));capture(app,"Two second number success")
    _ = try await helper("fail-after/\(code)/3")
    XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout:12))
    app.textFields["numberAnswer"].tap();app.textFields["numberAnswer"].typeText("0");reveal(app.buttons["numberSubmit"],app);app.buttons["numberSubmit"].tap()
    XCTAssertTrue(app.staticTexts["Level 2 results"].waitForExistence(timeout:5));capture(app,"Six second number elimination")
    XCTAssertTrue(app.buttons["numberPlayAgain"].waitForExistence(timeout:25));capture(app,"Number final rankings")
  }
  func testVisualPerfectAndMistakeReviews() async throws {
    let app=try await start("visual-memory",peers:"party-perfect")
    let first=try await memory(1,attempt:1);tapTiles(try XCTUnwrap(first["highlighted"] as? [Int]),app)
    XCTAssertTrue(app.staticTexts["memorySharedResults"].waitForExistence(timeout:3));capture(app,"Perfect Visual review")
    let second=try await memory(2,attempt:1);let pattern=try XCTUnwrap(second["highlighted"] as? [Int]);let size=try XCTUnwrap(second["gridSize"] as? Int)
    let wrong=try XCTUnwrap((0..<size*size).first{!pattern.contains($0)})
    tapTiles([wrong]+pattern,app)
    XCTAssertTrue(app.staticTexts["1 mistake · 0 hearts lost"].waitForExistence(timeout:4));capture(app,"Visual mistake recap")
    XCTAssertFalse(app.buttons["memoryRetry"].exists)
  }
  func testSoloMemoryPatternWaitsForRecallBeforeAcceptingTiles() throws {
    let app=launch();app.buttons["practiceSolo"].tap();app.buttons["game.visual-memory"].tap()
    let tile=app.buttons["memoryTile.0"]
    XCTAssertTrue(tile.waitForExistence(timeout:8))
    capture(app,"Solo pattern remains locked while memorizing")
    let recall=XCTNSPredicateExpectation(predicate:NSPredicate(format:"label == %@","Tap the pattern"),object:app.staticTexts["memoryPhase"])
    XCTAssertEqual(XCTWaiter.wait(for:[recall],timeout:8),.completed)
    XCTAssertTrue(tile.isEnabled);capture(app,"Solo recall starts after pattern fades out")
    tile.tap();XCTAssertFalse(tile.isEnabled)
    XCTAssertFalse(app.buttons["memoryRetry"].exists)
  }
  func testVisualHeartsFlipsAndAutomaticRematch() async throws {
    let app=try await start("visual-memory")
    for attempt in 1...3 {
      let p=try await memory(1,attempt:attempt),pattern=try XCTUnwrap(p["highlighted"] as? [Int]),size=try XCTUnwrap(p["gridSize"] as? Int)
      let wrong=Array(0..<size*size).filter{!pattern.contains($0)}
      if attempt==1 {
        tapTiles([pattern[0]],app);try await Task.sleep(for:.seconds(0.5));capture(app,"Correct tile with a checkmark")
        let duplicate=app.buttons["memoryTile.\(wrong[0])"];reveal(duplicate,app)
        let coordinate=duplicate.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5));coordinate.tap();coordinate.tap()
        tapTiles(Array(wrong[1...2]),app)
      } else {tapTiles(Array(wrong.prefix(3)),app)}
      if attempt < 3 {
        XCTAssertTrue(app.staticTexts["memorySharedResults"].waitForExistence(timeout: 5))
        capture(app, "Heart loss and countdown, attempt \(attempt)")
      }
      XCTAssertFalse(app.buttons["memoryRetry"].exists)
    }
    XCTAssertTrue(app.buttons["memoryPlayAgain"].waitForExistence(timeout:12));capture(app,"Visual persistent final results")
    reveal(app.buttons["memoryPlayAgain"],app);app.buttons["memoryPlayAgain"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10));XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
  }
  private func oddRound(_ round:Int,_ app:XCUIApplication) async throws {
    var target:Int?
    for _ in 0..<200 {
      if let odd=try await helper("observation/\(code)")["odd"] as? [String:Any],odd["round"] as? Int==round,let puzzle=odd["puzzle"] as? [String:Any],let tiles=puzzle["tiles"] as? [[String:Any]] {
        let keys=tiles.map{String(describing:$0["glyph"]!)+":"+String(describing:$0["rotation"]!)}
        target=keys.firstIndex{key in keys.filter{$0==key}.count==1};break
      }
      try await Task.sleep(for:.milliseconds(100))
    }
    let tile=try XCTUnwrap(target),button=app.buttons["oddTile.\(tile)"]
    XCTAssertTrue(button.waitForExistence(timeout:10));reveal(button,app);button.tap()
  }
  func testOddSpeedFeedbackAndNaturalFinalStats() async throws {
    let app=try await start("odd-one-out", oddRounds: 5)
    for round in 1...5 {try await oddRound(round,app);if round<5{XCTAssertTrue(app.staticTexts["oddFeedback"].waitForExistence(timeout:5))}}
    XCTAssertTrue(app.buttons["oddViewResults"].waitForExistence(timeout:10))
    reveal(app.buttons["oddViewResults"],app);app.buttons["oddViewResults"].tap()
    XCTAssertTrue(app.staticTexts["oddAverageResponse"].waitForExistence(timeout:10))
    XCTAssertTrue(app.staticTexts["Correct answers · 5 of 5"].exists)
    XCTAssertFalse(app.staticTexts["Level 13 reached"].exists);capture(app,"Odd score correct count and response average")
    reveal(app.buttons["oddPlayAgain"],app);app.buttons["oddPlayAgain"].tap()
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10));XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
  }
  func testSoloInputSwitchingResultsAndReplay() throws {
    let app=launch();app.buttons["practiceSolo"].tap();app.buttons["game.counting-boxes"].tap()
    XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:20))
    app.segmentedControls.buttons["Type Answer"].tap()
    app.textFields["liveTypedAnswer"].tap();app.textFields["liveTypedAnswer"].typeText("12")
    capture(app,"Compact solo input above keyboard")
    app.segmentedControls.buttons["Quick Count"].tap();XCTAssertEqual(app.staticTexts["liveCount"].label,"12")
    app.segmentedControls.buttons["Type Answer"].tap();XCTAssertEqual(app.textFields["liveTypedAnswer"].value as? String,"12")
    app.buttons["Clear"].tap();app.buttons["liveSubmit"].tap()
    XCTAssertTrue(app.buttons["liveRematch"].waitForExistence(timeout:12));capture(app,"Solo persistent results")
    reveal(app.buttons["liveRematch"],app);app.buttons["liveRematch"].tap()
    XCTAssertTrue(app.textFields["liveTypedAnswer"].waitForExistence(timeout:20))
    XCTAssertTrue(app.segmentedControls.buttons["Type Answer"].isSelected)
  }
  func testMixedRefinedGamesAndSameRoomRematch() async throws {
    let app=try await start("mixed-battle")
    XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:20));app.buttons["liveSubmit"].tap()
    XCTAssertTrue(app.staticTexts["Game 1 complete"].waitForExistence(timeout:5))
    let p=try await memory(1,attempt:1),pattern=try XCTUnwrap(p["highlighted"] as? [Int]),size=try XCTUnwrap(p["gridSize"] as? Int)
    tapTiles(Array((0..<size*size).filter{!pattern.contains($0)}.prefix(3)),app)
    XCTAssertTrue(app.staticTexts["memorySharedResults"].waitForExistence(timeout:5));capture(app,"Mixed pattern fade recall and heart review")
    // Verify the normal bounded stage also advances an inactive survivor.
    // Standalone coverage above exercises all three manual heart-loss attempts.
    XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout:75));app.textFields["numberAnswer"].tap();app.textFields["numberAnswer"].typeText("0");reveal(app.buttons["numberSubmit"],app);app.buttons["numberSubmit"].tap()
    XCTAssertTrue(app.staticTexts["reactionAttempt"].waitForExistence(timeout:30))
    var tappedAttempts=Set<String>()
    for _ in 0..<100 {
      guard app.staticTexts["reactionAttempt"].exists else {break}
      let attempt=app.staticTexts["reactionAttempt"].label
      let target=app.buttons["reactionTapArea"]
      // Interrupted/expired attempts can already be settled under Simulator load.
      // Follow the current authorization instead of waiting for a missed label.
      if target.exists && target.isEnabled && target.isHittable && tappedAttempts.insert(attempt).inserted {target.tap()}
      try await Task.sleep(for:.milliseconds(200))
    }
    for round in 1...5 {try await oddRound(round,app)}
    XCTAssertTrue(app.staticTexts["quickMathExpression"].waitForExistence(timeout:20))
    XCTAssertTrue(app.buttons["quickMathAnswer.0"].isHittable)
    app.buttons["quickMathAnswer.0"].tap()
    capture(app, "Quick Math in Mixed Battle")
    let object = app.descendants(matching: .any).matching(identifier: "objectMemoryRecognition").firstMatch
    XCTAssertTrue(object.waitForExistence(timeout: 50))
    XCTAssertTrue(app.buttons["objectMemoryNo"].isHittable)
    capture(app, "Object Memory in Mixed Battle")
    XCTAssertTrue(app.buttons["liveRematch"].waitForExistence(timeout: 65))
    capture(app, "Seven-game Mixed results")
    reveal(app.buttons["liveRematch"],app);app.buttons["liveRematch"].tap();XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10));XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
  }
  func testVisualEarlyFinisherKeepsTheSameBoardWhilePeerPlays() async throws {
    let app = try await start("visual-memory", peers: "duel-hold")
    let round = try await memory(1, attempt: 1)
    let pattern = try XCTUnwrap(round["highlighted"] as? [Int])
    let tile = app.buttons["memoryTile.\(pattern[0])"]
    XCTAssertTrue(tile.waitForExistence(timeout: 7))
    let before = tile.frame
    tapTiles(pattern, app)
    let phase = app.staticTexts["memoryPhase"]
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "label == %@", "Level complete!"), object: phase)], timeout: 4), .completed)
    XCTAssertEqual(app.staticTexts["memoryCompletionCount"].label, "1 of 2 players finished")
    XCTAssertEqual(tile.frame, before)
    XCTAssertEqual(tile.value as? String, "Correct")
    XCTAssertFalse(tile.isEnabled)
    capture(app, "Visual Memory completed board")
  }

  func testActiveMatchBackAndLeaveHaveSeparateConfirmations() async throws {
    let app = try await start("counting-boxes", peers: "duel-perfect")
    let back = app.buttons["activeMatchBack"]
    XCTAssertTrue(back.waitForExistence(timeout: 5))
    var deadline: Double?
    for _ in 0..<20 {
      deadline = try await helper("view/\(code)")["deadline"] as? Double
      if deadline != nil { break }
      try await Task.sleep(for: .milliseconds(150))
    }
    let originalDeadline = try XCTUnwrap(deadline)
    let startEdge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.45))
    let endEdge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.45))
    startEdge.press(forDuration: 0.05, thenDragTo: endEdge)
    XCTAssertTrue(back.exists)
    back.tap()
    XCTAssertTrue(app.buttons["Keep Playing"].waitForExistence(timeout: 4))
    capture(app, "Return to Home confirmation")
    let duringConfirmation = try await helper("view/\(code)")["deadline"] as? Double
    XCTAssertEqual(duringConfirmation, originalDeadline)
    app.buttons["Keep Playing"].tap()
    XCTAssertTrue(back.exists)
    back.tap()
    app.buttons["Return Home"].tap()
    let resume = app.buttons["resumeLiveRoom"]
    XCTAssertTrue(resume.waitForExistence(timeout: 8))
    reveal(resume, app)
    resume.tap()
    XCTAssertTrue(back.waitForExistence(timeout: 8))
    let afterResume = try await helper("view/\(code)")["deadline"] as? Double
    XCTAssertEqual(afterResume, originalDeadline)
    let leave = app.buttons["leaveLiveRoom"]
    reveal(leave, app)
    leave.tap()
    XCTAssertTrue(app.buttons["Keep Playing"].waitForExistence(timeout: 4))
    capture(app, "Destructive leave confirmation")
    app.buttons.matching(NSPredicate(format: "label == %@ AND identifier != %@", "Leave Room", "leaveLiveRoom")).firstMatch.tap()
    XCTAssertTrue(app.buttons["homeJoinCode"].waitForExistence(timeout: 8))
    XCTAssertFalse(resume.exists)
  }

  func testGameColorsPersistAndResetIndependently() {
    let app = launch()
    app.buttons["openProfile"].tap()
    let colors = app.descendants(matching: .any)["gameColors.Visual Memory"].firstMatch
    reveal(colors, app)
    colors.tap()
    let forest = app.buttons["Forest"].firstMatch
    reveal(forest, app)
    forest.tap()
    XCTAssertTrue(forest.isSelected)
    capture(app, "Game Colors options")
    app.buttons["Done"].tap()
    app.terminate()
    app.launch()
    home(app)
    app.buttons["openProfile"].tap()
    let reset = app.buttons["Reset Game Colors"]
    reveal(reset, app)
    XCTAssertTrue(reset.isEnabled)
    reset.tap()
    XCTAssertFalse(reset.isEnabled)
    XCTAssertTrue(app.staticTexts["Terracotta"].exists)
  }

  func testObjectMemoryStudyRecognitionAndResultsInBothAppearances() {
    let app = launch()
    for appearance in ["social-rivalry", "game-night"] {
      home(app)
      app.buttons["openProfile"].tap()
      let style = app.buttons["appearance.\(appearance)"]
      XCTAssertTrue(style.waitForExistence(timeout: 5))
      reveal(style, app)
      style.tap()
      app.buttons["Done"].tap()
      app.buttons["practiceSolo"].tap()
      let card = app.buttons["game.object-memory"]
      reveal(card, app)
      card.tap()
      let countdown = app.staticTexts["objectMemoryCountdown"]
      XCTAssertTrue(countdown.waitForExistence(timeout: 12))
      XCTAssertTrue(["1", "2", "3"].contains(countdown.label))
      let study = (0..<3).map {
        app.descendants(matching: .any).matching(identifier: "objectMemoryStudy.\($0)").firstMatch
      }
      XCTAssertTrue(study[0].waitForExistence(timeout: 6))
      let learned = Set(study.map(\.label))
      XCTAssertEqual(learned.count, 3)
      capture(app, "Object Memory study · \(appearance)")
      let object = app.descendants(matching: .any).matching(identifier: "objectMemoryRecognition").firstMatch
      let no = app.buttons["objectMemoryNo"]
      let yes = app.buttons["objectMemoryYes"]
      XCTAssertTrue(object.waitForExistence(timeout: 8))
      XCTAssertFalse(study[0].exists)
      XCTAssertFalse(countdown.exists)
      XCTAssertTrue(no.isHittable && yes.isHittable)
      XCTAssertLessThan(no.frame.midX, yes.frame.midX)
      capture(app, "Object Memory recognition · \(appearance)")
      let lives = app.descendants(matching: .any).matching(identifier: "objectMemoryLives").firstMatch
      for question in 1...4 {
        XCTAssertTrue(app.staticTexts["Object \(question) of 4"].waitForExistence(timeout: 7))
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: no)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 7), .completed)
        let seen = learned.contains(object.label)
        let expectedLives = question <= 2 ? 3 : 5 - question
        XCTAssertEqual(lives.label, "\(expectedLives) lives remaining")
        let answerYes = question == 1 ? seen : !seen
        (answerYes ? yes : no).tap()
      }
      XCTAssertTrue(app.buttons["objectMemoryPlayAgain"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Level 1 · 1 correct"].exists)
      XCTAssertTrue(app.staticTexts["3 incorrect · 25% accuracy · 0 lives left"].exists)
      XCTAssertTrue(app.buttons["objectMemoryPlayAgain"].isHittable)
      XCTAssertTrue(app.buttons["Choose Another Game"].isHittable)
      XCTAssertTrue(app.buttons["Back to Home"].isHittable)
      capture(app, "Object Memory result · \(appearance)")
      app.buttons["Back to Home"].tap()
    }
    app.buttons["openProfile"].tap()
    let social = app.buttons["appearance.social-rivalry"]
    XCTAssertTrue(social.waitForExistence(timeout: 5))
    social.tap()
    app.buttons["Done"].tap()
  }

  func testQuickMathFeedbackAndResumeInBothAppearances() {
    let app = launch()
    for (appearance, name) in [("social-rivalry", "Social Rivalry"), ("game-night", "Game Night")] {
      home(app)
      app.buttons["openProfile"].tap()
      let style = app.buttons["appearance.\(appearance)"]
      XCTAssertTrue(style.waitForExistence(timeout: 5))
      reveal(style, app)
      style.tap()
      app.buttons["Done"].tap()
      app.buttons["practiceSolo"].tap()
      let game = app.buttons["game.quick-math"]
      reveal(game, app)
      game.tap()
      let expression = app.staticTexts["quickMathExpression"]
      XCTAssertTrue(expression.waitForExistence(timeout: 12))
      let parts = expression.label.split(separator: " ")
      XCTAssertEqual(parts.count, 3)
      guard parts.count == 3, let lhs = Int(parts[0]), let rhs = Int(parts[2]) else { return }
      let value = parts[1] == "plus" ? lhs + rhs : lhs - rhs
      let options = (0..<4).map { app.buttons["quickMathAnswer.\($0)"] }
      XCTAssertTrue(options.allSatisfy(\.isHittable))
      guard let wrong = options.first(where: { Int($0.label) != value }) else {
        XCTFail("Four distinct options expected")
        return
      }
      wrong.tap()
      XCTAssertTrue(app.descendants(matching: .any)["quickMathCooldown"].waitForExistence(timeout: 4))
      XCTAssertEqual(app.staticTexts["quickMathScore"].label, "0 correct")
      let open = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: options[0])
      XCTAssertEqual(XCTWaiter.wait(for: [open], timeout: 5), .completed)
      let next = expression.label.split(separator: " ")
      guard next.count == 3, let a = Int(next[0]), let b = Int(next[2]),
        let correct = options.first(where: { Int($0.label) == (next[1] == "plus" ? a + b : a - b) })
      else { XCTFail("A correct option must be available"); return }
      capture(app, "\(name) Quick Math")
      correct.tap()
      let scored = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "1 correct"),
        object: app.staticTexts["quickMathScore"])
      XCTAssertEqual(XCTWaiter.wait(for: [scored], timeout: 5), .completed)
      app.terminate()
      app.launch()
      let resume = app.buttons["resumeSoloGame"]
      XCTAssertTrue(resume.waitForExistence(timeout: 10))
      reveal(resume, app)
      resume.tap()
      XCTAssertTrue(app.staticTexts["quickMathScore"].waitForExistence(timeout: 8))
      XCTAssertEqual(app.staticTexts["quickMathScore"].label, "1 correct")
      XCTAssertTrue(app.buttons["quickMathPlayAgain"].waitForExistence(timeout: 40))
      XCTAssertTrue(app.buttons["quickMathPlayAgain"].isHittable)
      XCTAssertTrue(app.buttons["Choose Another Game"].isHittable)
      XCTAssertTrue(app.buttons["Back to Home"].isHittable)
      capture(app, "\(name) Quick Math result")
      app.buttons["Back to Home"].tap()
    }
    app.buttons["openProfile"].tap()
    let social = app.buttons["appearance.social-rivalry"]
    XCTAssertTrue(social.waitForExistence(timeout: 5))
    social.tap()
    app.buttons["Done"].tap()
  }

  func testCountingReadableGridsAndExplainedFinalCount() async throws {
    let app=try await start("counting-boxes")
    _ = try await helper("fail-after/\(code)/9")
    for level in 1...9 {
      var round:[String:Any]?
      for _ in 0..<150 {
        let current=try await helper("view/\(code)")
        if current["number"] as? Int==level,current["puzzle"] != nil {round=current;break}
        try await Task.sleep(for:.milliseconds(100))
      }
      let current=try XCTUnwrap(round),puzzle=try XCTUnwrap(current["puzzle"] as? [String:Any]),cubes=try XCTUnwrap(puzzle["cubes"] as? [[String:Any]])
      XCTAssertEqual(puzzle["gridSize"] as? Int,level<=3 ? 4 : level<=6 ? 5 : 6)
      XCTAssertEqual(puzzle["columnSpacing"] as? Double,1.4)
      if [1,4,7].contains(level),let starts=current["startsAt"] as? Double {
        try await Task.sleep(for:.seconds(max(0,(starts-Date().timeIntervalSince1970*1000+100)/1000)))
        capture(app,"Readable outward cube grid level \(level)")
      }
      XCTAssertTrue(app.buttons["liveSubmit"].waitForExistence(timeout:12))
      app.segmentedControls.buttons["Type Answer"].tap()
      app.textFields["liveTypedAnswer"].tap();app.textFields["liveTypedAnswer"].typeText(String(cubes.count));app.buttons["liveSubmit"].tap()
      XCTAssertTrue(app.staticTexts["Level \(level) complete"].waitForExistence(timeout:8))
      XCTAssertFalse(app.buttons["liveNextReady"].exists)
    }
    XCTAssertTrue(app.buttons["liveRematch"].waitForExistence(timeout:20));XCTAssertTrue(app.staticTexts["You Won!"].exists)
    reveal(app.buttons["Review the count"],app);app.buttons["Review the count"].tap()
    reveal(app.buttons["cubeLayerDetails"],app);app.buttons["cubeLayerDetails"].tap()
    XCTAssertTrue(app.staticTexts["Ground layer"].waitForExistence(timeout:5));capture(app,"Exact ground and supported layers")
    reveal(app.buttons["liveRematch"],app);app.buttons["liveRematch"].tap();XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:10));XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
  }
  func testPairedRefinementHost() async throws {try await paired(host:true)}
  func testPairedRefinementGuest() async throws {try await paired(host:false)}
  private func paired(host:Bool) async throws {
    let app=launch()
    let themeName = host ? "Social Rivalry" : "Game Night"
    let themeID = host ? "social-rivalry" : "game-night"
    app.buttons["openProfile"].tap()
    let appearance = app.buttons["appearance.\(themeID)"]
    XCTAssertTrue(appearance.waitForExistence(timeout: 5))
    appearance.tap()
    XCTAssertTrue(appearance.isSelected)
    app.buttons["Done"].tap()
    if host {
      app.buttons["playLive"].tap();tapCreate(app);choose("number-memory",app)
      _ = try await helper("pair/\(code)")
    } else {
      app.buttons["homeJoinCode"].tap()
      for _ in 0..<150 {
        if let c=try await helper("pair")["code"] as? String {code=c;break}
        try await Task.sleep(for:.milliseconds(200))
      }
      XCTAssertEqual(code.count,6)
      app.textFields["liveCode"].tap();app.textFields["liveCode"].typeText(" "+code.lowercased()+" ")
      reveal(app.buttons["joinLiveRoom"],app);app.buttons["joinLiveRoom"].tap();XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:15))
      XCTAssertFalse(app.buttons["chooseRoomGame"].exists)
    }
    reveal(app.buttons["liveReady"],app);app.buttons["liveReady"].tap()
    if host {
      let button=app.buttons["liveStart"];XCTAssertTrue(button.waitForExistence(timeout:15))
      let ready=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:button)
      XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:60),.completed);reveal(button,app);button.tap()
    }
    let display=app.descendants(matching:.any).matching(identifier:"numberToRemember").firstMatch
    XCTAssertTrue(display.waitForExistence(timeout:20))
    let number=String(display.label.filter{$0.isASCII && $0.isNumber});XCTAssertEqual(number.count,1)
    _ = try await helper("pair-number/\(host ? "host" : "guest")/\(number)")
    var peerNumbers:[String:Any]=[:]
    for _ in 0..<80 {peerNumbers=try await helper("pair-numbers");if peerNumbers.count==2{break};try await Task.sleep(for:.milliseconds(100))}
    XCTAssertEqual(peerNumbers["host"] as? String,peerNumbers["guest"] as? String)
    XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout:10))
    capture(app, "\(themeName) Number Memory recall")
    app.textFields["numberAnswer"].tap();app.textFields["numberAnswer"].typeText(number);reveal(app.buttons["numberSubmit"],app);app.buttons["numberSubmit"].tap()
    XCTAssertTrue(app.staticTexts["Level 1 results"].waitForExistence(timeout:4));capture(app,"Paired synchronized success")
    XCTAssertTrue(app.textFields["numberAnswer"].waitForExistence(timeout:12))
    app.textFields["numberAnswer"].tap();app.textFields["numberAnswer"].typeText("0");reveal(app.buttons["numberSubmit"],app);app.buttons["numberSubmit"].tap()
    XCTAssertTrue(app.staticTexts["Level 2 results"].waitForExistence(timeout:5));capture(app,"Paired six second positional reveal")
    XCTAssertTrue(app.staticTexts["A shared victory!"].waitForExistence(timeout: 15))
    capture(app, "\(themeName) shared results")
    if host {
      XCTAssertTrue(app.buttons["numberPlayAgain"].isHittable)
      app.buttons["numberPlayAgain"].tap()
      XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:15))
      _ = try await helper("pair-lobby/ready")
    } else {
      XCTAssertTrue(app.buttons["leaveLiveRoom"].isHittable)
      for _ in 0..<100 {if try await helper("pair-lobby")["ready"] as? Bool == true {break};try await Task.sleep(for:.milliseconds(100))}
      XCTAssertTrue(app.staticTexts["A shared victory!"].exists)
      XCTAssertEqual(app.buttons["numberPlayAgain"].label,"Return to Room")
      reveal(app.buttons["numberPlayAgain"],app);app.buttons["numberPlayAgain"].tap()
    }
    XCTAssertTrue(app.staticTexts["liveRoomCode"].waitForExistence(timeout:25));XCTAssertEqual(app.staticTexts["liveRoomCode"].label,code)
    if !host {
      home(app)
      app.buttons["openProfile"].tap()
      let social = app.buttons["appearance.social-rivalry"]
      XCTAssertTrue(social.waitForExistence(timeout: 5))
      social.tap()
      app.buttons["Done"].tap()
    }
  }

}
