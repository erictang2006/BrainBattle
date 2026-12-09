import XCTest

@testable import BrainBattle

/// Uses only scripts/odd-one-out-fixture.ts on 4021 and ephemeral credentials.
@MainActor final class OddOneOutIntegrationTests: XCTestCase {
  private struct Basic: Encodable {
    let action: String
    var ready: Bool? = nil
  }
  private struct Envelope<C: Encodable>: Encodable {
    let code: String
    let command: C
  }
  private func ask<C: Encodable>(_ socket: LiveSocket, code: String, command: C) async throws
    -> LiveSnapshot
  {
    let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
    return try XCTUnwrap(ack.state)
  }
  private func wait(_ predicate: @MainActor () -> Bool) async throws {
    for _ in 0..<200 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(100))
    }
    XCTFail("Timed out waiting for Odd One Out")
    throw APIError(status: 0, message: "Odd One Out test timed out")
  }
  private func answer(_ puzzle: OddPuzzle) -> Int {
    puzzle.tiles.indices.first { i in
      puzzle.tiles.filter {
        $0.glyph == puzzle.tiles[i].glyph && $0.rotation == puzzle.tiles[i].rotation
      }.count == 1
    }!
  }
  func testNativeDuelFairnessResultsAndRematch() async throws { try await play(count: 2) }
  func testNativePartyFairnessResultsAndRematch() async throws { try await play(count: 3) }
  func testNativeModelLocksDoubleTapsAndPersistsTheSamePendingCommand() async throws {
    let base = URL(string: "http://127.0.0.1:4021")!
    let api = APIClient(baseURL: base)
    let profile = try await api.session()
    let room = try await api.createOddSolo()
    let model = LiveRoomModel(code: room.code, playerID: profile.id, apiURL: base)
    let run = Task { await model.run() }
    defer {
      run.cancel()
      model.stop()
    }
    try await wait {
      guard model.connected, let game = model.room?.odd, let clock = model.clock else {
        return false
      }
      return game.canAnswer(playerID: profile.id, at: clock.milliseconds())
    }
    let game = try XCTUnwrap(model.room?.odd)
    let puzzle = try XCTUnwrap(game.puzzle)
    let actual = answer(puzzle)
    model.selectOdd(actual)
    let pending = try XCTUnwrap(model.oddPending)
    model.selectOdd((actual + 1) % puzzle.tiles.count)
    XCTAssertEqual(model.oddPending?.tile, actual)
    XCTAssertEqual(model.oddPending?.submissionId, pending.submissionId)
    let restored = LiveRoomModel(code: room.code, playerID: profile.id, apiURL: base)
    XCTAssertEqual(restored.oddPending?.tile, actual)
    XCTAssertEqual(restored.oddPending?.submissionId, pending.submissionId)
    try await wait { model.oddPlayer?.correct == 1 }
    XCTAssertNil(model.oddPending)
    XCTAssertEqual(model.room?.odd?.reveal?.results.count, 1)
    // An acknowledged answer cannot be replaced after the local lock is reconciled.
    model.selectOdd((actual + 1) % puzzle.tiles.count)
    XCTAssertNil(model.oddPending)
  }
  private func play(count: Int) async throws {
    let base = URL(string: "http://127.0.0.1:4021")!
    var clients: [APIClient] = []
    var stores: [MemoryCredentials] = []
    var ids: [String] = []
    for _ in 0..<count {
      let store = MemoryCredentials()
      let api = APIClient(baseURL: base, credentials: store)
      ids.append(try await api.session().id)
      clients.append(api)
      stores.append(store)
    }
    let room = try await clients[0].createLiveRoom(
      mode: count == 2 ? "duel" : "party", capacity: count, format: "odd-one-out", experienceVersion: nil)
    for i in 1..<count { _ = try await clients[i].joinLiveRoom(code: room.code) }
    let sockets = (0..<count).map { _ in LiveSocket() }
    var ready = Set<Int>()
    var snapshots: [Int: LiveSnapshot] = [:]
    var failure: Error?
    var runs: [Task<Void, Error>] = []
    defer {
      runs.forEach { $0.cancel() }
      sockets.forEach { $0.close() }
    }
    for i in 0..<count {
      let socket = sockets[i]
      socket.stateReceived = { snapshots[i] = $0 }
      socket.connected = {
        Task {
          do {
            _ = try await socket.ask("room:watch", ["code": room.code])
            _ = try await self.ask(
              socket, code: room.code, command: Basic(action: "ready", ready: true))
            ready.insert(i)
          } catch { failure = error }
        }
      }
      let token = try XCTUnwrap(stores[i].read())
      runs.append(Task { try await socket.run(baseURL: base, credential: token) })
    }
    try await wait { ready.count == count || failure != nil }
    if let failure { throw failure }
    _ = try await ask(sockets[0], code: room.code, command: Basic(action: "start"))
    var final: LiveSnapshot?
    for round in 1...5 {
      try await wait {
        snapshots.count == count
          && snapshots.values.allSatisfy {
            $0.odd?.round == round && $0.odd?.puzzle != nil && $0.odd?.reveal == nil
          }
      }
      let game = try XCTUnwrap(snapshots[0]?.odd)
      let puzzle = try XCTUnwrap(game.puzzle)
      for i in 1..<count {
        XCTAssertEqual(snapshots[i]?.odd?.deadline, game.deadline)
        XCTAssertEqual(snapshots[i]?.odd?.puzzle?.tiles.map(\.glyph), puzzle.tiles.map(\.glyph))
        XCTAssertEqual(
          snapshots[i]?.odd?.puzzle?.tiles.map(\.rotation), puzzle.tiles.map(\.rotation))
      }
      let correct = answer(puzzle)
      for i in 0..<count {
        let command = OddCommand(
          round: round, tile: i == 0 ? correct : (correct + 1) % puzzle.tiles.count,
          submissionId: UUID().uuidString)
        final = try await ask(sockets[i], code: room.code, command: command)
        if i < count - 1 {
          XCTAssertNil(final?.odd?.reveal)
          XCTAssertEqual(final?.odd?.players.first?.correct, round - 1)
        }
        // Exact retries never change scores or choose a second tile.
        let retry = try await clients[i].oddCommand(code: room.code, command: command)
        XCTAssertEqual(retry.odd?.submitted.filter { $0 == ids[i] }.count, 1)
      }
      XCTAssertEqual(final?.odd?.reveal?.answer, correct)
    }
    let result = try XCTUnwrap(final)
    XCTAssertEqual(result.status, "completed")
    XCTAssertEqual(result.odd?.players.first?.correct, 5)
    XCTAssertEqual(result.standings.first?.rank, 1)
    XCTAssertTrue(result.standings.dropFirst().allSatisfy { $0.rank == 2 })
    let history = try await clients[0].oddHistory()
    XCTAssertTrue(
      history.games.contains { $0.code == room.code && $0.completed && $0.correct == 5 })
    let a = try await ask(sockets[0], code: room.code, command: Basic(action: "rematch"))
    let b = try await ask(sockets[1], code: room.code, command: Basic(action: "rematch"))
    XCTAssertEqual(a.rematchCode, b.rematchCode)
    let fresh = try await clients[1].joinLiveRoom(code: XCTUnwrap(a.rematchCode))
    XCTAssertEqual(fresh.status, "lobby")
    XCTAssertEqual(fresh.format, "odd-one-out")
    XCTAssertNil(fresh.odd)
  }
}
