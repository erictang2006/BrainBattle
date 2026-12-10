import Foundation

struct SafetyInteraction: Encodable, Sendable {
  let targetId: String
  let contextId: String
  let contextKind: String
}

struct BlockedPlayer: Decodable, Identifiable, Sendable {
  let id: String
  let name: String
}

struct PendingGuestDeletion: Codable, Sendable {
  let receipt: UUID
  let playerID: String
}

enum GuestDeletionStatus: String, Decodable, Sendable {
  case pending, deleted
}

protocol GuestDeletionAPI: Sendable {
  func hasGuestSession() async throws -> Bool
  func pendingDeletion() async throws -> PendingGuestDeletion?
  func recordDeletion(_ pending: PendingGuestDeletion) async throws
  func deleteAccount(receipt: UUID) async throws -> GuestDeletionStatus
  func clearGuestSession() async throws
  func clearDeletionRecord() async throws
}

protocol BrainAPI: Sendable {
  func restoreGuest() async throws -> PlayerProfile
  func createGuest(name: String) async throws -> PlayerProfile
  func session() async throws -> PlayerProfile
  func rename(_ name: String) async throws -> PlayerProfile
  func recentMatches() async throws -> [RecentMatch]
  func createMatch(mode: MatchMode) async throws -> BattleMatch
  func createMatch(mode: MatchMode, roundCount: Int) async throws -> BattleMatch
  func match(id: String) async throws -> BattleMatch
  func startRound(matchID: String, number: Int) async throws -> BattleMatch
  func submit(matchID: String, number: Int, answer: Int, submissionID: UUID) async throws
    -> BattleMatch
  func invitation(token: String) async throws -> Invitation
  func claim(token: String) async throws -> BattleMatch
  func rematch(id: String) async throws -> BattleMatch
}

extension BrainAPI {
  func restoreGuest() async throws -> PlayerProfile { try await session() }
  func createGuest(name: String) async throws -> PlayerProfile {
    _ = try await session()
    return try await rename(name)
  }

  func createMatch(mode: MatchMode, roundCount: Int) async throws -> BattleMatch {
    guard roundCount == 5 else {
      throw APIError(status: 400, message: "Ten rounds are unavailable with this connection.")
    }
    return try await createMatch(mode: mode)
  }
}

struct APIError: LocalizedError, Sendable {
  let status: Int
  let message: String
  var code: String? = nil
  var errorDescription: String? { message }
}

/// Refuse redirects so credentials cannot follow a server redirect to another origin.
final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

