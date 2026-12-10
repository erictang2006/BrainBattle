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
  var intrinsicFeatures: (shape: [String], trim: [String]) {
    switch self {
    case .robot: (["round antenna", "pointed antenna"], ["round eyes", "wide rectangular eyes"])
    case .bear: (["rounded bow", "pointed bow"], ["plain ears", "lined ears"])
    case .backpack: (["rounded pocket", "square pocket"], ["small handle and horizontal zipper", "wide handle and vertical zipper"])
    case .camera: (["compact lens", "wide lens"], ["small right flash", "tall left flash"])
    case .guitar: (["rounded upper body", "wide square upper body"], ["plain body", "light pickguard"])
    case .skateboard: (["small wheels", "large wheels"], ["plain deck", "striped deck"])
    case .mug: (["round handle", "square handle"], ["thin line", "wide band"])
    case .plant: (["three leaves", "four leaves"], ["tapered pot", "rounded pot"])
    case .headphones: (["slim headband", "thick headband"], ["straight ear cups", "rounded ear cups"])
    case .umbrella: (["curved handle", "right-angle handle"], ["plain canopy", "light center panel"])
    case .bicycle: (["high front frame", "step-down front frame"], ["bare handlebars", "front basket"])
    case .iceCream: (["single scoop", "double scoop"], ["center topping", "two side toppings"])
    case .sneaker: (["low ankle", "high ankle"], ["laces", "wide fastening strap"])
    case .sunglasses: (["rounded lenses", "square lenses"], ["thin bridge", "wide brow bar"])
    case .bottle: (["narrow cap", "wide cap"], ["horizontal wrap", "vertical wrap"])
    case .book: (["thin spine", "wide spine"], ["front panel", "ribbon bookmark"])
    case .alarmClock: (["round bells", "square bells"], ["hands up and right", "hands up-right and left"])
    case .rocket: (["short fins", "long fins"], ["round window", "tall window"])
    case .suitcase: (["flat base", "two wheels"], ["center clasp", "front pocket"])
    case .mushroom: (["low cap", "high cap"], ["small scattered spots", "large central spot"])
    case .fish: (["broad tail", "forked tail"], ["pointed fin", "rounded fin"])
    case .bird: (["smooth head", "crested head"], ["rounded wing", "pointed wing"])
    case .hat: (["rounded crown", "tall crown"], ["narrow hatband", "wide folded hatband"])
    case .key: (["round head", "square head"], ["one tooth", "two teeth"])
    case .watch: (["round face", "square face"], ["hands up and right", "hands left and down"])
    case .lantern: (["short loop", "tall open loop"], ["pointed flame", "round bulb"])
    case .bowlingPin: (["narrow body", "wide body"], ["one neck stripe", "two neck stripes"])
    case .teapot: (["short spout", "tall spout"], ["round lid handle", "wide lid handle"])
    case .controller: (["flat directional pad", "raised directional pad"], ["four small buttons", "two large buttons"])
    case .hamburger: (["flat bun", "domed bun"], ["seeded bun", "slice of cheese"])
    }
  }

}

struct MemoryObject: Decodable, Equatable, Sendable {
  let category: ObjectCategory
  let color: Int
  let detail: Int
  let artworkVersion: Int?

  init(category: ObjectCategory, color: Int, detail: Int, artworkVersion: Int? = nil) {
    self.category = category
    self.color = color
    self.detail = detail
    self.artworkVersion = artworkVersion
  }

  var spokenFeatures: String {
    let colors = ["teal", "rust red", "violet", "gold"]
    let badges = ["circle", "triangle", "square", "star"]
    let colorName = colors.indices.contains(color) ? colors[color] : ""
    if artworkVersion == 2 {
      let features = category.intrinsicFeatures
      return "\(colorName) \(category.spokenName), \(features.shape[(detail & 2) >> 1]), \(features.trim[detail & 1])"
    }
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
    var ghostAnswer: Bool? = nil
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
