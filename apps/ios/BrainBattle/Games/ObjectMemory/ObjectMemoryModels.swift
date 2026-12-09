import Foundation

enum ObjectCategory: String, CaseIterable, Decodable, Sendable {
  case robot, bear, backpack, camera, guitar, skateboard, mug, plant
  case headphones, umbrella, bicycle
  case iceCream = "ice-cream"
  case sneaker, sunglasses, bottle, book
  case alarmClock = "alarm-clock"
  case rocket, suitcase, mushroom, fish, bird, hat, key, watch, lantern
  case bowlingPin = "bowling-pin"
  case teapot, controller, hamburger

  var spokenName: String {
    switch self {
    case .bear: "teddy bear"
    case .mug: "coffee mug"
    case .controller: "game controller"
    default: rawValue.replacingOccurrences(of: "-", with: " ")
    }
  }
}

struct MemoryObject: Decodable, Equatable, Sendable {
  let category: ObjectCategory
  let color: Int
  let detail: Int

  var spokenFeatures: String {
    let colors = ["teal", "rust red", "violet", "gold"]
    let badges = ["circle", "triangle", "square", "star"]
    let colorName = colors.indices.contains(color) ? colors[color] : ""
    let badge = badges.indices.contains(detail) ? badges[detail] : ""
    let tag = detail >= 2 ? "ribbon tag" : "tag"
    return "\(colorName) \(category.spokenName), \(badge) \(tag)"
  }
}

struct ObjectMemoryProgress: Decodable, Sendable {
  let playerId: String
  let levelReached: Int
  let levelCorrect: Int
  let correct: Int
  let incorrect: Int
  let lives: Int
  let rank: Int
  let waiting: Bool

  var accuracy: String {
    let total = correct + incorrect
    return (total > 0 ? Double(correct) / Double(total) : 0).formatted(.percent.precision(.fractionLength(0)))
  }
}

struct ObjectMemoryGame: Decodable, Sendable {
  struct Turn: Decodable, Sendable {
    let index: Int
    let deadline: Double
    let object: MemoryObject
  }

  struct Feedback: Decodable, Sendable {
    let index: Int
    let correct: Bool
    let selected: Bool?
    let until: Double
    let object: MemoryObject?
  }

  struct PrivateView: Decodable, Sendable {
    let collection: [MemoryObject]?
    let turn: Turn?
    let feedback: Feedback?
  }

  let level: Int
  let stageStartedAt: Double
  let memorizeAt: Double
  let recognizeAt: Double
  let reviewUntil: Double?
  let phase: String
  let questionCount: Int
  let players: [ObjectMemoryProgress]
  let you: PrivateView?
}

struct ObjectMemoryUpdate: Decodable, Sendable {
  let code: String
  let matchNumber: Int
  let revision: Int
  let serverNow: Double
  let objectMemory: ObjectMemoryGame
}

struct ObjectMemoryCommand: Encodable, Equatable, Sendable {
  let action = "object-memory-submit"
  let matchNumber: Int
  let level: Int
  let index: Int
  let seen: Bool
}

struct ObjectMemoryHistory: Decodable, Sendable {
  struct Entry: Decodable, Sendable, Identifiable {
    var id: String { code }
    let code: String
    let mode: String
    let updatedAt: Double
    let completed: Bool
    let level: Int
    let correct: Int
    let incorrect: Int
    let rank: Int
  }
  let bestLevel: Int
  let bestCorrect: Int
  let games: [Entry]
}
