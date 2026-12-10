import SwiftUI

enum VisualBoardColor: String, CaseIterable, Identifiable {
  static let key = "visualMemoryBoardColor"
  case ocean, purple, forest, charcoal, monochrome, original
  var id: Self { self }
  var title: String {
    switch self {
    case .ocean: "Ocean"
    case .purple: "Clean Purple"
    case .forest: "Forest"
    case .charcoal: "Charcoal & Lime"
    case .monochrome: "Classic Monochrome"
    case .original: "Original Purple"
    }
  }
  var swatches: [UInt32] {
    switch self {
    case .ocean: [0xE2EAF4, 0xBDCDE2, 0x426FA9, 0x9DAFC9]
    case .purple: [0xE7E1F1, 0xCDC3E1, 0x70529C, 0xB1A1CE]
    case .forest: [0xDCE5DA, 0xB2C5B1, 0x386B50, 0x8EA88F]
    case .charcoal: [0x343632, 0x696F64, 0xD4F779, 0x6A7063]
    case .monochrome: [0xE5E5E5, 0x929292, 0x303030, 0x919191]
    case .original: [0xC5B0E0, 0x9680B5, 0xFFF0C7, 0x765A99]
    }
  }
  var board: Color { gameColor(swatches[0]) }
  var idle: Color { gameColor(swatches[1]) }
  var highlight: Color { gameColor(swatches[2]) }
  var edge: Color { gameColor(swatches[3]) }
}

enum CubeBoardColor: String, CaseIterable, Identifiable {
  static let key = "countingBoxesBoardColor"
  case terracotta, ocean, forest, sand, slate, original
  var id: Self { self }
  var title: String {
    switch self {
    case .terracotta: "Terracotta"
    case .ocean: "Ocean"
    case .forest: "Forest"
    case .sand: "Golden Sand"
    case .slate: "Slate"
    case .original: "Original Purple"
    }
  }
  var swatches: [UInt32] {
    switch self {
    case .terracotta: [0xF3E5D9, 0xE8AC8C, 0xC77D5C, 0xA96146, 0x8B5945]
    case .ocean: [0xE2EAF4, 0x91B8DD, 0x5E8FBE, 0x426C9C, 0x385C84]
    case .forest: [0xE2EADF, 0xA0C5A5, 0x739F7A, 0x4D7758, 0x3E6149]
    case .sand: [0xF2EBDD, 0xE8CC8D, 0xC4A15D, 0xA28245, 0x7B6032]
    case .slate: [0xE5E7E9, 0xA4ADB8, 0x778390, 0x525E6C, 0x444F5C]
    case .original: [0xE5D9F2, 0xB899F8, 0x8D75BE, 0x8275AF, 0x57407A]
    }
  }
  var board: Color { gameColor(swatches[0]) }
}

struct GameColors: Codable, Equatable {
  var visual = VisualBoardColor.ocean.rawValue
  var cubes = CubeBoardColor.terracotta.rawValue
  var visualBoard: VisualBoardColor { VisualBoardColor(rawValue: visual) ?? .ocean }
  var cubeBoard: CubeBoardColor { CubeBoardColor(rawValue: cubes) ?? .terracotta }

  private struct Entry: Codable {
    let match: String
    let colors: GameColors
  }
  private static let storageKey = "liveGameColorSnapshots"

  private static func history() -> [Entry] {
    guard let data = UserDefaults.standard.data(forKey: storageKey) else { return [] }
    return (try? JSONDecoder().decode([Entry].self, from: data)) ?? []
  }

  static func resolved(match: String?, fallback: GameColors) -> GameColors {
    guard let match else { return fallback }
    return history().first { $0.match == match }?.colors ?? fallback
  }

  static func keep(match: String, colors: GameColors) {
    let entries = history()
    guard !entries.contains(where: { $0.match == match }) else { return }
    let updated = [Entry(match: match, colors: colors)] + entries.prefix(15)
    if let data = try? JSONEncoder().encode(updated) {
      UserDefaults.standard.set(data, forKey: storageKey)
    }
  }
}

private struct GameColorsKey: EnvironmentKey {
  static let defaultValue = GameColors()
}

extension EnvironmentValues {
  var gameColors: GameColors {
    get { self[GameColorsKey.self] }
    set { self[GameColorsKey.self] = newValue }
  }
}

func gameColor(_ hex: UInt32) -> Color {
  Color(red: Double((hex >> 16) & 255) / 255,
    green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255)
}