actor APIClient: BrainAPI, GuestDeletionAPI {
  private struct ErrorBody: Decodable { let error: String; let code: String? }
  let baseURL: URL
  private let transport: URLSession
  private let credentials: any SessionStoring
  private let deletionRecord: any SessionStoring
  private let signupRecord: any SessionStoring

  init(baseURL: URL, credentials: (any SessionStoring)? = nil, transport: URLSession? = nil,
    deletionRecord: (any SessionStoring)? = nil, signupRecord: (any SessionStoring)? = nil
  ) {
    self.baseURL = baseURL
    self.signupRecord = signupRecord ?? KeychainSessionStore(account: baseURL.absoluteString, service: "com.brainbattle.guest-signup")
    self.credentials = credentials ?? KeychainSessionStore(account: baseURL.absoluteString)
    self.deletionRecord = deletionRecord ?? KeychainSessionStore(
      account: baseURL.absoluteString, service: "com.brainbattle.account-deletion")
    self.transport = transport ?? Self.sharedTransport
  }

  /// One process-wide session. A URLSession retains its delegate until invalidated, and APIClient is
  /// created per screen/avatar fetch, so a session per instance leaked and repeated the TLS handshake.
  private static let sharedTransport: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.timeoutIntervalForRequest = 15
    config.timeoutIntervalForResource = 25
    return URLSession(configuration: config, delegate: NoRedirectDelegate(), delegateQueue: nil)
  }()

  private func request<T: Decodable & Sendable>(
    _ path: String, method: String = "GET", body: Data? = nil, deleting: Bool = false,
    retryRotatedSession: Bool = true, allocationKey: String? = nil, query: [URLQueryItem] = []
  ) async throws -> T {
    let (data, _) = try await response(path, method: method, body: body, deleting: deleting,
      retryRotatedSession: retryRotatedSession, allocationKey: allocationKey, query: query)
    return try JSONDecoder().decode(T.self, from: data)
  }

  private func response(
    _ path: String, method: String = "GET", body: Data? = nil, deleting: Bool = false,
    retryRotatedSession: Bool = true, allocationKey: String? = nil, query: [URLQueryItem] = [],
    contentType: String = "application/json", etag: String? = nil, accepted: Set<Int> = []
  ) async throws -> (Data, HTTPURLResponse) {
    if !deleting, try deletionRecord.read() != nil {
      throw APIError(status: 401, message: "Your account deletion is in progress.")
    }
    let url = baseURL.appendingPathComponent("api").appendingPathComponent(path)
    var request = URLRequest(url: query.isEmpty ? url : url.appending(queryItems: query))
    if path.hasPrefix("live/") {
      request.setValue(String(LiveExperience.current), forHTTPHeaderField: LiveExperience.header)
    }
    request.httpMethod = method
    request.httpBody = body
    if let allocationKey { request.setValue(allocationKey, forHTTPHeaderField: "Idempotency-Key") }
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if body != nil { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
    if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
    let token = try credentials.read()
    if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    let isRoomJoin = path.hasSuffix("/join") && path.hasPrefix("live/")
    let isRoomAllocation = allocationKey != nil && !path.hasPrefix("matches")
    let isRestore = method == "GET" && path == "native/session"
    if isRoomJoin { LiveTiming.event("HTTP room join started") }
    if isRoomAllocation { LiveTiming.event("HTTP room creation started") }
    if isRestore { LiveTiming.event("HTTP guest verification started") }
    let (data, response) = try await transport.data(for: request)
    if isRoomJoin { LiveTiming.event("HTTP room join responded") }
    if isRoomAllocation { LiveTiming.event("HTTP room creation responded") }
    if isRestore { LiveTiming.event("HTTP guest verification responded") }
    if !deleting, try deletionRecord.read() != nil || (token != nil && credentials.read() == nil) {
      throw APIError(status: 401, message: "Your guest session has ended.")
    }
    guard let http = response as? HTTPURLResponse else {
      throw APIError(status: 0, message: "The server returned an invalid response.")
    }
    if http.statusCode == 401, path == "native/session", method == "GET", retryRotatedSession,
      let current = try credentials.read(), current != token {
      return try await self.response(path, method: method, body: body, retryRotatedSession: false)
    }
    if !deleting, let rotated = http.value(forHTTPHeaderField: "X-Brain-Session"), try credentials.read() == token {
      try credentials.write(rotated)
      if isRestore { LiveTiming.event("Guest credential refreshed") }
    }
    guard (200..<300).contains(http.statusCode) || accepted.contains(http.statusCode) else {
      let error = try? JSONDecoder().decode(ErrorBody.self, from: data)
      throw APIError(status: http.statusCode,
        message: error?.error ?? "The server could not complete this request (\(http.statusCode)).", code: error?.code)
    }
    if path == "native/session", token == nil,
      http.value(forHTTPHeaderField: "X-Brain-Session") == nil
    {
      throw APIError(
        status: 0,
        message: "This backend does not support native sessions yet. Update the Fastify server.")
    }
    return (data, http)
  }

  private struct PendingAllocation: Codable {
    let operation: String
    let key: String
    let created: Date
  }

  private func allocate<T: Decodable & Sendable>(_ path: String, body: Data? = nil) async throws -> T {
    let storeKey = "pendingAllocation.\(baseURL.absoluteString)"
    let canonicalBody = body.flatMap { try? JSONSerialization.jsonObject(with: $0) }
      .flatMap { try? JSONSerialization.data(withJSONObject: $0, options: .sortedKeys) }
    let operation = path + (canonicalBody.map { String(decoding: $0, as: UTF8.self) } ?? "")
    let saved = UserDefaults.standard.data(forKey: storeKey)
      .flatMap { try? JSONDecoder().decode(PendingAllocation.self, from: $0) }
    let retry: PendingAllocation
    if let saved, saved.operation == operation, Date().timeIntervalSince(saved.created) < 55 * 60 {
      retry = saved
    } else {
      retry = PendingAllocation(operation: operation, key: UUID().uuidString, created: Date())
      UserDefaults.standard.set(try JSONEncoder().encode(retry), forKey: storeKey)
    }
    let response: T = try await request(path, method: "POST", body: body, allocationKey: retry.key)
    if let data = UserDefaults.standard.data(forKey: storeKey),
      let current = try? JSONDecoder().decode(PendingAllocation.self, from: data),
      current.key == retry.key {
      UserDefaults.standard.removeObject(forKey: storeKey)
    }
    return response
  }

  private func encode<T: Encodable>(_ body: T) throws -> Data { try JSONEncoder().encode(body) }
  func session() async throws -> PlayerProfile {
    try await request("native/session", method: "POST")
  }
  func restoreGuest() async throws -> PlayerProfile {
    try await request("native/session")
  }
  func createGuest(name: String) async throws -> PlayerProfile {
    let proof = try signupRecord.read() ?? UUID().uuidString
    try signupRecord.write(proof)
    let profile: PlayerProfile = try await request("native/session", method: "POST",
      body: encode(["signupProof": proof, "name": name]))
    try signupRecord.delete()
    return profile
  }
  func accountIdentity() async throws -> String {
    struct Identity: Decodable { let id: String }
    let identity: Identity = try await request("profile/identity")
    return identity.id
  }
  func reportPlayer(_ action: SafetyInteraction, category: String) async throws {
    struct Report: Encodable {
      let targetId: String
      let contextId: String
      let contextKind: String
      let category: String
    }
    let _: SafetyResponse = try await request("safety/reports", method: "POST", body: encode(
      Report(targetId: action.targetId, contextId: action.contextId, contextKind: action.contextKind, category: category)))
  }
  func avatarStatus() async throws -> PhotoAvatarStatus {
    try await request("profile/avatar")
  }

  func uploadAvatar(_ jpeg: Data, key: UUID) async throws -> PhotoAvatarStatus {
    let (data, _) = try await response("profile/avatar", method: "PUT", body: jpeg,
      allocationKey: key.uuidString, contentType: "image/jpeg")
    return try JSONDecoder().decode(PhotoAvatarStatus.self, from: data)
  }

  func removeAvatar() async throws -> PhotoAvatarStatus {
    try await request("profile/avatar", method: "DELETE")
  }

  func photoAvatar(owner: String, context: PhotoAvatarContext?, etag: String?) async throws -> PhotoAvatarReply {
    guard UUID(uuidString: owner) != nil else { return .missing }
    let query = context.map { [URLQueryItem(name: "kind", value: $0.kind), URLQueryItem(name: "id", value: $0.id)] } ?? []
    let (data, http) = try await response("profile/avatar/\(owner)", query: query, etag: etag, accepted: [304, 404])
    if http.statusCode == 304 { return .unchanged }
    if http.statusCode == 404 { return .missing }
    guard let version = http.value(forHTTPHeaderField: "ETag"),
      http.mimeType == "image/jpeg", !data.isEmpty, data.count <= 64 * 1024 else { return .missing }
    return .image(data, version)
  }

  func blockPlayer(_ action: SafetyInteraction) async throws -> [String] {
    let result: SafetyResponse = try await request("safety/blocks", method: "POST", body: encode(action))
    await PhotoAvatarCache.shared.purge()
    await MainActor.run { NotificationCenter.default.post(name: .photoAvatarChanged, object: nil) }
    return result.exitedRooms ?? []
  }
  func blockedPlayers() async throws -> [BlockedPlayer] {
    try await request("safety/blocks")
  }
  func unblockPlayer(id: String) async throws {
    let _: SafetyResponse = try await request("safety/blocks/\(id)", method: "DELETE")
  }
  private struct SafetyResponse: Decodable {
    let exitedRooms: [String]?
  }
  func hasGuestSession() throws -> Bool { try credentials.read() != nil }
  func pendingDeletion() throws -> PendingGuestDeletion? {
    guard let record = try deletionRecord.read() else { return nil }
    return try JSONDecoder().decode(PendingGuestDeletion.self, from: Data(record.utf8))
  }
  func recordDeletion(_ pending: PendingGuestDeletion) throws {
    let data = try JSONEncoder().encode(pending)
    try deletionRecord.write(String(decoding: data, as: UTF8.self))
  }
  func deleteAccount(receipt: UUID) async throws -> GuestDeletionStatus {
    struct Result: Decodable { let status: GuestDeletionStatus }
    let result: Result = try await request("profile", method: "DELETE",
      body: encode(["receipt": receipt.uuidString]), deleting: true)
    return result.status
  }
  func clearGuestSession() throws {
    try credentials.delete()
    try signupRecord.delete()
  }
  func clearDeletionRecord() throws { try deletionRecord.delete() }
  func updateProfile(name: String, avatarId: String, usePreset: Bool? = nil) async throws -> PlayerProfile {
    struct Body: Encodable { let name: String; let avatarId: String; let usePreset: Bool? }
    return try await request("profile", method: "PATCH", body: encode(Body(name: name, avatarId: avatarId, usePreset: usePreset)))
  }
  func rename(_ name: String) async throws -> PlayerProfile {
    try await request("profile", method: "PATCH", body: encode(["name": name]))
  }
  func recentMatches() async throws -> [RecentMatch] { try await request("matches") }
  func createMatch(mode: MatchMode) async throws -> BattleMatch {
    try await createMatch(mode: mode, roundCount: 5)
  }
  func createMatch(mode: MatchMode, roundCount: Int) async throws -> BattleMatch {
    struct Body: Encodable {
      let mode: String
      let roundCount: Int
    }
    return try await allocate(
      "matches", body: encode(Body(mode: mode.rawValue, roundCount: roundCount)))
  }
  func match(id: String) async throws -> BattleMatch { try await request("matches/\(id)") }
  func startRound(matchID: String, number: Int) async throws -> BattleMatch {
    try await request("matches/\(matchID)/rounds/\(number)/start", method: "POST")
  }
  func submit(matchID: String, number: Int, answer: Int, submissionID: UUID) async throws
    -> BattleMatch
  {
    struct Body: Encodable {
      let answer: Int
      let submissionId: String
    }
    return try await request(
      "matches/\(matchID)/rounds/\(number)/attempt", method: "POST",
      body: encode(Body(answer: answer, submissionId: submissionID.uuidString)))
  }
  func invitation(token: String) async throws -> Invitation {
    try await request("invitations/\(token)")
  }
  func claim(token: String) async throws -> BattleMatch {
    try await request("invitations/\(token)/claim", method: "POST")
  }
  func rematch(id: String) async throws -> BattleMatch {
    try await allocate("matches/\(id)/rematch")
  }
}

