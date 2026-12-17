import Security
import XCTest

@testable import BrainBattle

final class MemoryCredentials: SessionStoring, @unchecked Sendable {
  private let lock = NSLock()
  private var value: String?
  func read() throws -> String? { lock.withLock { value } }
  func write(_ token: String) throws { lock.withLock { value = token } }
  func delete() throws { lock.withLock { value = nil } }
}

final class StubProtocol: URLProtocol, @unchecked Sendable {
  nonisolated(unsafe) static var handler:
    (@Sendable (URLRequest) throws -> (HTTPURLResponse, Data))?
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func startLoading() {
    do {
      let (response, data) = try Self.handler!(request)
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: data)
      client?.urlProtocolDidFinishLoading(self)
    } catch { client?.urlProtocol(self, didFailWithError: error) }
  }
  override func stopLoading() {}
}

final class NetworkingTests: XCTestCase {
  func testLegalLinksUseDedicatedPublicOrigin() throws {
    let origin = try XCTUnwrap(AppConfiguration.validOrigin("https://legal.example.invalid/"))
    XCTAssertEqual(LegalPage.allCases.compactMap { $0.url(origin: origin)?.absoluteString }, [
      "https://legal.example.invalid/privacy",
      "https://legal.example.invalid/terms",
      "https://legal.example.invalid/support",
    ])
    XCTAssertNil(LegalPage.privacy.url(origin: nil))
    XCTAssertNil(AppConfiguration.validOrigin("https://legal.example.invalid/?guest=private"))
    XCTAssertNil(AppConfiguration.validOrigin("https://user@legal.example.invalid/"))
  }

