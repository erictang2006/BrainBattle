import Foundation

struct MemoryPlayer: Decodable, Identifiable, Sendable {
  var id: String { playerId }
  var completedLevel: Int? = nil
  var eliminatedAt: Int? = nil
  let playerId: String
  let level: Int
  let attempt: Int
  let lives: Int
  let mistakes: Int
  let totalMistakes: Int
  let score: Int
  let gridSize: Int
  let targetCount: Int
  let phase: String
  let startsAt: Double
  var fullyVisibleAt: Double? = nil
  var fadeOutAt: Double? = nil
  let displayUntil: Double
  let nextAt: Double?
  var feedbackUntil: Double? = nil
  let correct: [Int]
  let wrong: [Int]
  let highlighted: [Int]?
  let finishReason: String?
  let lifeLossReason: String?
  var turnID: String { "\(level).\(attempt)" }
  func phase(at now: Double) -> String {
    guard phase == "prepare" || phase == "display" || (phase == "recall" && fullyVisibleAt != nil) else { return phase }
    if now < startsAt { return "prepare" }
    return now < displayUntil ? "display" : "recall"
  }
  func patternOpacity(at now: Double, reduceMotion: Bool) -> Double {
    if phase == "lifeLost" {return 1}
    guard phase(at:now) == "display" || phase == "lifeLost" else {return 0}
    guard let fullyVisibleAt, let fadeOutAt else {return 1}
    guard now >= startsAt && now < displayUntil else {return 0}
    if reduceMotion {return now < fadeOutAt ? 1 : 0}
    let fraction = now < fullyVisibleAt
      ? (now-startsAt)/max(1,fullyVisibleAt-startsAt)
      : now < fadeOutAt ? 1 : (displayUntil-now)/max(1,displayUntil-fadeOutAt)
    let t = min(1,max(0,fraction))
    return t*t*(3-2*t)
  }
  func memorizationRemaining(at now: Double) -> Double {
    let start = fullyVisibleAt ?? startsAt, end = fadeOutAt ?? displayUntil
    return max(0,min(1,(end-now)/max(1,end-start)))
  }
  func canSelect(_ tile: Int, at now: Double, ghost: Bool = false) -> Bool {
    phase(at: now) == "recall" && (lives > 0 || ghost) && tile >= 0 && tile < gridSize * gridSize
      && !correct.contains(tile) && !wrong.contains(tile)
  }
}
struct MemoryReveal: Decodable, Sendable {
  var startsAt: Double? = nil
  var final: Bool? = nil
  struct Result: Decodable, Identifiable, Sendable {
    var id: String { playerId }
    let playerId: String
    let completed: Bool
    let mistakes: Int
    let heartsLost: Int
    let hearts: Int
    let eliminated: Bool
  }
  let level: Int
  let attempt: Int
  let nextAt: Double
  let players: [Result]
}
struct MemoryGame: Decodable, Sendable {
  var polished: Bool? = nil
  var quickTransitions: Bool? = nil
  var eligible: [String]? = nil
  var shared: Bool? = nil
  var refined: Bool? = nil
  var level: Int? = nil
  var deadline: Double? = nil
  var reveal: MemoryReveal? = nil
  let startsAt: Double
  let endsAt: Double?
  var players: [MemoryPlayer]
}
struct MemoryUpdate: Decodable, Sendable {
  let code: String
  let matchNumber: Int
  let revision: Int
  let startsAt: Double
  let player: MemoryPlayer
}
struct MemoryHistory: Decodable, Sendable {
  let bestLevel: Int
  let games: [MemoryHistoryEntry]
}
struct MemoryHistoryEntry: Decodable, Identifiable, Sendable {
  var id: String { code }
  let code: String
  let mode: String
  let updatedAt: Double
  let completed: Bool
  let level: Int
  let score: Int
  let lives: Int
  let rank: Int
}
struct MemoryCommand: Encodable, Sendable {
  var matchNumber: Int? = nil
  let action: String
  let level: Int
  let attempt: Int
  var tile: Int? = nil
  var tiles: [Int]? = nil
}
