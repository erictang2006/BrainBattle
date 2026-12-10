import Foundation

struct OddTile: Decodable, Sendable {
  let glyph: String
  let rotation: Double
}
struct OddPuzzle: Decodable, Sendable {
  let columns: Int
  let timeMs: Double
  let tiles: [OddTile]
}
struct OddResult: Decodable, Identifiable, Sendable {
  var id: String { playerId }
  let playerId: String
  let tile: Int?
  let correct: Bool
  let score: Int
  let elapsedMs: Double
  let timedOut: Bool
}
struct OddPlayer: Decodable, Identifiable, Sendable {
  var averageResponseMs: Double? = nil
  var id: String { playerId }
  let playerId: String
  let score: Int
  let correct: Int
  let lives: Int
  let level: Int
  let left: Bool
}
struct OddReveal: Decodable, Sendable {
  let answer: Int
  let results: [OddResult]
}
struct OddGame: Decodable, Sendable {
  let roundCount: Int?
  let round: Int
  let level: Int
  let startsAt: Double
  let deadline: Double
  let puzzle: OddPuzzle?
  let submitted: [String]
  let reveal: OddReveal?
  let nextAt: Double?
  let players: [OddPlayer]
  func canAnswer(playerID: String, at now: Double) -> Bool {
    now >= startsAt && now < deadline && reveal == nil && !submitted.contains(playerID)
      && puzzle != nil
  }
}
struct OddCommand: Codable, Sendable {
  var matchNumber: Int? = nil
  var action = "odd-submit"
  let round: Int
  let tile: Int
  let submissionId: String
}
struct OddHistory: Decodable, Sendable {
  let bestScore: Int
  let bestLevel: Int
  let bestScoresByRounds: [Int: Int]?
  let games: [Game]
  struct Game: Decodable, Identifiable, Sendable {
    var id: String { code }
    let code: String
    let mode: String
    let updatedAt: Double
    let completed: Bool
    let score: Int
    let level: Int
    let correct: Int
    let roundCount: Int?
    let rank: Int
  }
}
