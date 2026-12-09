import SwiftUI
import UIKit

enum BattleTheme {
  private static func adaptive(_ light: UInt32, _ dark: UInt32) -> Color {
    func ui(_ hex: UInt32) -> UIColor {
      UIColor(red: CGFloat((hex >> 16) & 255) / 255,
              green: CGFloat((hex >> 8) & 255) / 255,
              blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
    return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? ui(dark) : ui(light) })
  }
  static let paper = adaptive(0xFAF8FD, 0x17141F)
  static let surface = adaptive(0xFFFFFF, 0x24202E)
  static let ink = adaptive(0x191326, 0xF5F0FC)
  static let muted = adaptive(0x736B80, 0xB6ACC4)
  static let lavender = adaptive(0xECE5FC, 0x372A50)
  static let peach = adaptive(0xFFE8DA, 0x483026)
  static let blue = adaptive(0xE5EBFF, 0x28334D)
  static let mint = adaptive(0xE2F3E8, 0x253E32)
  static let pink = adaptive(0xFBE3EA, 0x492C39)
  static let orange = Color(red: 0.98, green: 0.59, blue: 0.25)
  static let purple = adaptive(0x9270DB, 0xBA9AFA)
  static let primaryButton = Color(red: 0.20, green: 0.16, blue: 0.27)
  static let border = ink.opacity(0.08)
}

struct BattleButtonStyle: ButtonStyle {
  var secondary = false
  @Environment(\.isEnabled) private var enabled
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(.subheadline, design: .rounded, weight: .bold))
      .frame(maxWidth: .infinity).padding(.vertical, 17)
      .foregroundStyle(secondary ? BattleTheme.ink : .white)
      .background(
        secondary ? BattleTheme.surface : BattleTheme.primaryButton, in: RoundedRectangle(cornerRadius: 18)
      )
      .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(secondary ? BattleTheme.border : .clear) }
      .opacity(enabled ? 1 : 0.45)
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.98 : 1)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.15), value: configuration.isPressed)
  }
}

struct Eyebrow: View {
  let text: String
  var body: some View {
    Text(text.uppercased()).font(.system(.caption2, design: .rounded, weight: .bold))
      .tracking(1.6).foregroundStyle(BattleTheme.muted)
  }
}

struct ErrorNotice: View {
  let message: String
  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Image(systemName: "exclamationmark.circle").accessibilityHidden(true)
      Text(message).fixedSize(horizontal: false, vertical: true)
    }
      .font(.footnote).foregroundStyle(BattleTheme.ink)
      .padding(16).frame(maxWidth: .infinity, alignment: .leading)
      .background(BattleTheme.peach, in: RoundedRectangle(cornerRadius: 16))
      .accessibilityIdentifier("errorNotice")
  }
}

struct PlayerAvatar: View {
  let name: String
  var color: Color = BattleTheme.lavender
  var avatarId: String? = nil
  var size: CGFloat = 40
  var body: some View {
    AvatarArtwork(id: avatarId ?? "fox")
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}
