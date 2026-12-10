import Foundation

struct LivePlayer: Decodable, Identifiable, Sendable {
  var matchAlias: Bool? = nil
  var departed: Bool? = nil
  let id: String
  let name: String
  var avatarId: String? = nil
  let ready: Bool
  let connected: Bool
  let forfeited: Bool
}
struct LiveResult: Decodable, Identifiable, Sendable {
  var id: String { playerId }
  let playerId: String
  let score: Int
  let correct: Bool
  let timedOut: Bool
  let forfeited: Bool
  let placement: Int?
  let points: Int?
  var submittedAnswer: Int? = nil
}
struct LiveAnswerReveal: Decodable, Sendable {
  let puzzle: CubePuzzle
  let correctAnswer: Int
}
struct LiveRound: Decodable, Sendable {
  let number: Int
  let startsAt: Double
  let displayUntil: Double
  let deadline: Double?
  let rules: RoundRules
  let puzzle: CubePuzzle?
  let submitted: [String]
  let results: [LiveResult]?
  let winners: [String]?
  var reveal: LiveAnswerReveal? = nil
  func phase(at now: Double) -> String {
    if results != nil { return "result" }
    if now < startsAt { return "prepare" }
    if now < displayUntil { return "display" }
    if let deadline, now >= deadline { return "waiting" }
    return "answer"
  }
  /// True while the passage of time alone can still change the phase or a shown countdown.
  /// "waiting", "result" and an answer phase without a deadline only change with a new snapshot.
  func isClockDriven(at now: Double) -> Bool {
    switch phase(at: now) {
    case "prepare", "display": return true
    case "answer": return deadline != nil
    default: return false
    }
  }
}
struct LiveStanding: Decodable, Identifiable, Sendable {
  var id: String { playerId }
  let playerId: String
  let points: Int
  let roundWins: Int
  let totalScore: Int
  let rank: Int
  var ghostPoints: Int? = nil
  var topGhost: Bool? = nil
}
struct LiveLineup: Decodable, Identifiable, Sendable {
  var id: Int { number }
  let number: Int
  let gameId: String
  let rules: RoundRules
}
struct MixedBattle: Decodable, Sendable {
  struct Game: Decodable, Sendable {
    struct Result: Decodable, Sendable {
      let playerId: String
      let rank: Int
      let points: Int
    }
    let game: String
    let results: [Result]
  }
  let index: Int
  let total: Int
  let game: String
  let phase: String
  let nextAt: Double?
  let games: [Game]
}
struct SurvivalMatch: Decodable, Sendable {
  struct Player: Decodable, Sendable { let playerId:String; let completedLevel:Int; let eliminated:Bool; let left:Bool }
  let level:Int; let endsAt:Double; let players:[Player]; let bestLevel:Int?
  var reviewUntil: Double? = nil
  var revealDurationMs: Double? = nil
  var ready: [String]? = nil
  var manualProgression: Bool? = nil
  var readyDeadline: Double? = nil
  var inactive: [String]? = nil
}
struct LiveProgressionGate: Decodable, Sendable {
  let turn: String
  let deadline: Double
  let ready: [String]
  let eligible: [String]
  let countdownAt: Double?
}
struct LiveSnapshot: Decodable, Sendable {
  var experienceVersion:Int? = nil
  var canKickPlayers: Bool? = nil
  var progressionMode: String? = nil
  var progressionGate: LiveProgressionGate? = nil
  var archived: Bool? = nil
  var matchNumber: Int? = nil
  var isUnified: Bool { (experienceVersion ?? 0) >= 3 && mode != "solo" }
  var isHeadToHead: Bool { mode != "solo" && players.count == 2 }
  private var minimumPlayers: Int { isUnified ? 2 : mode == "party" ? 3 : 2 }
  var survival: SurvivalMatch? = nil
  var mixed: MixedBattle? = nil
  var activeFormat: String { mixed?.game ?? format ?? "counting-boxes" }
  var canStart: Bool {
    status == "lobby" && players.count >= minimumPlayers
      && players.allSatisfy { $0.ready && $0.connected }
  }
  var startHint: String {
    let needed = max(0, minimumPlayers - players.count)
    if needed > 0 { return "Invite \(needed) more \(needed == 1 ? "friend" : "friends") to start." }
    if players.contains(where: { !$0.connected }) { return "Waiting for everyone to reconnect." }
    let waiting = players.filter { !$0.ready }.count
    if waiting > 0 { return "\(waiting) \(waiting == 1 ? "player" : "players") still to ready up." }
    return "Everyone’s ready. Let’s play!"
  }
  var objectMemory: ObjectMemoryGame? = nil
  var isObjectMemory: Bool { activeFormat == "object-memory" }
  var quickMath: QuickMathGame? = nil
  var isQuickMath: Bool { activeFormat == "quick-math" }
  var odd: OddGame? = nil
  var isOddOneOut: Bool { activeFormat == "odd-one-out" }
  var reaction: ReactionGame? = nil
  var isReactionTime: Bool { activeFormat == "reaction-time" }
  var format: String? = nil
  var memory: MemoryGame? = nil
  var numberMemory: NumberMemoryGame? = nil
  var isNumberMemory: Bool { activeFormat == "number-memory" }
  var isVisualMemory: Bool { activeFormat == "visual-memory" }
  let id: String
  let code: String
  var revision: Int
  let rulesVersion: Int
  let status: String
  let hostId: String
  let mode: String
  let capacity: Int
  let lineup: [LiveLineup]
  let roundCount: Int
  let expiresAt: Double
  var serverNow: Double
  let players: [LivePlayer]
  let standings: [LiveStanding]
  var hasGhosts: Bool { standings.contains { $0.ghostPoints != nil } }
  func ghostPoints(for playerID: String) -> Int? {
    standings.first { $0.playerId == playerID }?.ghostPoints
  }
  let nextAt: Double?
  var canContinueWithoutOffline: Bool? = nil
  let rematchCode: String?
  let round: LiveRound?
}
struct LiveAck: Decodable, Sendable {
  let ok: Bool
  let state: LiveSnapshot?
  let viewerId: String?
  let code: String?
  let memoryUpdate: MemoryUpdate?
  let objectMemoryUpdate: ObjectMemoryUpdate?
  let quickMathUpdate: QuickMathUpdate?
  let serverNow: Double?
  let error: String?
  let status: Int?
}
struct RoomRemoval: Decodable, Sendable {
  let code: String

