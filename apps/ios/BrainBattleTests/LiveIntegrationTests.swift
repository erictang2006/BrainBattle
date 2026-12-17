import XCTest

@testable import BrainBattle

/// Creates fresh guests and rooms only. Debug uses the isolated multiplayer fixture; Release verifies the configured beta API.
@MainActor final class LiveIntegrationTests: XCTestCase {
  func testTwoNativeSocketIOGuestsReconnectAndFinalizeSameRound() async throws {
    #if DEBUG
      let url = URL(string: "http://127.0.0.1:4024")!
    #else
      let url = AppConfiguration.current.apiURL
      XCTAssertEqual(url.scheme, "https")
      XCTAssertFalse(url.host?.hasSuffix(".invalid") ?? true)
    #endif
    let storeA = MemoryCredentials()
    let storeB = MemoryCredentials()
    let a = APIClient(baseURL: url, credentials: storeA)
    let b = APIClient(baseURL: url, credentials: storeB)
    let profileA: PlayerProfile
    do { profileA = try await a.session() } catch {
      #if DEBUG
        throw XCTSkip(
          "Run scripts/multiplayer-fixture.ts for live Socket.IO integration: \(error.localizedDescription)")
      #else
        throw error
      #endif
    }
    let restored = try await a.session()
    XCTAssertEqual(restored.id, profileA.id)
    let profileB = try await b.session()
    XCTAssertNotEqual(profileA.id, profileB.id)
    let room = try await a.createLiveRoom(roundCount: 1, experienceVersion:nil)
    _ = try await b.joinLiveRoom(code: room.code)
    let socketA = LiveSocket()
    let socketB = LiveSocket()
    var stateA: LiveSnapshot?
    var stateB: LiveSnapshot?
    var readyA = false
    var readyB = false
    var handshakeError: Error?
    socketA.stateReceived = { stateA = $0 }
    socketB.stateReceived = { stateB = $0 }
    socketA.connected = {
      Task {
        do {
          let clock = try await socketA.ask("clock:sync", [String: String]())
          XCTAssertNotNil(clock.serverNow)
          let watched = try await socketA.ask("room:watch", ["code": room.code])
          stateA = watched.state
          if watched.state?.status == "lobby" {
            _ = try await socketA.ask(
              "room:command", Command(code: room.code, command: .init(action: "ready", ready: true))
            )
          }
          readyA = true
        } catch { handshakeError = error }
      }
    }
    socketB.connected = {
      Task {
        do {
          _ = try await socketB.ask("room:watch", ["code": room.code])
          _ = try await socketB.ask(
            "room:command", Command(code: room.code, command: .init(action: "ready", ready: true)))
          readyB = true
        } catch { handshakeError = error }
      }
    }
    let tokenA = try XCTUnwrap(storeA.read())
    let tokenB = try XCTUnwrap(storeB.read())
    var runA = Task { try await socketA.run(baseURL: url, credential: tokenA) }
    let runB = Task { try await socketB.run(baseURL: url, credential: tokenB) }
    defer {
      runA.cancel()
      runB.cancel()
      socketA.close()
      socketB.close()
    }
    try await wait { (readyA && readyB) || handshakeError != nil }
    if let handshakeError { throw handshakeError }
    let start = try await socketA.ask(
      "room:command", Command(code: room.code, command: .init(action: "start")))
    let round = try XCTUnwrap(start.state?.round)
    try await wait { stateB?.status == "running" }
    XCTAssertEqual(stateB?.round?.puzzle, round.puzzle)
    let answer = try XCTUnwrap(round.puzzle?.cubes.count)
    runA.cancel()
    socketA.close()
    readyA = false
    runA = Task { try await socketA.run(baseURL: url, credential: tokenA) }
    try await wait { readyA || handshakeError != nil }
    // Reconnect watches the existing schedule without starting or resetting the round.
    XCTAssertEqual(stateA?.round?.deadline, round.deadline)
    let delay = max(0, (round.displayUntil - Date().timeIntervalSince1970 * 1000 + 150) / 1000)
    try await Task.sleep(for: .seconds(delay))
    let commandA = Command(
      code: room.code,
      command: .init(action: "submit", round: 1, answer: answer, submissionId: UUID().uuidString))
    let first = try await socketA.ask("room:command", commandA)
    XCTAssertNil(first.state?.round?.results)
    _ = try await socketA.ask("room:command", commandA)
    _ = try await socketB.ask(
      "room:command",
      Command(
        code: room.code,
        command: .init(action: "submit", round: 1, answer: answer, submissionId: UUID().uuidString))
    )
    try await wait { stateA?.status == "completed" && stateB?.status == "completed" }
    XCTAssertEqual(stateA?.round?.deadline, round.deadline)
    XCTAssertEqual(stateA?.round?.results?.map(\.score), stateB?.round?.results?.map(\.score))
    XCTAssertTrue(stateA?.round?.results?.allSatisfy { $0.correct && $0.score > 0 } ?? false)
  }
  func testVersionedCountingAndNumberDuels() async throws {
    let url=URL(string:"http://127.0.0.1:4024")!
    let a=APIClient(baseURL:url,credentials:MemoryCredentials()),b=APIClient(baseURL:url,credentials:MemoryCredentials())
    let pa=try await a.session(),pb=try await b.session()
    for format in ["counting-boxes","number-memory"] {
      let room=try await a.createLiveRoom(format:format);_ = try await b.joinLiveRoom(code:room.code)
      let sa=LiveSocket(),sb=LiveSocket();var readyA=false,readyB=false;var stateA:LiveSnapshot?,stateB:LiveSnapshot?
      sa.stateReceived={stateA=$0};sb.stateReceived={stateB=$0}
      sa.connected={Task{_ = try? await sa.ask("room:watch",["code":room.code]);readyA=true}}
      sb.connected={Task{_ = try? await sb.ask("room:watch",["code":room.code]);readyB=true}}
      let ca=try await a.liveCredential(),cb=try await b.liveCredential()
      let ra=Task{try await sa.run(baseURL:url,credential:ca)},rb=Task{try await sb.run(baseURL:url,credential:cb)}
      defer {ra.cancel();rb.cancel();sa.close();sb.close()}
      try await wait{readyA&&readyB}
      for socket in [sa,sb] {_ = try await socket.ask("room:command",Command(code:room.code,command:.init(action:"ready",ready:true)))}
      let ack=try await sa.ask("room:command",Command(code:room.code,command:.init(action:"start")))
      if format == "counting-boxes" {
        let round=try XCTUnwrap(ack.state?.round);XCTAssertNotNil(ack.state?.survival)
        try await wait { stateA?.round?.puzzle != nil }
        let answer = try XCTUnwrap(stateA?.round?.puzzle?.cubes.count)
        try await Task.sleep(for:.seconds(max(0,(round.displayUntil-Date().timeIntervalSince1970*1000+100)/1000)))
        _ = try await sa.ask("room:command",Command(code:room.code,command:.init(action:"submit",round:1,answer:answer,submissionId:UUID().uuidString)))
        XCTAssertNil(stateA?.round?.reveal)
        _ = try await sb.ask("room:command",Command(code:room.code,command:.init(action:"submit",round:1,answer:0,submissionId:UUID().uuidString)))
      } else {
        try await wait { stateA?.numberMemory?.players.first { $0.playerId == pa.id }?.phase == "recall" }
        for socket in [sa,sb] { _ = try await socket.ask("room:command",NumberEnvelope(code:room.code,command:NumberMemoryCommand(matchNumber:1,level:1,answer:"0",submissionId:UUID().uuidString))) }
        try await wait{stateA?.numberMemory?.reveal != nil}
        XCTAssertEqual(stateA?.numberMemory?.reveal?.players.count,2)
      }
      try await wait{stateA?.status == "completed" && stateB?.status == "completed"}
      XCTAssertEqual(stateA?.standings.map(\.totalScore),stateB?.standings.map(\.totalScore))
      if format == "counting-boxes" {XCTAssertEqual(stateA?.standings.first{$0.playerId==pa.id}?.rank,1);XCTAssertEqual(stateA?.standings.first{$0.playerId==pb.id}?.totalScore,0)}
      let rematch = try await sa.ask("room:command",Command(code:room.code,command:.init(action:"rematch")))
      XCTAssertEqual(rematch.state?.code,room.code)
      XCTAssertEqual(rematch.state?.matchNumber,2)
      XCTAssertEqual(rematch.state?.players.count,2)
      XCTAssertEqual(rematch.state?.status,"lobby")
      let third = APIClient(baseURL:url,credentials:MemoryCredentials())
      _ = try await third.session()
      let joined = try await third.joinLiveRoom(code:room.code)
      XCTAssertEqual(joined.players.count,3)
      XCTAssertEqual(joined.capacity,8)

    }
  }
  func testMemoryDuelPreservesFinalFeedbackDuringTheSharedCountdown() async throws {
    let url=URL(string:"http://127.0.0.1:4024")!
    let clients=[APIClient(baseURL:url,credentials:MemoryCredentials()),APIClient(baseURL:url,credentials:MemoryCredentials())]
    let a=try await clients[0].session(),b=try await clients[1].session(),ids=[a.id,b.id]
    let room=try await clients[0].createLiveRoom(format:"visual-memory")
    _ = try await clients[1].joinLiveRoom(code:room.code)
    let sockets=[LiveSocket(),LiveSocket()];var states=[LiveSnapshot?](repeating:nil,count:2),connected=[false,false]
    var runs=[Task<Void,Error>]()
    defer {runs.forEach{$0.cancel()};sockets.forEach{$0.close()}}
    for i in 0..<2 {
      sockets[i].stateReceived={states[i]=$0}
      sockets[i].connected={Task {states[i]=try? await sockets[i].ask("room:watch",["code":room.code]).state;connected[i]=true}}
      let credential=try await clients[i].liveCredential()
      runs.append(Task {try await sockets[i].run(baseURL:url,credential:credential)})
    }
    try await wait{connected.allSatisfy{$0}}
    for socket in sockets {_ = try await socket.ask("room:command",Command(code:room.code,command:.init(action:"ready",ready:true)))}
    let start=try await sockets[0].ask("room:command",Command(code:room.code,command:.init(action:"start")))
    let first=try XCTUnwrap(start.state?.memory?.players.first{$0.playerId == a.id})
    XCTAssertNil(first.highlighted)
    XCTAssertEqual(start.state?.memory?.quickTransitions,true)
    try await wait { states[0]?.memory?.players.first { $0.playerId == a.id }?.highlighted != nil }
    let pattern = try XCTUnwrap(states[0]?.memory?.players.first { $0.playerId == a.id }?.highlighted)
    try await wait{states[1]?.memory != nil}
    XCTAssertEqual(states[1]?.memory?.players.first{$0.playerId == b.id}?.displayUntil,first.displayUntil)
    try await Task.sleep(for:.seconds(max(0,(first.displayUntil-Date().timeIntervalSince1970*1000+100)/1000)))
    struct Tap:Encodable {let code:String;let command:MemoryCommand}
    var beforeLastTap = 0.0
    for i in 0..<2 {
      if i == 1 { beforeLastTap = Date().timeIntervalSince1970 * 1000 }
      _ = try await sockets[i].ask("room:command", Tap(code: room.code,
        command: MemoryCommand(matchNumber: 1, action: "memory-taps", level: 1, attempt: 1, tiles: pattern)))
      if i==0 {XCTAssertNil(states[0]?.memory?.reveal)}
    }
    try await wait{states[0]?.memory?.reveal != nil && states[1]?.memory?.reveal != nil}
    let reveal=try XCTUnwrap(states[0]?.memory?.reveal),reviewStart=try XCTUnwrap(reveal.startsAt)
    // Current Friends rooms use the four-second Visual Memory transition introduced in v10.
    XCTAssertEqual(reveal.nextAt - reviewStart, 4000)
    XCTAssertEqual(states[0]?.memory?.players.first{$0.playerId == b.id}?.phase,"cleared")
    XCTAssertEqual(states[1]?.memory?.reveal?.startsAt,reviewStart)
    // The local fixture timestamps the tap before it advances the shared review.
    // Both clients must see the same deadline, 1150 ms after that tap.
    let feedback = try XCTUnwrap(states[0]?.memory?.players.first { $0.playerId == b.id }?.feedbackUntil)
    XCTAssertEqual(states[1]?.memory?.players.first { $0.playerId == b.id }?.feedbackUntil, feedback)
    XCTAssertGreaterThanOrEqual(feedback, floor(beforeLastTap) + 1150)
    XCTAssertLessThanOrEqual(feedback, reviewStart + 1150)
    XCTAssertGreaterThan(feedback, reviewStart)
    try await wait{states.allSatisfy{$0?.memory?.players.first?.level == 2}}
    XCTAssertEqual(states[0]?.memory?.players.map(\.startsAt),states[1]?.memory?.players.map(\.startsAt))
    for i in 0..<2 {XCTAssertEqual(states[i]?.memory?.players.first{$0.playerId == ids[i]}?.lives,3)}
  }
  private struct NumberEnvelope:Encodable {let code:String;let command:NumberMemoryCommand}
  private struct Command: Encodable {
    let code: String
    let command: Body
    struct Body: Encodable {
      let action: String
      var matchNumber: Int? = 1
      var ready: Bool? = nil
      var round: Int? = nil
      var answer: Int? = nil
      var submissionId: String? = nil
    }
  }
  private func wait(_ condition: () -> Bool) async throws {
    for _ in 0..<150 {
      if condition() { return }
      try await Task.sleep(for: .milliseconds(100))
    }
    throw APIError(status: 0, message: "Timed out waiting for native live state.")
  }
}
