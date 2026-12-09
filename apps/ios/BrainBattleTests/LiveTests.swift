import XCTest
import SwiftUI

@testable import BrainBattle

final class LiveTests: XCTestCase {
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
