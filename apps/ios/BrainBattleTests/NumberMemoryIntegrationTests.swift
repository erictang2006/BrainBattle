import XCTest

@testable import BrainBattle

/// Real Swift Socket.IO guests against the isolated in-memory Number Memory API on 4017.
@MainActor final class NumberMemoryIntegrationTests: XCTestCase {
  private struct Basic: Encodable {
    let action: String
    var ready: Bool? = nil
  }
  private struct Envelope<C: Encodable>: Encodable {
    let code: String
    let command: C
  }
  private func command<C: Encodable>(_ socket: LiveSocket, _ code: String, _ command: C)
    async throws -> LiveSnapshot
  {
    let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
    return try XCTUnwrap(ack.state)
  }
  private func wait(_ predicate: @MainActor () -> Bool) async throws {
    for _ in 0..<180 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(100))
    }
    XCTFail("Timed out waiting for authoritative Number Memory state")
    throw APIError(status: 0, message: "Number Memory test timed out")
  }
  func testNativeNumberMemoryDuel() async throws { try await play(players: 2) }
  func testNativeNumberMemoryParty() async throws { try await play(players: 3) }
  private func play(players count: Int) async throws {
    #if !DEBUG
      throw XCTSkip("Uses only the isolated Debug API on 4017.")
    #else
      let base = URL(string: "http://127.0.0.1:4017")!
      var clients: [APIClient] = []
      var profiles: [PlayerProfile] = []
      var stores: [MemoryCredentials] = []
      for _ in 0..<count {
        let store = MemoryCredentials()
        let api = APIClient(baseURL: base, credentials: store)
        do { profiles.append(try await api.session()) } catch {
          throw XCTSkip("Start scripts/number-memory-fixture.ts: \(error.localizedDescription)")
        }
        stores.append(store)
        clients.append(api)
      }
      let room = try await clients[0].createLiveRoom(
        mode: count == 2 ? "duel" : "party", capacity: count, format: "number-memory", experienceVersion: nil)
      for i in 1..<count { _ = try await clients[i].joinLiveRoom(code: room.code) }
      let sockets = (0..<count).map { _ in LiveSocket() }
      var states = [LiveSnapshot?](repeating: nil, count: count)
      var ready = Array(repeating: false, count: count)
      var handshakeError: Error?
      var runs: [Task<Void, Error>] = []
      var leaked = false
      defer {
        runs.forEach { $0.cancel() }
        for socket in sockets {
          socket.close()
          socket.connected = {}
          socket.stateReceived = { _ in }
        }
      }
      for i in 0..<count {
        let socket = sockets[i]
        socket.stateReceived = { state in
          states[i] = state
          if state.numberMemory?.players.contains(where: {
            $0.playerId != profiles[i].id
              && ($0.number != nil || $0.correctNumber != nil || $0.submittedAnswer != nil)
          }) == true {
            leaked = true
          }
        }
        socket.connected = {
          Task {
            do {
              states[i] = try await socket.ask("room:watch", ["code": room.code]).state
              _ = try await self.command(socket, room.code, Basic(action: "ready", ready: true))
              ready[i] = true
            } catch { handshakeError = error }
          }
        }
        let credential = try XCTUnwrap(stores[i].read())
        runs.append(Task { try await socket.run(baseURL: base, credential: credential) })
      }
      try await wait { ready.allSatisfy { $0 } || handshakeError != nil }
      if let handshakeError { throw handshakeError }
      let started = try await command(sockets[0], room.code, Basic(action: "start"))
      XCTAssertEqual(started.numberMemory!.endsAt! - started.numberMemory!.startsAt, 300000)
      XCTAssertTrue(started.numberMemory!.players.allSatisfy { $0.number == nil })
      try await wait {
        states.enumerated().allSatisfy { i, state in
          state?.numberMemory?.players.first { $0.playerId == profiles[i].id }?.number != nil
        }
      }
      let own = try states.enumerated().map { i, state in
        try XCTUnwrap(state?.numberMemory?.players.first { $0.playerId == profiles[i].id })
      }
      XCTAssertEqual(Set(own.map(\.number)).count, 1)
      XCTAssertTrue(own.allSatisfy { $0.displayUntil - $0.startsAt == 2000 })
      try await wait { states[0]?.numberMemory?.players.first?.phase == "recall" }
      for i in 0..<count {
        _ = try await command(
          sockets[i], room.code,
          NumberMemoryCommand(
            level: 1,
            answer: i == 0 ? XCTUnwrap(own[i].number) : "00", submissionId: UUID().uuidString))
      }
      try await wait { states[0]?.numberMemory?.players.first?.level == 2 }
      XCTAssertEqual(states[0]?.status, "running")
      XCTAssertTrue(
        states[0]!.numberMemory!.players.dropFirst().allSatisfy { $0.phase == "finished" })
      try await wait { states[0]?.numberMemory?.players.first?.phase == "recall" }
      let final = try await command(
        sockets[0], room.code,
        NumberMemoryCommand(level: 2, answer: "000", submissionId: UUID().uuidString))
      XCTAssertEqual(final.status, "completed")
      XCTAssertEqual(final.numberMemory?.players.first?.completedLevel, 1)
      XCTAssertEqual(final.numberMemory?.players.first?.score, 1000)
      XCTAssertEqual(final.standings.first?.rank, 1)
      XCTAssertTrue(final.standings.dropFirst().allSatisfy { $0.rank == 2 })
      let a = try await command(sockets[0], room.code, Basic(action: "rematch"))
      let b = try await command(sockets[1], room.code, Basic(action: "rematch"))
      XCTAssertEqual(a.rematchCode, b.rematchCode)
      let next = try await clients[1].joinLiveRoom(code: XCTUnwrap(a.rematchCode))
      XCTAssertEqual(next.format, "number-memory")
      XCTAssertEqual(next.status, "lobby")
      XCTAssertFalse(leaked)
    #endif
  }
}
