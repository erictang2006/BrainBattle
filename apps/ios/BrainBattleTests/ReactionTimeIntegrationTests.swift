import XCTest

@testable import BrainBattle

/// Native URLSession and Socket.IO guests against scripts/reaction-time-fixture.ts.
@MainActor final class ReactionTimeIntegrationTests: XCTestCase {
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
    for _ in 0..<150 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(100))
    }
    XCTFail("Timed out waiting for Reaction Time room")
    throw APIError(status: 0, message: "Reaction Time test timed out")
  }
  func testNativeReactionDuel() async throws { try await play(players: 2) }
  func testNativeReactionParty() async throws { try await play(players: 3) }
  func testRecoveredAndInterruptedNativeAttemptsCannotRestartForFree() async throws {
    #if !DEBUG
      throw XCTSkip("Uses only the isolated Debug API on 4018.")
    #else
      let base = URL(string: "http://127.0.0.1:4018")!
      let api = APIClient(baseURL: base)
      let profile: PlayerProfile
      do { profile = try await api.session() } catch {
        throw XCTSkip("Start scripts/reaction-time-fixture.ts: \(error.localizedDescription)")
      }
      let solo = try await api.createReactionSolo()
      _ = try await api.reactionCommand(
        code: solo.code,
        command: ReactionCommand(action: "reaction-start", attempt: 1))
      let model = LiveRoomModel(code: solo.code, playerID: profile.id, apiURL: base)
      let run = Task { await model.run() }
      defer {
        run.cancel()
        model.stop()
      }
      try await wait { model.connected && model.reactionPlayer?.completedAttempts == 1 }
      XCTAssertEqual(model.reactionPlayer?.attempts?.first?.outcome, "interrupted")
      XCTAssertEqual(model.reactionPlayer?.attempts?.first?.milliseconds, 1000)
      try await Task.sleep(for: .milliseconds(700))
      await model.beginReaction()
      XCTAssertNotNil(model.reactionArmedToken)
      XCTAssertEqual(model.reactionPlayer?.active?.attempt, 2)
      model.interruptReaction()
      try await wait { model.reactionPlayer?.completedAttempts == 2 }
      XCTAssertEqual(model.reactionPlayer?.attempts?.last?.outcome, "interrupted")
      XCTAssertNil(model.reactionPending)
      XCTAssertEqual(model.reactionPlayer?.averageMs, 1000)
    #endif
  }
  private func play(players count: Int) async throws {
    #if !DEBUG
      throw XCTSkip("Uses only the isolated Debug API on 4018.")
    #else
      let base = URL(string: "http://127.0.0.1:4018")!
      var clients: [APIClient] = []
      var profiles: [PlayerProfile] = []
      var stores: [MemoryCredentials] = []
      for _ in 0..<count {
        let store = MemoryCredentials()
        let api = APIClient(baseURL: base, credentials: store)
        do { profiles.append(try await api.session()) } catch {
          throw XCTSkip("Start scripts/reaction-time-fixture.ts: \(error.localizedDescription)")
        }
        clients.append(api)
        stores.append(store)
      }
      let room = try await clients[0].createLiveRoom(
        mode: count == 2 ? "duel" : "party",
        capacity: count, format: "reaction-time", experienceVersion: nil)
      for i in 1..<count { _ = try await clients[i].joinLiveRoom(code: room.code) }
      let sockets = (0..<count).map { _ in LiveSocket() }
      var ready = Array(repeating: false, count: count)
      var handshakeError: Error?
      var runs: [Task<Void, Error>] = []
      var leaked = false
      defer {
        runs.forEach { $0.cancel() }
        sockets.forEach {
          $0.close()
          $0.connected = {}
          $0.stateReceived = { _ in }
        }
      }
      for i in 0..<count {
        let socket = sockets[i]
        socket.stateReceived = { state in
          for player in state.reaction?.players ?? [] where player.playerId != profiles[i].id {
            if player.active != nil
              || (state.status != "completed"
                && (player.attempts != nil || player.averageMs != nil || player.fastestMs != nil))
            {
              leaked = true
            }
          }
        }
        socket.connected = {
          Task {
            do {
              _ = try await socket.ask("room:watch", ["code": room.code])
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
      XCTAssertEqual(started.format, "reaction-time")
      XCTAssertEqual(started.lineup.count, 0)
      var final = started
      for i in 0..<count {
        for attempt in 1...5 {
          if attempt > 1 { try await Task.sleep(for: .milliseconds(650)) }
          let authorized = try await clients[i].reactionCommand(
            code: room.code,
            command: ReactionCommand(action: "reaction-start", attempt: attempt))
          let turn = try XCTUnwrap(
            authorized.reaction?.players.first { $0.playerId == profiles[i].id }?.active)
          XCTAssertTrue((2000...6000).contains(turn.waitMs))
          let valid = i == 0 && attempt == 1
          if valid { try await Task.sleep(for: .milliseconds(Int(turn.waitMs) + 250)) }
          let submit = ReactionCommand(
            action: "reaction-submit", attempt: attempt,
            token: turn.token, submissionId: UUID().uuidString,
            outcome: valid ? "reaction" : "early", reactionMs: valid ? 250 : nil)
          final = try await command(sockets[i], room.code, submit)
          // Exact retransmission must not consume another attempt.
          let retried = try await clients[i].reactionCommand(code: room.code, command: submit)
          XCTAssertEqual(
            retried.reaction?.players.first { $0.playerId == profiles[i].id }?.completedAttempts,
            attempt)
        }
      }
      XCTAssertEqual(final.status, "completed")
      XCTAssertEqual(final.standings.first?.rank, 1)
      XCTAssertTrue(final.standings.dropFirst().allSatisfy { $0.rank == 2 })
      XCTAssertEqual(final.reaction?.players.first?.averageMs, 850)
      XCTAssertEqual(final.reaction?.players.first?.fastestMs, 250)
      XCTAssertFalse(leaked)
      let history = try await clients[0].reactionHistory()
      XCTAssertEqual(history.bestAverageMs, 850)
      let a = try await command(sockets[0], room.code, Basic(action: "rematch"))
      let b = try await command(sockets[1], room.code, Basic(action: "rematch"))
      XCTAssertEqual(a.rematchCode, b.rematchCode)
      let next = try await clients[1].joinLiveRoom(code: XCTUnwrap(a.rematchCode))
      XCTAssertEqual(next.status, "lobby")
      XCTAssertEqual(next.format, "reaction-time")
      XCTAssertNil(next.reaction)
    #endif
  }
}
