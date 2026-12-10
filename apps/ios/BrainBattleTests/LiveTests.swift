import XCTest
import SwiftUI

@testable import BrainBattle

final class LiveTests: XCTestCase {
  @MainActor func testRapidRetriesIgnoreDelayedAndCancelledCredentials() async throws {
    let fixture = ConnectionFixture()
    let model = try fixture.model()
    var firstFinished = false
    var secondFinished = false
    let first = Task { await model.run(); firstFinished = true }
    defer { first.cancel(); fixture.finish() }
    try await fixture.waitUntil { fixture.credentials.count == 1 }
    let second = Task { await model.run(); secondFinished = true }
    defer { second.cancel() }
    try await fixture.waitUntil { fixture.credentials.count == 2 }
    second.cancel()
    let third = Task { await model.run() }
    defer { third.cancel() }
    try await fixture.waitUntil { fixture.credentials.count == 3 }
    fixture.releaseCredential(2, as: "current")
    try await fixture.waitUntil { fixture.connections.count == 1 }
    fixture.releaseCredential(0, as: "superseded")
    fixture.releaseCredential(1, as: "cancelled")
    try await fixture.waitUntil { firstFinished && secondFinished }
    XCTAssertEqual(fixture.opened, ["current"])
    XCTAssertNil(model.error)
    XCTAssertEqual(model.connection, "Connecting…")
    third.cancel()
    fixture.failConnection(0)
    await third.value
    XCTAssertEqual(model.connection, "Offline")
  }

