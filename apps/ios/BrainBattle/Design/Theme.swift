import SwiftUI
import UIKit

enum BattleTheme: String, CaseIterable, Identifiable {
  case socialRivalry = "social-rivalry"
  case gameNight = "game-night"

  static let preferenceKey = "appearance.theme"
  // Preserve the established stimulus colors in every theme.
  static let puzzle = BattleTheme.socialRivalry

  var id: String { rawValue }
  var isGameNight: Bool { self == .gameNight }
  var title: String {
    switch self {
    case .socialRivalry: "Social Rivalry"
    case .gameNight: "Game Night"
    }
  }
  var subtitle: String {
    switch self {
    case .socialRivalry: "Bold, modern, and competitive"
    case .gameNight: "Warm, nostalgic, and tabletop inspired"
    }
  }

  private func color(
    _ rivalry: UInt32, _ night: UInt32, rivalryDark: UInt32? = nil, nightDark: UInt32? = nil
  ) -> Color {
    let light = isGameNight ? night : rivalry
    let dark = (isGameNight ? nightDark : rivalryDark) ?? light

    func ui(_ hex: UInt32) -> UIColor {
      UIColor(red: CGFloat((hex >> 16) & 255) / 255,
              green: CGFloat((hex >> 8) & 255) / 255,
              blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
    return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? ui(dark) : ui(light) })
  }

  var onHero: Color { color(0xF8F7F0, 0xFFF8E8) }
  var printInk: Color { color(0x252724, 0x40334B) }
  var hero: Color { color(0x252724, 0x705285) }
  var accent: Color { color(0xD4F779, 0xEBC57C) }
  var visualGame: Color { color(0xCCDDF8, 0xC9D8B8) }
  var numberGame: Color { color(0xDDD0F5, 0xDDD0E7) }
  var cubesGame: Color { color(0xF4BFA9, 0xE4AD94) }
  var quickMathSuccess: Color { isGameNight ? mint : accent }
  var objectMemoryGame: Color { color(0xE9CEAC, 0xD7D5A7) }
  var quickMathGame: Color { color(0xBCE3D9, 0xE9B7C2) }
  var oddGame: Color { color(0xF8DC98, 0xBED3DC) }
  var mixedGame: Color { color(0xDDDCD3, 0x705285) }
  var neutralToken: Color { color(0xDDDCD3, 0xEADDC4) }
  var paper: Color { color(0xF8F7F0, 0xF5EFDF, rivalryDark: 0x1B1D19, nightDark: 0x25202A) }
  var surface: Color { color(0xF0EEE5, 0xEDE2CB, rivalryDark: 0x2B2E28, nightDark: 0x382C40) }
  var ink: Color { color(0x252724, 0x40334B, rivalryDark: 0xF8F7F0, nightDark: 0xF5EFDF) }
  var muted: Color { color(0x53564E, 0x615064, rivalryDark: 0xC4C8B9, nightDark: 0xDBC7D9) }
  var lavender: Color { color(0xDDD0F5, 0xDDD0E7, rivalryDark: 0x403650, nightDark: 0x453650) }
  var peach: Color { color(0xF7D5C7, 0xEFC8B4, rivalryDark: 0x51382E, nightDark: 0x53362F) }
  var blue: Color { color(0xCCDDF8, 0xDAE6E9, rivalryDark: 0x303E53, nightDark: 0x314047) }
  var mint: Color { color(0xE2F3E8, 0xDDE8D2, rivalryDark: 0x253E32, nightDark: 0x394735) }
  var pink: Color { color(0xFBE3EA, 0xF2D8D4, rivalryDark: 0x492C39, nightDark: 0x532F3A) }
  var terracotta: Color { color(0xFA9640, 0xCB704F) }
  var orange: Color {
    isGameNight
      ? color(0xFA9640, 0x92412A, nightDark: 0xF1A888)
      : Color(red: 0.98, green: 0.59, blue: 0.25)
  }
  var purple: Color { color(0x7153AA, 0x705285, rivalryDark: 0xBA9AFA, nightDark: 0xCEAFDD) }
  var waitingIllustration: Color { isGameNight ? purple : Color(red: 0.57, green: 0.46, blue: 0.77) }
  var border: Color { ink.opacity(isGameNight ? 0.27 : 0.14) }
  var cardShadow: Color { isGameNight ? printInk.opacity(0.16) : .clear }
  var navigationTint: Color { isGameNight ? purple : ink }
  var formRow: Color? { isGameNight ? surface : nil }
  var keySurface: Color { isGameNight ? surface : .white }
  var panelRadius: CGFloat { isGameNight ? 20 : 24 }
  var controlRadius: CGFloat { isGameNight ? 12 : 16 }
  var pageInset: CGFloat { 20 }
  var contentWidth: CGFloat { 560 }
  var illustrationStroke: CGFloat { isGameNight ? 1.5 : 2 }
  var displayDesign: Font.Design { isGameNight ? .serif : .rounded }

