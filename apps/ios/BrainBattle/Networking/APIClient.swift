import Foundation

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
  private struct ErrorBody: Decodable { let error: String }
  let baseURL: URL
  private let transport: URLSession
  private let credentials: any SessionStoring
  private let deletionRecord: any SessionStoring

  init(baseURL: URL, credentials: (any SessionStoring)? = nil, transport: URLSession? = nil,
    deletionRecord: (any SessionStoring)? = nil
  ) {
    self.baseURL = baseURL
    self.credentials = credentials ?? KeychainSessionStore(account: baseURL.absoluteString)
    self.deletionRecord = deletionRecord ?? KeychainSessionStore(
      account: baseURL.absoluteString, service: "com.brainbattle.account-deletion")
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.timeoutIntervalForRequest = 15
    config.timeoutIntervalForResource = 25
    self.transport =
      transport
      ?? URLSession(configuration: config, delegate: NoRedirectDelegate(), delegateQueue: nil)
  }

  private func request<T: Decodable & Sendable>(
    _ path: String, method: String = "GET", body: Data? = nil, deleting: Bool = false
  ) async throws -> T {
    if !deleting, try deletionRecord.read() != nil {
      throw APIError(status: 401, message: "Your account deletion is in progress.")
    }
    let url = baseURL.appendingPathComponent("api").appendingPathComponent(path)
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
    let token = try credentials.read()
    if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    let (data, response) = try await transport.data(for: request)
    if !deleting, try deletionRecord.read() != nil || (token != nil && credentials.read() == nil) {
      throw APIError(status: 401, message: "Your guest session has ended.")
    }
    guard let http = response as? HTTPURLResponse else {
      throw APIError(status: 0, message: "The server returned an invalid response.")
    }
    if !deleting, let rotated = http.value(forHTTPHeaderField: "X-Brain-Session"), try credentials.read() == token {
      try credentials.write(rotated)
    }
    guard (200..<300).contains(http.statusCode) else {
      let message =
        (try? JSONDecoder().decode(ErrorBody.self, from: data).error)
        ?? "The server could not complete this request (\(http.statusCode))."
      throw APIError(status: http.statusCode, message: message)
    }
    if path == "native/session", token == nil,
      http.value(forHTTPHeaderField: "X-Brain-Session") == nil
    {
      throw APIError(
        status: 0,
        message: "This backend does not support native sessions yet. Update the Fastify server.")
    }
    return try JSONDecoder().decode(T.self, from: data)
  }

  private func encode<T: Encodable>(_ body: T) throws -> Data { try JSONEncoder().encode(body) }
  func session() async throws -> PlayerProfile {
    try await request("native/session", method: "POST")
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
  func clearGuestSession() throws { try credentials.delete() }
  func clearDeletionRecord() throws { try deletionRecord.delete() }
  func updateProfile(name: String, avatarId: String) async throws -> PlayerProfile {
    try await request("profile", method: "PATCH", body: encode(["name": name, "avatarId": avatarId]))
  }
  func profileSummary() async throws -> ProfileSummary { try await request("profile/summary") }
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
    return try await request(
      "matches", method: "POST", body: encode(Body(mode: mode.rawValue, roundCount: roundCount)))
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
    try await request("matches/\(id)/rematch", method: "POST")
  }
}

// Live HTTP bootstrapping reuses the existing authenticated URLSession and Keychain.
extension APIClient {
  func createLiveRoom(roundCount: Int = 5, mode: String = "duel", capacity: Int = 2,
    format: String = "counting-boxes", experienceVersion:Int? = 5) async throws
    -> LiveSnapshot
  {
    struct Body: Encodable {
      let experienceVersion:Int?
      let roundCount: Int
      let mode: String
      let capacity: Int
      let format: String
    }
    return try await request(
      "live/rooms", method: "POST",
      body: encode(Body(experienceVersion:experienceVersion,roundCount: roundCount, mode: mode, capacity: capacity, format: format)))
  }
  struct BoxesHistory: Decodable { struct Game:Decodable { let code:String;let level:Int;let completed:Bool;let updatedAt:Double;let mode:String }; let bestLevel:Int;let games:[Game] }
  func boxesHistory() async throws -> BoxesHistory { try await request("counting-boxes/history") }
  func createBoxesSolo() async throws -> LiveSnapshot { try await request("counting-boxes/solo", method:"POST", body:encode(["experienceVersion":5])) }
  func createOddSolo() async throws -> LiveSnapshot {
    try await request("odd-one-out/solo", method: "POST", body: encode(["experienceVersion":4]))
  }
  func oddHistory() async throws -> OddHistory { try await request("odd-one-out/history") }
  func oddCommand(code: String, command: OddCommand) async throws -> LiveSnapshot {
    try await request("live/rooms/\(code)/command", method: "POST", body: encode(command))
  }
  func createReactionSolo() async throws -> LiveSnapshot {
    try await request("reaction-time/solo", method: "POST", body: encode([String: String]()))
  }
  func reactionHistory() async throws -> ReactionHistory { try await request("reaction-time/history") }
  func reactionCommand(code: String, command: ReactionCommand) async throws -> LiveSnapshot {
    try await request("live/rooms/\(code)/command", method: "POST", body: encode(command))
  }
  func createNumberSolo() async throws -> LiveSnapshot {
    try await request("number-memory/solo", method: "POST", body: encode([String: String]()))
  }
  func numberHistory() async throws -> NumberMemoryHistory { try await request("number-memory/history") }
  func createMemorySolo() async throws -> LiveSnapshot {
    try await request("visual-memory/solo", method: "POST", body: encode(["experienceVersion":5]))
  }
  func memoryHistory() async throws -> MemoryHistory { try await request("visual-memory/history") }
  func joinLiveRoom(code: String) async throws -> LiveSnapshot {
    guard let code = LiveRoomCode.parse(code) else {
      throw APIError(status: 400, message: "Enter a six-character room code.")
    }
    return try await request(
      "live/rooms/\(code)/join", method: "POST", body: encode(["experienceVersion":5]))
  }
  func liveRoom(code: String) async throws -> LiveSnapshot {
    try await request("live/rooms/\(code)")
  }
  func leaveRoom(_ room: LiveSnapshot) async throws {
    struct Body: Encodable { let action = "leave"; let matchNumber: Int? }
    let _: LiveSnapshot = try await request("live/rooms/\(room.code)/command", method:"POST",body:encode(Body(matchNumber:room.matchNumber)))
  }
  func liveCredential() throws -> String {
    guard let token = try credentials.read() else {
      throw APIError(status: 401, message: "Restore your guest session first.")
    }
    return token
  }
}
