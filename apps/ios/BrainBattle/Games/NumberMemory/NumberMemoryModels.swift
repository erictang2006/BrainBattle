import Foundation

struct NumberMemoryPlayer: Decodable, Identifiable, Sendable {
  var id: String { playerId }
  let playerId: String
  let level: Int
  let completedLevel: Int
  let score: Int
  let phase: String
  let startsAt: Double
  let displayUntil: Double
  var deliveryAllowanceMs: Double? = nil
  let answerDeadline: Double?
  let nextAt: Double?
  let number: String?
  let submittedAnswer: String?
  let correctNumber: String?
  let finishReason: String?
  var memorizationDuration: Double { displayUntil - startsAt - (deliveryAllowanceMs ?? 0) }
  func presentationDeadline(receivedAt: Double) -> Double {
    min(displayUntil, max(startsAt, receivedAt) + memorizationDuration)
  }
  func phase(at now: Double, visibleUntil: Double? = nil) -> String {
    if phase == "prepare" || phase == "display" {
      if deliveryAllowanceMs != nil, phase == "prepare" { return "prepare" }
      if now < startsAt { return "prepare" }
      if now < (visibleUntil ?? displayUntil) { return "display" }
      if let answerDeadline, now >= answerDeadline { return "waiting" }
      return "recall"
    }
    if phase == "recall", let answerDeadline, now >= answerDeadline { return "waiting" }
    return phase
  }
  func canSubmit(at now: Double, endsAt: Double?, visibleUntil: Double? = nil) -> Bool {
    phase(at: now, visibleUntil: visibleUntil) == "recall" && (endsAt.map { now < $0 } ?? true)
  }
}
struct SharedNumberReveal: Decodable, Sendable {
 struct Entry: Decodable, Identifiable, Sendable {var id:String{playerId};let playerId:String;let answer:String?;let correct:Bool;let advances:Bool}
 let level:Int;let number:String;let nextAt:Double;let players:[Entry]
}
struct NumberMemoryGame: Decodable, Sendable {
 var elimination:Bool? = nil
 var reveal:SharedNumberReveal? = nil
  let startsAt: Double
  let endsAt: Double?
  let players: [NumberMemoryPlayer]
}
struct NumberMemoryHistory: Decodable, Sendable {
  let bestLevel: Int
  let games: [NumberMemoryHistoryEntry]
}
struct NumberMemoryHistoryEntry: Decodable, Identifiable, Sendable {
  var id: String { code }
  let code: String
  let mode: String
  let updatedAt: Double
  let completed: Bool
  let level: Int
  let score: Int
  let rank: Int
}
struct NumberMemoryCommand: Encodable, Sendable {
  var matchNumber: Int? = nil
  let action = "number-submit"
  let level: Int
  let answer: String
  let submissionId: String
}