  static let errorCode = "room_removed"
  static let message = "The host removed you from the room."
}
enum LiveExperience {
  static let quickMath = 8
  static let objectMemory = 9
  static let polish = 10
  // All shipped Solo formats fit the version understood by pre-Ghost backends.
  static let solo = polish
  static let progression = 11
  static let current = 12
  static let header = "X-Brain-Live-Experience"
}

enum LiveRoomCode {
  static func shareText(_ code: String) -> String {
    "Join my Brain Battle room! 🎮\nCode: \(code)"
  }
  static func parse(_ input: String) -> String? {
    let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
    let value: String
    if trimmed.hasPrefix("Join my Brain Battle room! 🎮\n") {
      let codes=trimmed.split(separator:"\n").filter{$0.hasPrefix("Code: ")}
      guard codes.count == 1 else {return nil}
      value=String(codes[0].dropFirst("Code: ".count)).uppercased()
    } else if trimmed.hasPrefix("Brain Battle live room\n") {
      let codes = trimmed.split(separator: "\n").filter { $0.hasPrefix("Room code: ") }
      guard codes.count == 1 else { return nil }
      value = String(codes[0].dropFirst("Room code: ".count)).uppercased()
    } else if let url = URL(string: trimmed), url.scheme == "brainbattle", url.host == "room",
      url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
      url.path.split(separator: "/").count == 1
    {
      value = String(url.path.dropFirst()).uppercased()
    } else {
      value = trimmed.uppercased()
    }
    return value.count == 6 && value.allSatisfy { "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains($0) }
      ? value : nil
  }
}