  @MainActor func testBackgroundDuringReconnectPreservesRoomAndReplacementStatus() async throws {
    let fixture = ConnectionFixture()
    let model = try fixture.model()
    let saved = try JSONDecoder().decode(LiveSnapshot.self, from: Data(
      #"{"id":"room","code":"ABC234","revision":2,"format":"mixed-battle","rulesVersion":3,"status":"lobby","hostId":"fixture","mode":"party","capacity":8,"roundCount":5,"expiresAt":9000,"serverNow":1000,"players":[],"lineup":[],"standings":[]}"#.utf8))
    model.reconcile(saved)
    let backgrounded = Task { await model.run() }
    defer { backgrounded.cancel(); fixture.finish() }
    try await fixture.waitUntil { fixture.credentials.count == 1 }
    fixture.releaseCredential(0, as: "before-background")
    try await fixture.waitUntil { fixture.connections.count == 1 }
    backgrounded.cancel()
    model.stop()
    XCTAssertEqual(model.connection, "Offline")
    let foregrounded = Task { await model.run() }
    defer { foregrounded.cancel() }
    try await fixture.waitUntil { fixture.credentials.count == 2 }
    fixture.releaseCredential(1, as: "after-foreground")
    try await fixture.waitUntil { fixture.connections.count == 2 }
    fixture.failConnection(0)
    await backgrounded.value
    XCTAssertEqual(model.connection, "Reconnecting…")
    XCTAssertEqual(model.room?.revision, saved.revision)
    XCTAssertNil(model.accessIssue)
    XCTAssertNil(model.error)
    foregrounded.cancel()
    fixture.failConnection(1)
    await foregrounded.value
  }

  @MainActor func testLiveSocketRejectsSupersededConnectionBeforeOpening() async throws {
    let socket = LiveSocket()
    let url = try XCTUnwrap(URL(string: "http://127.0.0.1:4024"))
    do {
      try await socket.run(baseURL: url, credential: "fixture") { false }
      XCTFail("A superseded attempt must not open a socket")
    } catch is CancellationError {
      // The ownership check exits before URLSession can create a task.
    }
  }

  @MainActor func testObjectMemoryArtworkIsThemeIndependent() throws {
    let stimulus = MemoryObject(category: .robot, color: 0, detail: 3)
    func pixels(_ theme: BattleTheme) throws -> Data {
      let view = ObjectMemoryArtwork(object: stimulus)
        .frame(width: 64, height: 64).environment(\.battleTheme, theme)
      let renderer = ImageRenderer(content: view)
      return try XCTUnwrap(renderer.uiImage?.pngData())
    }
    XCTAssertEqual(try pixels(.socialRivalry), try pixels(.gameNight))
    XCTAssertEqual(stimulus.spokenFeatures, "teal robot, star ribbon tag")
  }

  @MainActor func testObjectMemoryUpdatesCannotReplayStudyOrOverwriteAnotherLevel() throws {
    let decoder = JSONDecoder()
    let url = try XCTUnwrap(URL(string: "http://127.0.0.1:4024"))
    let model = LiveRoomModel(code: "ABC234", playerID: "a", apiURL: url)
    let object = #"{"category":"robot","color":0,"detail":3}"#
    func game(level: Int = 1, stage: Int = 1000, phase: String, privateView: String) -> String {
      """
      {"level":\(level),"stageStartedAt":\(stage),"memorizeAt":4000,"recognizeAt":9000,
      "phase":"\(phase)","questionCount":4,"players":[],"you":\(privateView)}
      """
    }
    let study = game(phase: "study", privateView: "{\"collection\":[\(object)]}")
    let original = """
      {"id":"room","code":"ABC234","revision":1,"matchNumber":3,"rulesVersion":1,
      "format":"object-memory","status":"running","hostId":"a","mode":"solo","capacity":1,"roundCount":1,
      "expiresAt":90000,"serverNow":4000,"players":[],"lineup":[],"standings":[],"objectMemory":\(study)}
      """
    model.reconcile(try decoder.decode(LiveSnapshot.self, from: Data(original.utf8)))
    XCTAssertEqual(model.room?.objectMemory?.you?.collection?.first?.category, .robot)
    func update(revision: Int, match: Int = 3, game: String) throws -> ObjectMemoryUpdate {
      let json = """
        {"code":"ABC234","matchNumber":\(match),"revision":\(revision),"serverNow":9000,"objectMemory":\(game)}
        """
      return try decoder.decode(ObjectMemoryUpdate.self, from: Data(json.utf8))
    }
    let question = "{\"turn\":{\"index\":1,\"deadline\":15000,\"object\":\(object)}}"
    model.reconcileObjectMemory(try update(revision: 3, game: game(phase: "recognition", privateView: question)))
    model.reconcileObjectMemory(try update(revision: 2, game: study))
    model.reconcileObjectMemory(try update(revision: 4, match: 4, game: study))
    model.reconcileObjectMemory(try update(revision: 5, game: game(level: 2, phase: "study", privateView: "null")))
    model.reconcileObjectMemory(try update(revision: 6, game: game(stage: 2000, phase: "study", privateView: "null")))
    XCTAssertNil(model.room?.objectMemory?.you?.collection)
    XCTAssertEqual(model.room?.objectMemory?.you?.turn?.deadline, 15000)
    XCTAssertEqual(model.room?.revision, 3)
  }

  @MainActor func testQuickMathAppliesOnlyCurrentMatchUpdatesInRevisionOrder() throws {
    let decoder = JSONDecoder()
    let details = #"{"startsAt":3000,"endsAt":33000,"players":[{"playerId":"a","correct":0,"incorrect":0,"rank":1}]}"#
    let original = """
      {"id":"room","code":"ABC234","revision":1,"matchNumber":3,"rulesVersion":1,
      "format":"quick-math","status":"running","hostId":"a","mode":"solo","capacity":1,"roundCount":1,
      "expiresAt":90000,"serverNow":3000,"players":[],"lineup":[],"standings":[],"quickMath":\(details)}
      """
    let started = try decoder.decode(LiveSnapshot.self, from: Data(original.utf8))
    let url = try XCTUnwrap(URL(string: "http://127.0.0.1:4024"))
    let model = LiveRoomModel(code: "ABC234", playerID: "a", apiURL: url)
    model.reconcile(started)
    func update(revision: Int, score: Int, match: Int = 3) throws -> QuickMathUpdate {
      let game = details.replacingOccurrences(of: #""correct":0"#, with: #""correct":\#(score)"#)
      let json = """
        {"code":"ABC234","matchNumber":\(match),"revision":\(revision),"serverNow":3100,"quickMath":\(game)}
        """
      return try decoder.decode(QuickMathUpdate.self, from: Data(json.utf8))
    }
    model.reconcileQuickMath(try update(revision: 4, score: 3))
    model.reconcileQuickMath(try update(revision: 2, score: 1))
    model.reconcileQuickMath(try update(revision: 5, score: 0, match: 4))
    XCTAssertEqual(model.room?.quickMath?.players.first?.correct, 3)
    XCTAssertEqual(model.room?.revision, 4)
  }

  func testMixedBattleRoutingAndReadyGate() throws {
    let json =
      #"{"id":"room","code":"ABC234","revision":1,"format":"mixed-battle","rulesVersion":3,"status":"lobby","hostId":"a","mode":"duel","capacity":2,"roundCount":5,"expiresAt":9000,"serverNow":1000,"players":[{"id":"a","name":"A","ready":true,"connected":true,"forfeited":false},{"id":"b","name":"B","ready":true,"connected":true,"forfeited":false}],"lineup":[],"standings":[],"mixed":{"index":3,"total":5,"game":"number-memory","phase":"prepare","nextAt":3500,"games":[]}}"#
    let room = try JSONDecoder().decode(LiveSnapshot.self, from: Data(json.utf8))
    XCTAssertTrue(room.canStart)
    let unified = try JSONDecoder().decode(LiveSnapshot.self, from: Data(json
      .replacingOccurrences(of: "\"mode\":\"duel\",\"capacity\":2", with: "\"mode\":\"party\",\"capacity\":8,\"experienceVersion\":3,\"matchNumber\":2").utf8))
    XCTAssertTrue(unified.isUnified)
    XCTAssertTrue(unified.isHeadToHead)
    XCTAssertTrue(unified.canStart)
    XCTAssertEqual(unified.matchNumber,2)
    XCTAssertTrue(room.isNumberMemory)
    XCTAssertFalse(room.isVisualMemory)
    XCTAssertEqual(room.mixed?.index, 3)
    XCTAssertEqual(room.startHint, "Everyone’s ready. Let’s play!")
    let offline = try JSONDecoder().decode(
      LiveSnapshot.self,
      from: Data(
        json.replacingOccurrences(of: "\"connected\":true", with: "\"connected\":false").utf8))
    XCTAssertFalse(offline.canStart)
    XCTAssertEqual(offline.startHint, "Waiting for everyone to reconnect.")
  }
  func testFinalizedLiveRevealDecodesServerAnswerAndSubmittedValue() throws {
    let data = Data(
      #"{"number":5,"startsAt":1000,"displayUntil":3000,"deadline":null,"rules":{"difficulty":"hard","displayMs":2000,"answerMs":5000,"feedbackMs":1000,"answerTimeLimit":false,"gridSize":5},"submitted":["a"],"results":[{"playerId":"a","score":1000,"correct":true,"timedOut":false,"forfeited":false,"submittedAnswer":1}],"reveal":{"puzzle":{"cubes":[{"x":0,"y":0,"z":0}],"gridSize":5},"correctAnswer":1}}"#
        .utf8)
    let round = try JSONDecoder().decode(LiveRound.self, from: data)
    XCTAssertEqual(round.phase(at: 4000), "result")
    XCTAssertEqual(round.results?.first?.submittedAnswer, 1)
    let reveal = try XCTUnwrap(round.reveal)
    let plan = try XCTUnwrap(
      CubeRevealPlan(
        AnswerReveal(
          puzzle: reveal.puzzle,
          correctAnswer: reveal.correctAnswer,
          submittedAnswer: round.results?.first?.submittedAnswer)))
    XCTAssertEqual(plan.answer, 1)
  }
  func testRoomCodeAndNativeLinks() {
    XCTAssertEqual(LiveRoomCode.parse(" abc234 \n"), "ABC234")
    XCTAssertEqual(LiveRoomCode.parse(LiveRoomCode.shareText("ABC234")), "ABC234")
    XCTAssertFalse(LiveRoomCode.shareText("ABC234").contains("http"))
    XCTAssertNil(LiveRoomCode.parse("Brain Battle live room\nRoom code: ABC234\nRoom code: ABC234"))
    XCTAssertEqual(LiveRoomCode.parse("brainbattle://room/ABC234"), "ABC234")
    for invalid in [
      "AAAAA", "ABC230", "https://evil.example/ABC234", "brainbattle://room/ABC234?token=secret",
      "brainbattle://room/ABC234/other",
    ] {
      XCTAssertNil(LiveRoomCode.parse(invalid))
    }
  }
  func testSocketIOFramesAndHeartbeat() throws {
    guard case .open = try SocketIOWire.decode("0{\"sid\":\"abc\",\"pingInterval\":25000}") else {
      return XCTFail("Engine.IO open")
    }
    guard case .connected = try SocketIOWire.decode("40{\"sid\":\"socket\"}") else {
      return XCTFail("Socket.IO connect")
    }
    guard case .ping(let value) = try SocketIOWire.decode("2probe") else {
      return XCTFail("Heartbeat")
    }
    XCTAssertEqual(value, "probe")
    guard
      case .ack(let id, let data) = try SocketIOWire.decode("4312[{\"ok\":true,\"serverNow\":123}]")
    else { return XCTFail("ACK") }
    XCTAssertEqual(id, 12)
    XCTAssertEqual(try JSONDecoder().decode(LiveAck.self, from: data).serverNow, 123)
    XCTAssertThrowsError(try SocketIOWire.decode("44{\"message\":\"Authentication required\"}"))
    let frame = try SocketIOWire.event(
      "room:watch", payload: Data(#"{"code":"ABC234"}"#.utf8), id: 7)
    XCTAssertTrue(frame.hasPrefix("427["))
    let decoded = try JSONSerialization.jsonObject(with: Data(frame.dropFirst(3).utf8)) as? [Any]
    XCTAssertEqual(decoded?.first as? String, "room:watch")
  }
  func testSharedRoundUsesAbsoluteServerDeadlines() throws {
    let data = Data(
      #"{"number":1,"startsAt":1000,"displayUntil":4000,"deadline":10000,"rules":{"difficulty":"easy","displayMs":3000,"answerMs":6000,"feedbackMs":1000,"gridSize":5},"submitted":[]}"#
        .utf8)
    let round = try JSONDecoder().decode(LiveRound.self, from: data)
    XCTAssertEqual(round.phase(at: 999), "prepare")
    XCTAssertEqual(round.phase(at: 1000), "display")
    XCTAssertEqual(round.phase(at: 4000), "answer")
    XCTAssertEqual(round.phase(at: 10000), "waiting")
    let clock = ServerClock(serverMilliseconds: 4000, uptime: 10)
    XCTAssertEqual(round.phase(at: clock.milliseconds(uptime: 16)), "waiting")
  }
}

@MainActor private final class ConnectionFixture {
  private(set) var credentials: [CheckedContinuation<String, Error>?] = []
  private(set) var connections: [CheckedContinuation<Void, Error>?] = []
  private(set) var opened: [String] = []

  func model() throws -> LiveRoomModel {
    LiveRoomModel(
      code: "ABC234", playerID: "fixture",
      apiURL: try XCTUnwrap(URL(string: "http://127.0.0.1:4024")),
      loadCredential: { try await withCheckedThrowingContinuation { self.credentials.append($0) } },
      runSocket: { _, credential in
        self.opened.append(credential)
        try await withCheckedThrowingContinuation { self.connections.append($0) }
      })
  }

  func waitUntil(_ condition: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(3)
    while !condition(), ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(1))
    }
    _ = try XCTUnwrap(condition() ? true : nil, "Connection fixture did not reach its next checkpoint")
  }

  func releaseCredential(_ index: Int, as value: String) {
    credentials[index]?.resume(returning: value)
    credentials[index] = nil
  }

  func failConnection(_ index: Int) {
    connections[index]?.resume(throwing: APIError(status: 401, message: "Stale authentication response"))
    connections[index] = nil
  }

  func finish() {
    for credential in credentials { credential?.resume(throwing: CancellationError()) }
    for connection in connections { connection?.resume(throwing: CancellationError()) }
    credentials.removeAll()
    connections.removeAll()
  }
}

@MainActor final class RefinementTests: XCTestCase {
  func testShortShareAndOldInviteCompatibility() {
    XCTAssertEqual(LiveRoomCode.shareText("ABC234"),"Join my Brain Battle room! 🎮\nCode: ABC234")
    XCTAssertEqual(LiveRoomCode.parse("  abc234 \n"),"ABC234")
    XCTAssertEqual(LiveRoomCode.parse("Brain Battle live room\nRoom code: ABC234\nOld instructions"),"ABC234")
    XCTAssertEqual(LiveRoomCode.parse(LiveRoomCode.shareText("ABC234")),"ABC234")
    XCTAssertFalse(LiveRoomCode.shareText("ABC234").contains("Ready"))
    XCTAssertNil(LiveRoomCode.parse("Join my Brain Battle room! 🎮\nCode: ABC234\nCode: BCD345"))
  }
  func testLayerBreakdownPreservesTheExactPublicStructureAndSpacing() throws {
    let puzzle=CubePuzzle(cubes:[Cube(x:0,y:1,z:0),Cube(x:2,y:0,z:1),Cube(x:0,y:0,z:0)],gridSize:5,columnSpacing:1.4)
    let plan=try XCTUnwrap(CubeRevealPlan(AnswerReveal(puzzle:puzzle,correctAnswer:3,submittedAnswer:2)))
    XCTAssertEqual(plan.puzzle.columnSpacing,1.4)
    XCTAssertEqual(Set(plan.puzzle.cubes),Set(puzzle.cubes))
    XCTAssertEqual(plan.layers,[0,1])
    XCTAssertEqual(plan.layers.map{plan.layerPuzzle($0).cubes.count},[2,1])
    XCTAssertTrue(plan.layerPuzzle(1).cubes.allSatisfy{$0.y == 0})
  }
  func testHomeRoomRecoveryOnlyOffersActiveMembership() throws {
    let app=AppModel(configuration:AppConfiguration(apiURL:URL(string:"https://refinement.example")!,webURL:URL(string:"https://refinement.example")!))
    app.profile=PlayerProfile(id:UUID().uuidString,name:"Recovery")
    defer{UserDefaults.standard.removeObject(forKey:app.savedFriendsRoomKey)}
    let object:[String:Any] = ["id":"room","code":"ABC234","revision":1,"rulesVersion":7,"experienceVersion":4,"status":"lobby","hostId":app.profile!.id,"mode":"party","capacity":8,"roundCount":5,"expiresAt":9000,"serverNow":1000,"players":[["id":app.profile!.id,"name":"Recovery","ready":false,"connected":true,"forfeited":false]],"lineup":[],"standings":[]]
    func snapshot(_ state:String) throws -> LiveSnapshot {
      var o=object;o["status"]=state
      return try JSONDecoder().decode(LiveSnapshot.self,from:JSONSerialization.data(withJSONObject:o))
    }
    app.rememberRoom(try snapshot("lobby"));XCTAssertEqual(app.resumableRoom?.code,"ABC234")
    app.rememberRoom(try snapshot("running"));XCTAssertNotNil(app.resumableRoom)
    app.rememberRoom(try snapshot("completed"));XCTAssertNil(app.resumableRoom)
    app.rememberRoom(try snapshot("closed"));XCTAssertNil(app.resumableRoom)
  }
  func testRemovedGuestReturnsHomeAndClearsOnlyTheMatchingRoomShortcut() {
    let origin = URL(string: "https://room-removal.example.invalid")!
    let app = AppModel(configuration: AppConfiguration(apiURL: origin, webURL: origin))
    let guest = PlayerProfile(id: UUID().uuidString, name: "Fixture guest")
    app.profile = guest
    let activeKey = "activeLive.\(origin.absoluteString).\(guest.id)"
    defer {
      UserDefaults.standard.removeObject(forKey: app.savedFriendsRoomKey)
      UserDefaults.standard.removeObject(forKey: activeKey)
    }

    app.selectedTab = .friends
    app.path = [.liveRoom("ABC234")]
    UserDefaults.standard.set("ABC234", forKey: app.savedFriendsRoomKey)
    app.handleRoomRemoval("ABC234")
    XCTAssertTrue(app.path.isEmpty)
    XCTAssertEqual(app.selectedTab, .home)
    XCTAssertEqual(app.safetyNotice, "The host removed you from the room.")
    XCTAssertNil(UserDefaults.standard.string(forKey: app.savedFriendsRoomKey))
    XCTAssertNil(UserDefaults.standard.string(forKey: activeKey))
    XCTAssertEqual(app.profile, guest)

    app.path = [.liveRoom("BCD345")]
    UserDefaults.standard.set("BCD345", forKey: app.savedFriendsRoomKey)
    app.handleRoomRemoval("ABC234")
    XCTAssertEqual(app.path, [.liveRoom("BCD345")])
    XCTAssertEqual(UserDefaults.standard.string(forKey: app.savedFriendsRoomKey), "BCD345")
    XCTAssertEqual(UserDefaults.standard.string(forKey: activeKey), "BCD345")
  }

  func testReduceMotionRendersTheCorrectFaceWithoutAFlip() throws {
    let content=MemoryFlipTile(correct:true,wrong:false,highlighted:false,pending:false,cornerRadius:12,enabled:false,reduceMotionOverride:true){}
      .frame(width:100,height:100)
    let renderer=ImageRenderer(content:content);renderer.scale=2
    let image=try XCTUnwrap(renderer.uiImage)
    XCTAssertEqual(image.size.width,100)
    let attachment=XCTAttachment(image:image);attachment.name="Reduced Motion mint tile without a symbol";attachment.lifetime = .keepAlways;add(attachment)
  }
  func testGuestKeepsFinalResultsUntilExplicitReturnAcrossRematches() async throws {
    let url=URL(string:"https://retained-results.example")!,guest=UUID().uuidString
    let model=LiveRoomModel(code:"ABC234",playerID:guest,apiURL:url)
    let app=AppModel(configuration:AppConfiguration(apiURL:url,webURL:url))
    func state(_ match:Int,_ revision:Int,_ status:String) throws -> LiveSnapshot {
      let data:[String:Any]=["id":"room","code":"ABC234","revision":revision,"rulesVersion":7,"experienceVersion":4,"matchNumber":match,"status":status,"hostId":"host","mode":"party","capacity":8,"roundCount":5,"expiresAt":9000,"serverNow":1000,"players":[["id":guest,"name":"Guest","ready":false,"connected":true,"forfeited":false]],"lineup":[],"standings":[]]
      return try JSONDecoder().decode(LiveSnapshot.self,from:JSONSerialization.data(withJSONObject:data))
    }
    model.reconcile(try state(1,10,"completed"));model.reconcile(try state(2,11,"lobby"))
    XCTAssertEqual(model.room?.matchNumber,2)
    XCTAssertEqual(model.displayRoom?.status,"completed");XCTAssertEqual(model.displayRoom?.matchNumber,1)
    XCTAssertEqual(model.replayTitle,"Return to Room")
    await model.replay(app:app)
    XCTAssertNil(model.retainedResult);XCTAssertEqual(model.displayRoom?.status,"lobby")
    model.reconcile(try state(1,10,"completed"))
    XCTAssertEqual(model.displayRoom?.matchNumber,2)
    XCTAssertEqual(model.displayRoom?.status,"lobby")
    model.reconcile(try state(2,12,"completed"));model.reconcile(try state(3,13,"lobby"))
    XCTAssertEqual(model.displayRoom?.matchNumber,2)
    await model.replay(app:app);XCTAssertEqual(model.displayRoom?.matchNumber,3)
  }

}

final class ClockTickTests: XCTestCase {
  private func round(_ extra: String) throws -> LiveRound {
    let json =
      #"{"number":1,"startsAt":1000,"displayUntil":4000,"rules":{"difficulty":"easy","displayMs":3000,"answerMs":6000,"feedbackMs":1000,"gridSize":5},"submitted":["a"]"#
      + extra + "}"
    return try JSONDecoder().decode(LiveRound.self, from: Data(json.utf8))
  }
  func testLiveRoundTicksOnlyWhileTimeCanChangeThePhase() throws {
    let timed = try round(#","deadline":10000"#)
    XCTAssertTrue(timed.isClockDriven(at: 999))
    XCTAssertTrue(timed.isClockDriven(at: 1000))
    XCTAssertTrue(timed.isClockDriven(at: 4000))
    XCTAssertFalse(timed.isClockDriven(at: 10000))
    let untimed = try round("")
    XCTAssertEqual(untimed.phase(at: 50000), "answer")
    XCTAssertFalse(untimed.isClockDriven(at: 50000))
    XCTAssertTrue(untimed.isClockDriven(at: 2000))
    let finished = try round(#","deadline":10000,"results":[]"#)
    XCTAssertFalse(finished.isClockDriven(at: 500))
  }
  func testCorrectionBucketIgnoresPollJitterButNotRealCorrections() {
    let first = ServerClock(serverMilliseconds: 100_100, uptime: 50)
    let nextPoll = ServerClock(serverMilliseconds: 102_150, uptime: 52)
    let corrected = ServerClock(serverMilliseconds: 102_500, uptime: 52)
    XCTAssertNotEqual(first.serverMilliseconds, nextPoll.serverMilliseconds)
    XCTAssertEqual(first.correctionBucket, nextPoll.correctionBucket)
    XCTAssertNotEqual(first.correctionBucket, corrected.correctionBucket)
  }
}