  private func client(store: MemoryCredentials) -> APIClient {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [StubProtocol.self]
    return APIClient(
      baseURL: URL(string: "https://api.example")!, credentials: store,
      transport: URLSession(configuration: config), deletionRecord: MemoryCredentials(), signupRecord: MemoryCredentials())
  }
  override func tearDown() {
    StubProtocol.handler = nil
    super.tearDown()
  }
  func testNativeSessionPersistsAndRotatesBearerCredential() async throws {
    let store = MemoryCredentials()
    let tested = client(store: store)
    StubProtocol.handler = { request in
      XCTAssertEqual(request.url?.path, "/api/native/session")
      XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
      return (
        HTTPURLResponse(
          url: request.url!, statusCode: 200, httpVersion: nil,
          headerFields: ["X-Brain-Session": "signed-session-1"])!,
        Data(#"{"id":"a","name":"Guest"}"#.utf8)
      )
    }
    _ = try await tested.session()
    XCTAssertEqual(try store.read(), "signed-session-1")
    StubProtocol.handler = { request in
      XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer signed-session-1")
      return (
        HTTPURLResponse(
          url: request.url!, statusCode: 200, httpVersion: nil,
          headerFields: ["X-Brain-Session": "signed-session-2"])!, Data("[]".utf8)
      )
    }
    _ = try await tested.recentMatches()
    XCTAssertEqual(try store.read(), "signed-session-2")
  }
  func testServerErrorsDoNotEraseExistingGuest() async throws {
    let store = MemoryCredentials()
    try store.write("existing")
    StubProtocol.handler = { request in
      (
        HTTPURLResponse(url: request.url!, statusCode: 401, httpVersion: nil, headerFields: nil)!,
        Data(#"{"error":"Session unavailable"}"#.utf8)
      )
    }
    do {
      _ = try await client(store: store).session()
      XCTFail("Expected 401")
    } catch let error as APIError { XCTAssertEqual(error.status, 401) }
    XCTAssertEqual(try store.read(), "existing")
  }
  func testSavedSoloRoomRetriesOnlyAnExplicitCapabilityRejection() async throws {
    let store = MemoryCredentials()
    try store.write("existing")
    let tested = client(store: store)
    StubProtocol.handler = { request in
      XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer existing")
      XCTAssertEqual(request.url?.path, "/api/live/rooms/ABC234")
      let version = request.value(forHTTPHeaderField: LiveExperience.header)
      if version == "12" {
        return (HTTPURLResponse(url: request.url!, statusCode: 409, httpVersion: nil, headerFields: nil)!,
          Data(#"{"error":"Update Brain Battle to join this room.","code":"client_update_required"}"#.utf8))
      }
      XCTAssertEqual(version, "10")
      return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!,
        Data(#"{"id":"room","code":"ABC234","revision":1,"format":"quick-math","rulesVersion":1,"status":"running","hostId":"guest","mode":"solo","capacity":1,"roundCount":1,"expiresAt":60000,"serverNow":1000,"players":[],"lineup":[],"standings":[]}"#.utf8))
    }
    let saved = try await tested.liveRoom(code: "ABC234")
    let known = try await tested.liveRoom(code: "ABC234", solo: true)
    XCTAssertEqual(saved.mode, "solo")
    XCTAssertEqual(known.code, saved.code)

    StubProtocol.handler = { request in
      XCTAssertEqual(request.value(forHTTPHeaderField: LiveExperience.header), "12")
      return (HTTPURLResponse(url: request.url!, statusCode: 403, httpVersion: nil, headerFields: nil)!,
        Data(#"{"error":"You are not a member.","code":"room_membership_required"}"#.utf8))
    }
    do {
      _ = try await tested.liveRoom(code: "ABC234")
      XCTFail("Expected the original authorization error")
    } catch let issue as APIError {
      XCTAssertEqual(issue.code, "room_membership_required")
    }
  }
  func testSoloOddAndReactionCommandsUseTheSoloVersion() async throws {
    let store = MemoryCredentials()
    try store.write("existing")
    let tested = client(store: store)
    // These two games post their answers over HTTP, so the room's Solo version has to travel with them.
    // A pre-Ghost API answers any newer version with client_update_required.
    let odd = OddCommand(round: 1, tile: 0, submissionId: "answer")
    let reaction = ReactionCommand(action: "reaction-start", attempt: 1)
    StubProtocol.handler = { request in
      XCTAssertEqual(request.url?.path, "/api/live/rooms/ABC234/command")
      XCTAssertEqual(request.value(forHTTPHeaderField: LiveExperience.header), "10")
      return (HTTPURLResponse(url: request.url!, statusCode: 409, httpVersion: nil, headerFields: nil)!,
        Data(#"{"error":"Stop here.","code":"stop"}"#.utf8))
    }
    do { _ = try await tested.oddCommand(code: "ABC234", command: odd, solo: true) } catch is APIError {}
    do { _ = try await tested.reactionCommand(code: "ABC234", command: reaction, solo: true) } catch is APIError {}

    StubProtocol.handler = { request in
      XCTAssertEqual(request.value(forHTTPHeaderField: LiveExperience.header), "12")
      return (HTTPURLResponse(url: request.url!, statusCode: 409, httpVersion: nil, headerFields: nil)!,
        Data(#"{"error":"Stop here.","code":"stop"}"#.utf8))
    }
    do { _ = try await tested.oddCommand(code: "ABC234", command: odd) } catch is APIError {}
    do { _ = try await tested.reactionCommand(code: "ABC234", command: reaction) } catch is APIError {}
  }
  func testSoloSummaryDecodesNullableBestsAndBuildsProfileRows() async throws {
    let store = MemoryCredentials()
    try store.write("existing")
    StubProtocol.handler = { request in
      XCTAssertEqual(request.url?.path, "/api/solo/summary")
      XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer existing")
      return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!,
        Data(#"{"totalRuns":12,"games":[{"format":"counting-boxes","runs":3,"lastPlayedAt":1820000000000,"bestScore":null,"bestLevel":7,"bestCorrect":null,"bestAverageMs":null},{"format":"odd-one-out","runs":2,"lastPlayedAt":1820000000001,"bestScore":null,"bestLevel":4,"bestCorrect":9,"bestAverageMs":null},{"format":"quick-math","runs":4,"lastPlayedAt":1820000000002,"bestScore":14,"bestLevel":null,"bestCorrect":14,"bestAverageMs":null},{"format":"reaction-time","runs":2,"lastPlayedAt":1820000000003,"bestScore":null,"bestLevel":null,"bestCorrect":null,"bestAverageMs":231.6},{"format":"visual-memory","runs":1,"lastPlayedAt":1820000000004,"bestScore":null,"bestLevel":null,"bestCorrect":null,"bestAverageMs":null}],"recent":[{"code":"ABC234","format":"quick-math","completedAt":1820000000000,"score":14,"level":null,"correct":14,"averageMs":null}]}"#.utf8))
    }
    let summary = try await client(store: store).soloSummary()
    XCTAssertEqual(summary.totalRuns, 12)
    XCTAssertEqual(summary.games.count, 5)
    let boxes = try XCTUnwrap(summary.games.first)
    XCTAssertEqual(boxes.format, "counting-boxes")
    XCTAssertEqual(boxes.runs, 3)
    XCTAssertEqual(boxes.lastPlayedAt, 1_820_000_000_000)
    XCTAssertNil(boxes.bestScore)
    XCTAssertEqual(boxes.bestLevel, 7)
    XCTAssertNil(boxes.bestCorrect)
    XCTAssertNil(boxes.bestAverageMs)
    XCTAssertEqual(summary.games[3].bestAverageMs, 231.6)
    let run = try XCTUnwrap(summary.recent.first)
    XCTAssertEqual(run.code, "ABC234")
    XCTAssertEqual(run.format, "quick-math")
    XCTAssertEqual(run.completedAt, 1_820_000_000_000)
    XCTAssertEqual(run.score, 14)
    XCTAssertNil(run.level)
    XCTAssertEqual(run.correct, 14)
    XCTAssertNil(run.averageMs)
    // Odd One Out falls back to its level when no score exists; a game with no relevant best is skipped.
    XCTAssertEqual(summary.profileBests, [
      "Counting Boxes": "Level 7",
      "Odd One Out": "Level 4",
      "Quick Math": "14 correct",
      "Reaction Time": "232 ms",
    ])
  }
  func testOddBestsKeepEachLengthAndLegacySeparate() throws {
    let games = [5, 10, 15, 20].map { rounds in
      #"{"format":"odd-one-out","roundCount":\#(rounds),"runs":1,"lastPlayedAt":1000,"bestScore":\#(rounds * 100)}"#
    }.joined(separator: ",")
    let data = Data(#"{"totalRuns":5,"games":[\#(games),{"format":"odd-one-out","runs":1,"lastPlayedAt":500,"bestScore":19}],"recent":[]}"#.utf8)
    let summary = try JSONDecoder().decode(SoloSummary.self, from: data)
    XCTAssertEqual(summary.profileBests.count, 5)
    XCTAssertEqual(summary.profileBests["Odd One Out"], "19 pts")
    for length in [5, 10, 15, 20] {
      XCTAssertEqual(summary.profileBests["Odd One Out · \(length) rounds"], "\(length * 100) pts")
    }
  }

  @MainActor
  func testServerSoloResumeValidatesSnapshotAndKeepsFriendsCode() async throws {
    let origin = URL(string: "https://\(UUID().uuidString).example.invalid")!
    let store = MemoryCredentials()
    try store.write("existing")
    let app = AppModel(configuration: AppConfiguration(apiURL: origin, webURL: origin), api: client(store: store))
    app.profile = PlayerProfile(id: "guest", name: "Player")
    let friends = app.savedFriendsRoomKey
    UserDefaults.standard.set("DEF456", forKey: friends)
    defer { UserDefaults.standard.removeObject(forKey: friends) }
    for member in ["guest", "other"] {
      StubProtocol.handler = { request in
        let body: String
        if request.url?.path == "/api/solo/active" {
          body = #"{"room":{"code":"ABC234","format":"number-memory"}}"#
        } else {
          XCTAssertEqual(request.url?.path, "/api/live/rooms/ABC234")
          XCTAssertEqual(request.value(forHTTPHeaderField: LiveExperience.header), "10")
          body = #"{"id":"room","code":"ABC234","revision":2,"format":"number-memory","rulesVersion":3,"status":"running","hostId":"guest","mode":"solo","capacity":1,"roundCount":1,"expiresAt":9000,"serverNow":1000,"players":[{"id":"\#(member)","name":"Player","ready":false,"connected":false,"forfeited":false}],"lineup":[],"standings":[]}"#
        }
        return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
      }
      await app.refreshLastOpenRoom()
      XCTAssertEqual(app.resumableSoloRoom?.code, member == "guest" ? "ABC234" : nil)
      XCTAssertEqual(UserDefaults.standard.string(forKey: friends), "DEF456")
    }
  }

  func testKeychainRoundTrip() throws {
    let account = "unit-test-\(UUID().uuidString)"
    defer {
      SecItemDelete(
        [
          kSecClass as String: kSecClassGenericPassword,
          kSecAttrService as String: "com.brainbattle.native-session",
          kSecAttrAccount as String: account,
        ] as CFDictionary)
    }
    let store = KeychainSessionStore(account: account)
    XCTAssertNil(try store.read())
    try store.write("one")
    XCTAssertEqual(try store.read(), "one")
    try store.write("two")
    XCTAssertEqual(try store.read(), "two")
    try store.delete()
    try store.delete()
    XCTAssertNil(try store.read())
  }

  @MainActor
  func testOfflineLaunchPreservesGuestAndRetryRestoresWithoutLoadingHistory() async throws {
    let origin = URL(string: "https://\(UUID().uuidString).example.invalid")!
    let session = MemoryCredentials()
    try session.write("existing-guest")
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [StubProtocol.self]
    let api = APIClient(baseURL: origin, credentials: session,
      transport: URLSession(configuration: config), deletionRecord: MemoryCredentials(), signupRecord: MemoryCredentials())
    let configured = AppConfiguration(apiURL: origin, webURL: origin)
    // Inject the same client for authentication and Keychain state.
    let app = AppModel(configuration: configured, api: api, deletionAPI: api)
    let marker = "onboarded.\(origin.absoluteString)"
    defer { UserDefaults.standard.removeObject(forKey: marker) }
    StubProtocol.handler = { request in
      XCTAssertEqual(request.url?.path, "/api/native/session")
      XCTAssertEqual(request.httpMethod, "GET")
      throw URLError(.notConnectedToInternet)
    }
    await app.connect()
    XCTAssertFalse(app.loading)
    XCTAssertFalse(app.needsOnboarding)
    XCTAssertNil(app.profile)
    XCTAssertNil(app.authIssue)
    XCTAssertEqual(try session.read(), "existing-guest")
    XCTAssertTrue(app.error?.contains("offline") == true)

    StubProtocol.handler = { request in
      XCTAssertEqual(request.url?.path, "/api/native/session")
      XCTAssertEqual(request.httpMethod, "GET")
      return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!,
        Data(#"{"id":"retained-guest","name":"Returning Player"}"#.utf8))
    }
    app.loading = true
    await app.connect()
    XCTAssertEqual(app.profile?.id, "retained-guest")
    XCTAssertFalse(app.loading)
    XCTAssertTrue(app.recent.isEmpty)
    XCTAssertNil(app.error)
  }

  @MainActor
  func testBackingOutOfLiveGameKeepsResumeCodeUntilExplicitExit() {
    let origin = URL(string: "https://\(UUID().uuidString).example.invalid")!
    let app = AppModel(configuration: AppConfiguration(apiURL: origin, webURL: origin))
    app.profile = PlayerProfile(id: "guest", name: "Returning Player")
    let key = "activeLive.\(origin.absoluteString).guest"
    defer { UserDefaults.standard.removeObject(forKey: key) }

    app.path = [.chooseGame(.solo), .liveRoom("MEMORY", solo: true)]
    app.path.removeLast()
    app.path.removeLast()
    app.path = [.history]
    app.path = []
    XCTAssertEqual(UserDefaults.standard.string(forKey: key), "MEMORY")

    app.forgetLastOpenRoom(code: "DIFFER")
    XCTAssertEqual(UserDefaults.standard.string(forKey: key), "MEMORY")
    app.forgetLastOpenRoom(code: "MEMORY")
    XCTAssertNil(UserDefaults.standard.string(forKey: key))
  }

  @MainActor
  func testAccountDeletionResumesAfterRelaunchAndWaitsForExplicitOnboarding() async throws {
    let apiOrigin = URL(string: "https://\(UUID().uuidString).example.invalid")!
    let scope = "\(apiOrigin.absoluteString).old-guest"
    let values = [
      "liveRoom.\(scope)", "activeLive.\(scope)", "countDraft.\(scope).match.pending.1",
      "liveDraft.\(scope).ROOMXX.reaction", "lastMatch.\(apiOrigin.absoluteString)",
    ]
    let unrelated = "countDraft.\(apiOrigin.absoluteString).other-guest.match.1"
    let dismissedKey = "dismissedBattles.\(scope)"
    let defaults = UserDefaults.standard
    for key in values + [unrelated, dismissedKey] { defaults.set("fixture", forKey: key) }
    defer {
      for key in values + [unrelated, dismissedKey, "onboarded.\(apiOrigin.absoluteString)"] {
        defaults.removeObject(forKey: key)
      }
    }
    let session = MemoryCredentials(), receiptStore = MemoryCredentials()
    try session.write("prior-session")
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [StubProtocol.self]
    let transport = URLSession(configuration: config)
    let api = APIClient(baseURL: apiOrigin, credentials: session, transport: transport, deletionRecord: receiptStore, signupRecord: MemoryCredentials())
    let configuration = AppConfiguration(apiURL: apiOrigin, webURL: apiOrigin)
    let first = AppModel(configuration: configuration, api: api, deletionAPI: api)
    first.profile = PlayerProfile(id: "old-guest", name: "Old Guest")
    StubProtocol.handler = { request in
      XCTAssertEqual(request.httpMethod, "DELETE")
      throw URLError(.networkConnectionLost)
    }
    await first.requestAccountDeletion()
    XCTAssertTrue(first.deletionPending)
    XCTAssertNotNil(try receiptStore.read())
    XCTAssertEqual(try session.read(), "prior-session")

    StubProtocol.handler = { request in
      XCTAssertEqual(request.httpMethod, "DELETE")
      return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!,
        Data(#"{"status":"deleted"}"#.utf8))
    }
    let relaunched = AppModel(configuration: configuration, api: api, deletionAPI: api)
    await relaunched.connect()
    XCTAssertTrue(relaunched.deletionFinished)
    XCTAssertTrue(relaunched.needsOnboarding)
    XCTAssertNil(relaunched.profile)
    XCTAssertNil(try session.read())
    XCTAssertNil(try receiptStore.read())
    for key in values + [dismissedKey] { XCTAssertNil(defaults.object(forKey: key)) }
    XCTAssertEqual(defaults.string(forKey: unrelated), "fixture")
    let subsequentLaunch = AppModel(configuration: configuration, api: api, deletionAPI: api)
    StubProtocol.handler = { _ in
      XCTFail("Launching after a deletion must not create a guest")
      throw URLError(.badServerResponse)
    }
    await subsequentLaunch.connect()
    XCTAssertTrue(subsequentLaunch.needsOnboarding)
    StubProtocol.handler = { request in
      let creating = request.url?.path == "/api/native/session"
      XCTAssertEqual(request.httpMethod, creating ? "POST" : "PATCH")
      return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
        headerFields: creating ? ["X-Brain-Session": "fresh-session"] : nil)!,
        Data(#"{"id":"new-guest","name":"New Guest"}"#.utf8))
    }
    await subsequentLaunch.onboard(name: "New Guest")
    XCTAssertEqual(subsequentLaunch.profile?.id, "new-guest")
    XCTAssertFalse(subsequentLaunch.needsOnboarding)
  }
}