// Live HTTP bootstrapping reuses the existing authenticated URLSession and Keychain.
extension APIClient {
  func createLiveRoom(roundCount: Int = 5, mode: String = "duel", capacity: Int = 2,
    format: String = "counting-boxes", experienceVersion: Int? = LiveExperience.current) async throws
    -> LiveSnapshot
  {
    struct Body: Encodable {
      let experienceVersion:Int?
      let roundCount: Int
      let mode: String
      let capacity: Int
      let format: String
    }
    return try await allocate(
      "live/rooms",
      body: encode(Body(experienceVersion:experienceVersion,roundCount: roundCount, mode: mode, capacity: capacity, format: format)))
  }
  struct BoxesHistory: Decodable { struct Game:Decodable { let code:String;let level:Int;let completed:Bool;let updatedAt:Double;let mode:String }; let bestLevel:Int;let games:[Game] }
  func boxesHistory() async throws -> BoxesHistory { try await request("counting-boxes/history") }
  func createBoxesSolo() async throws -> LiveSnapshot { try await allocate("counting-boxes/solo", body:encode(["experienceVersion":7])) }
  func createOddSolo(roundCount: Int = 10) async throws -> LiveSnapshot {
    try await allocate("odd-one-out/solo", body: encode(["experienceVersion": LiveExperience.polish, "oddRoundCount": roundCount]))
  }
  func createObjectMemorySolo() async throws -> LiveSnapshot {
    try await allocate("object-memory/solo", body: encode(["experienceVersion": LiveExperience.polish]))
  }
  func objectMemoryHistory() async throws -> ObjectMemoryHistory {
    try await request("object-memory/history")
  }
  func createQuickMathSolo() async throws -> LiveSnapshot {
    try await allocate("quick-math/solo", body: encode([String: String]()))
  }
  func quickMathHistory(excluding code: String? = nil) async throws -> QuickMathHistory {
    try await request("quick-math/history", query: code.map { [URLQueryItem(name: "excluding", value: $0)] } ?? [])
  }
  func oddHistory() async throws -> OddHistory { try await request("odd-one-out/history") }
  func oddCommand(code: String, command: OddCommand) async throws -> LiveSnapshot {
    try await request("live/rooms/\(code)/command", method: "POST", body: encode(command))
  }
  func createReactionSolo() async throws -> LiveSnapshot {
    try await allocate("reaction-time/solo", body: encode([String: String]()))
  }
  func reactionHistory() async throws -> ReactionHistory { try await request("reaction-time/history") }
  func reactionCommand(code: String, command: ReactionCommand) async throws -> LiveSnapshot {
    try await request("live/rooms/\(code)/command", method: "POST", body: encode(command))
  }
  func createNumberSolo() async throws -> LiveSnapshot {
    try await allocate("number-memory/solo", body: encode(["experienceVersion":7]))
  }
  func numberHistory() async throws -> NumberMemoryHistory { try await request("number-memory/history") }
  func createMemorySolo() async throws -> LiveSnapshot {
    try await allocate("visual-memory/solo", body: encode(["experienceVersion": LiveExperience.polish]))
  }
  func memoryHistory() async throws -> MemoryHistory { try await request("visual-memory/history") }
  func joinLiveRoom(code: String) async throws -> LiveSnapshot {
    guard let code = LiveRoomCode.parse(code) else {
      throw APIError(status: 400, message: "Enter a six-character room code.")
    }
    return try await request(
      "live/rooms/\(code)/join", method: "POST", body: encode(["experienceVersion": LiveExperience.current]))
  }
  func liveRoom(code: String) async throws -> LiveSnapshot {
    try await request("live/rooms/\(code)")
  }
  func leaveRoom(_ room: LiveSnapshot) async throws {
    struct Body: Encodable { let action = "leave"; let matchNumber: Int? }
    let _: LiveSnapshot = try await request("live/rooms/\(room.code)/command", method:"POST",body:encode(Body(matchNumber:room.matchNumber)))
  }
  func liveCredential() throws -> String {
    if try deletionRecord.read() != nil {
      throw APIError(status: 401, message: "Your account deletion is in progress.")
    }
    guard let token = try credentials.read() else {
      throw APIError(status: 401, message: "Restore your guest session first.")
    }
    return token
  }
}