  func display(_ style: Font.TextStyle = .largeTitle) -> Font {
    .system(style, design: displayDesign, weight: .heavy)
  }

  func label(_ style: Font.TextStyle) -> Font {
    .system(style, design: isGameNight ? .default : .rounded, weight: isGameNight ? .bold : .heavy)
  }

  var score: Font {
    .system(.largeTitle, design: isGameNight ? .default : .rounded, weight: .heavy)
  }

  func gameColor(_ game: BattleGame) -> Color {
    switch game {
    case .mixed: mixedGame
    case .boxes: cubesGame
    case .visual: visualGame
    case .number: numberGame
    case .reaction: accent
    case .odd: oddGame
    case .quickMath: quickMathGame
    case .objectMemory: objectMemoryGame
    }
  }

  func gameInk(_ game: BattleGame) -> Color {
    isGameNight && game == .mixed ? onHero : printInk
  }
}

private struct BattleThemeKey: EnvironmentKey {
  static let defaultValue = BattleTheme.socialRivalry
}

extension EnvironmentValues {
  var battleTheme: BattleTheme {
    get { self[BattleThemeKey.self] }
    set { self[BattleThemeKey.self] = newValue }
  }
}

private struct BattleCard: ViewModifier {
  @Environment(\.battleTheme) private var theme
  let fill: Color
  let radius: CGFloat

  func body(content: Content) -> some View {
    let shape = RoundedRectangle(cornerRadius: radius)
    content.background {
      shape.fill(fill).shadow(color: theme.cardShadow, radius: 2, y: 2)
    }
    .overlay {
      if theme.isGameNight {
        shape.strokeBorder(theme.border)
          .allowsHitTesting(false)
      }
    }
  }
}

struct BattleNavigationStyle: ViewModifier {
  @Environment(\.battleTheme) private var theme

  func body(content: Content) -> some View {
    let background = theme.isGameNight ? AnyShapeStyle(theme.paper) : AnyShapeStyle(Material.bar)
    content
      .toolbarBackground(background, for: .navigationBar)
      .toolbarBackground(theme.isGameNight ? .visible : .automatic, for: .navigationBar)
  }
}

extension View {
  func battleCard(_ fill: Color, radius: CGFloat) -> some View {
    modifier(BattleCard(fill: fill, radius: radius))
  }
}

struct BattleButtonStyle: ButtonStyle {
  @Environment(\.battleTheme) private var theme
  var secondary = false
  @Environment(\.isEnabled) private var enabled
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(.subheadline, design: theme.isGameNight ? .default : .rounded, weight: .bold))
      .multilineTextAlignment(.center)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, 12).padding(.vertical, 12)
      .frame(maxWidth: .infinity, minHeight: 48)
      .foregroundStyle(secondary ? theme.ink : theme.printInk)
      .battleCard(secondary ? theme.surface : theme.accent, radius: theme.controlRadius)
      .overlay {
        if secondary && !theme.isGameNight {
          RoundedRectangle(cornerRadius: theme.controlRadius).strokeBorder(theme.border)
        }
      }
      .opacity(enabled ? (configuration.isPressed ? 0.84 : 1) : 0.45)
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.98 : 1)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.15), value: configuration.isPressed)
  }
}

struct Eyebrow: View {
  @Environment(\.battleTheme) private var theme
  let text: String
  var body: some View {
    Text(text.uppercased()).font(.system(.caption2, design: .rounded, weight: .bold))
      .tracking(1.6).foregroundStyle(theme.muted)
  }
}

struct ErrorNotice: View {
  @Environment(\.battleTheme) private var theme
  let message: String
  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Image(systemName: "exclamationmark.circle").accessibilityHidden(true)
      Text(message).fixedSize(horizontal: false, vertical: true)
    }
      .font(.footnote).foregroundStyle(theme.ink)
      .padding(16).frame(maxWidth: .infinity, alignment: .leading)
      .battleCard(theme.peach, radius: theme.controlRadius)
      .accessibilityIdentifier("errorNotice")
  }
}

struct PlayerAvatar: View {
  let name: String
  var color: Color? = nil
  var avatarId: String? = nil
  var size: CGFloat = 40
  var photoOwner: String? = nil
  var photoContext: PhotoAvatarContext? = nil
  var body: some View {
    Group {
      if let photoOwner {
        PhotoAvatarView(owner: photoOwner, context: photoContext, preset: avatarId ?? "fox")
      } else {
        AvatarArtwork(id: avatarId ?? "fox")
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}
