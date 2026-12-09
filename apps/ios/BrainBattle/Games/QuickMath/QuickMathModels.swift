import Foundation

struct QuickMathQuestion: Decodable, Sendable {
  let index: Int
  let expression: String
  let spoken: String
  let options: [Int]
}

struct QuickMathReceipt: Decodable, Sendable {
  let index: Int
  let selected: Int
  let correctOption: Int
  let lockedUntil: Double?
  var correct: Bool { selected == correctOption }
}

struct QuickMathProgress: Decodable, Sendable {
  let playerId: String
  let correct: Int
  let incorrect: Int
  let rank: Int

  static func accuracy(correct: Int, incorrect: Int) -> String {
    let total = correct + incorrect
    return (total == 0 ? 0 : Double(correct) / Double(total)).formatted(.percent.precision(.fractionLength(0)))
  }

  var accuracy: String { Self.accuracy(correct: correct, incorrect: incorrect) }
}

struct QuickMathGame: Decodable, Sendable {
  struct Turn: Decodable, Sendable {
    let index: Int
    let question: QuickMathQuestion?
    let receipt: QuickMathReceipt?
  }
  let startsAt: Double
  let endsAt: Double
  let players: [QuickMathProgress]
  let you: Turn?
}

struct QuickMathUpdate: Decodable, Sendable {
  let code: String
  let matchNumber: Int
  let revision: Int
  let serverNow: Double
  let quickMath: QuickMathGame
}

struct QuickMathCommand: Encodable, Equatable, Sendable {
  let action = "quick-math-submit"
  let matchNumber: Int
  let questionIndex: Int
  let option: Int
}

struct QuickMathFeedback {
  let question: QuickMathQuestion
  let receipt: QuickMathReceipt
  let visibleUntil: Double
}

struct QuickMathHistory: Decodable, Sendable {
  struct Game: Decodable, Sendable, Identifiable {
    var id: String { code }
    let code: String
    let mode: String
    let updatedAt: Double
    let completed: Bool
    let correct: Int
    let incorrect: Int
    let rank: Int
  }
  let bestScore: Int?
  let previousBest: Int?
  let games: [Game]
}
