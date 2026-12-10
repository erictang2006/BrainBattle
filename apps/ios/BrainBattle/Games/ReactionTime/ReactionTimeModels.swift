import Foundation

enum ReactionTimeText {
  static func average(_ milliseconds: Double?) -> String {
    milliseconds.map { $0.formatted(.number.precision(.fractionLength(0...1))) } ?? "—"
  }

  static func elapsed(_ milliseconds: Int, outcome: String) -> String {
    let duration = "\(milliseconds.formatted()) ms"
    return outcome == "reaction" ? duration : "Penalty · " + duration
  }
}

struct ReactionAttempt: Decodable, Identifiable, Sendable {
  var id: Int { attempt }
  let attempt: Int
  let milliseconds: Int
  let outcome: String
  var valid: Bool { outcome == "reaction" }
}
struct ReactionAuthorization: Decodable, Sendable {
  let attempt: Int
  let token: String
  let waitMs: Double
  var greenAt: Double? = nil
  let expiresAt: Double?
  var remoteCue: Bool? = nil
}
struct ReactionPlayer: Decodable, Identifiable, Sendable {
  var id: String { playerId }
  let playerId: String
  let completedAttempts: Int
  let phase: String
  let attempts: [ReactionAttempt]?
  let averageMs: Double?
  let fastestMs: Int?
  let active: ReactionAuthorization?
  let nextAt: Double?
  let finishReason: String?
}
struct ReactionReveal: Decodable, Sendable {
  struct Result: Decodable, Identifiable, Sendable {
    var id: String { playerId }
    let playerId: String
    let milliseconds: Int
    let outcome: String
  }
  let attempt: Int
  let players: [Result]
}
struct ReactionGame: Decodable, Sendable {
  var reveal: ReactionReveal? = nil
  var shared:Bool? = nil
  var nextAt:Double? = nil
  let endsAt: Double
  let players: [ReactionPlayer]
}
struct ReactionHistory: Decodable, Sendable {
  let bestAverageMs: Double?
  let games: [ReactionHistoryEntry]
}
struct ReactionHistoryEntry: Decodable, Identifiable, Sendable {
  var id: String { code }
  let code: String
  let mode: String
  let updatedAt: Double
  let completed: Bool
  let averageMs: Double?
  let fastestMs: Int?
  let rank: Int
  let attempts: Int
}
struct ReactionCommand: Codable, Sendable {
  var matchNumber: Int? = nil
  let action: String
  let attempt: Int
  var token: String? = nil
  var submissionId: String? = nil
  var outcome: String? = nil
  var reactionMs: Int? = nil
  // The API requires an explicit null for a penalty's duration.
  func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: CodingKeys.self)
    try values.encodeIfPresent(matchNumber, forKey: .matchNumber)
    try values.encode(action, forKey: .action)
    try values.encode(attempt, forKey: .attempt)
    if action == "reaction-submit" {
      try values.encode(token, forKey: .token)
      try values.encode(submissionId, forKey: .submissionId)
      try values.encode(outcome, forKey: .outcome)
      try values.encode(reactionMs, forKey: .reactionMs)
    }
  }
}

/// All instants are monotonic seconds. Green starts only when the view draws it;
/// a late display callback does not consume the player's reaction window.
struct ReactionTimer {
  enum Phase { case waiting, green, finished }
  private(set) var phase: Phase = .waiting
  private(set) var greenAt: Double?
  private(set) var redAt: Double?
  let waitMs: Double
  var scheduledGreenAt: Double? = nil
  var waitForServer = false
  mutating func rendered(at now: Double) {
    guard phase != .finished else { return }
    if redAt == nil {
      redAt = now
      if scheduledGreenAt == nil { return }
    }
    if phase == .waiting, (!waitForServer || scheduledGreenAt != nil), now >= (scheduledGreenAt ?? (redAt! + waitMs / 1000)) {
      greenAt = now
      phase = .green
    }
  }
  func needsGreen(at now: Double) -> Bool {
    phase == .waiting && (!waitForServer || scheduledGreenAt != nil) && redAt.map { now >= (scheduledGreenAt ?? ($0 + waitMs / 1000)) } == true
  }
  func expired(at now: Double) -> Bool {
    phase == .green && greenAt.map { now - $0 >= 1 } == true
  }
  mutating func tap(at now: Double) -> (outcome: String, milliseconds: Int?)? {
    guard phase != .finished else { return nil }
    defer { phase = .finished }
    guard let greenAt, now >= greenAt else { return ("early", nil) }
    let ms = Int(((now - greenAt) * 1000).rounded())
    return ms >= 1000 ? ("timeout", nil) : ("reaction", max(0, ms))
  }
  mutating func interrupt() { phase = .finished }
}
