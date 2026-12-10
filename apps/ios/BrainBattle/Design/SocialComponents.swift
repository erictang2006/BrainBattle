import SwiftUI

enum BrainBattleTab: String, CaseIterable {
  case home = "Home"
  case games = "Games"
  case friends = "Friends"
  case profile = "Profile"
  var symbol: String {
    switch self {
    case .home: "house.fill"
    case .games: "square.grid.2x2.fill"
    case .friends: "person.2.fill"
    case .profile: "person.crop.circle.fill"
    }
  }
}

struct BrainBattleTabBar: View {
  @Environment(\.battleTheme) private var theme
  @Binding var selection: BrainBattleTab
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    Group {
      if typeSize.isAccessibilitySize {
        VStack(spacing: 0) {
          HStack(spacing: 0) { tabButton(.home); tabButton(.games) }
          HStack(spacing: 0) { tabButton(.friends); tabButton(.profile) }
        }
      } else {
        HStack(spacing: 0) {
          ForEach(BrainBattleTab.allCases, id: \.self) { tabButton($0) }
        }
      }
    }
    .padding(.horizontal, 16).background(theme.paper)
    .overlay(alignment: .top) { Rectangle().fill(theme.ink.opacity(0.07)).frame(height: 1) }
    .sensoryFeedback(.selection, trigger: selection)
  }

  private func tabButton(_ tab: BrainBattleTab) -> some View {
    Button {
      selection = tab
    } label: {
      VStack(spacing: 5) {
        if !typeSize.isAccessibilitySize {
          Image(systemName: tab.symbol).font(.system(size: 19, weight: .semibold))
            .foregroundStyle(selection == tab ? theme.printInk : theme.muted)
            .frame(height: 23).accessibilityHidden(true)
        }
        Text(tab.rawValue).font(.system(.caption, design: .rounded, weight: .bold))
          .multilineTextAlignment(.center)
      }
      .foregroundStyle(selection == tab && typeSize.isAccessibilitySize ? theme.printInk :
        selection == tab ? theme.ink : theme.muted)
      .frame(maxWidth: .infinity, minHeight: 44).padding(.vertical, 7)
      .background {
        if selection == tab {
          if typeSize.isAccessibilitySize {
            Capsule().fill(theme.accent)
          } else {
            Capsule().fill(theme.accent).frame(width: 48, height: 30).offset(y: -9)
          }
        }
      }.contentShape(Rectangle())
    }
    .buttonStyle(.plain).accessibilityIdentifier("tab.\(tab.rawValue.lowercased())")
    .accessibilityAddTraits(selection == tab ? [.isSelected] : [])
  }
}

struct FeaturedRivalryCard: View {
  @Environment(AppModel.self) private var app
  @Environment(\.battleTheme) private var theme
  @Environment(\.dynamicTypeSize) private var typeSize
  let playerName: String
  let rivalry: FeaturedRivalry?
  let busy: Bool
  let challenge: () -> Void
  let rematch: () -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack(spacing: 6) {
        Image(systemName: "sparkles")
        Text(rivalry == nil ? "A LITTLE FRIENDLY COMPETITION" : "RECENT RIVALRY").tracking(1.3)
      }
      .font(.system(.caption2, design: .rounded, weight: .bold)).foregroundStyle(theme.muted)
      if let rivalry {
        let rivalsLayout =
          typeSize.isAccessibilitySize
          ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 8))
        rivalsLayout {
          rival(name: playerName, avatarId: app.profile?.avatarId, owner: app.profile?.id, wins: rivalry.wins, color: theme.peach)
          BattleCubeIllustration().frame(width: 80, height: 80).accessibilityHidden(true)
          rival(name: rivalry.opponent.name, avatarId: rivalry.opponent.avatarId, owner: rivalry.opponent.id,
            context: PhotoAvatarContext(kind: "match", id: rivalry.lastMatchID), wins: rivalry.losses, color: theme.blue)
        }
        Text(rivalry.message).font(.system(.title3, design: .rounded, weight: .bold))
          .fixedSize(horizontal: false, vertical: true)
        Text(
          "Recent head-to-head · \(rivalry.draws) \(rivalry.draws == 1 ? "draw" : "draws")"
        )
        .font(.caption).foregroundStyle(theme.muted)
        Button(action: rematch) {
          Label(busy ? "Creating…" : "Rematch", systemImage: "arrow.counterclockwise")
        }.buttonStyle(BattleButtonStyle()).disabled(busy).accessibilityIdentifier("rivalryRematch")
      } else {
        let introLayout =
          typeSize.isAccessibilitySize
          ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
          : AnyLayout(HStackLayout(spacing: 12))
        introLayout {
          VStack(alignment: .leading, spacing: 10) {
            Text("Every rivalry\nstarts somewhere.")
              .font(.system(.title2, design: .rounded, weight: .bold)).tracking(-0.6)
              .fixedSize(horizontal: false, vertical: true)
            Text("Challenge a friend and start your first brain battle!")
              .font(.subheadline).foregroundStyle(theme.muted)
              .fixedSize(horizontal: false, vertical: true)
          }
          BattleCubeIllustration().frame(width: 80, height: 96).accessibilityHidden(true)
        }
        Button(action: challenge) { Text(busy ? "Creating…" : "Challenge a Friend") }
          .buttonStyle(BattleButtonStyle()).disabled(busy).accessibilityIdentifier(
            "featuredChallenge")
      }
    }
    .padding(22).frame(maxWidth: .infinity, alignment: .leading)
    .background(theme.lavender, in: RoundedRectangle(cornerRadius: 24))
    .accessibilityElement(children: .contain).accessibilityIdentifier("featuredRivalry")
  }
  private func rival(name: String, avatarId: String? = nil, owner: String?, context: PhotoAvatarContext? = nil, wins: Int, color: Color) -> some View {
    VStack(spacing: 7) {
      PlayerAvatar(name: name, color: color, avatarId: avatarId, size: 48, photoOwner: owner, photoContext: context)
        .overlay { Circle().stroke(.white.opacity(0.8), lineWidth: 3) }
      Text(name).font(.system(.subheadline, design: .rounded, weight: .bold))
        .lineLimit(2).multilineTextAlignment(.center)
      Text("\(wins) \(wins == 1 ? "win" : "wins")").font(.caption).foregroundStyle(
        theme.muted)
    }.frame(maxWidth: .infinity)
  }
}

struct PendingChallengeCard: View {
  @Environment(\.battleTheme) private var theme
  @Environment(\.dynamicTypeSize) private var typeSize
  let battle: HomeBattle
  let play: () -> Void
  var body: some View {
    let layout =
      typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
      : AnyLayout(HStackLayout(spacing: 12))
    layout {
      HStack(spacing: 12) {
        PlayerAvatar(name: battle.opponent?.name ?? "You", color: theme.blue, avatarId: battle.opponent?.avatarId,
          photoOwner: battle.opponent?.id, photoContext: PhotoAvatarContext(kind: "match", id: battle.id))
        VStack(alignment: .leading, spacing: 4) {
          Text(battle.opponent?.name ?? "Your challenge")
            .font(.system(.subheadline, design: .rounded, weight: .bold)).lineLimit(2)
          Text("Counting Boxes · \(battle.roundCount) rounds").font(.caption).foregroundStyle(
            theme.muted)
        }
      }
      if !typeSize.isAccessibilitySize { Spacer(minLength: 2) }
      Button(action: play) {
        Text("Play").font(.system(.subheadline, design: .rounded, weight: .bold))
          .padding(.horizontal, 20).frame(minHeight: 44).background(
            theme.peach, in: Capsule())
      }.buttonStyle(.plain)
        .accessibilityLabel("Play challenge with \(battle.opponent?.name ?? "your friend")")
        .accessibilityIdentifier("pending.\(battle.id)")
    }.padding(16).background(theme.surface, in: RoundedRectangle(cornerRadius: 20))
  }
}

struct BattleActionCard: View {
  @Environment(\.battleTheme) private var theme
  let title: String
  let subtitle: String
  let icon: String
  let color: Color
  var comingSoon = false
  var busy = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      VStack(alignment: .leading, spacing: 12) {
        HStack {
          Image(systemName: icon).font(.system(size: 23, weight: .medium))
          Spacer(minLength: 0)
          if !comingSoon { Image(systemName: "arrow.up.right").font(.caption.bold()) }
        }.frame(minHeight: 28)
        VStack(alignment: .leading, spacing: 7) {
          Text(title).font(.system(.headline, design: .rounded, weight: .bold))
            .fixedSize(horizontal: false, vertical: true)
          Text(subtitle).font(.caption).foregroundStyle(theme.muted)
            .fixedSize(horizontal: false, vertical: true)
        }
        if comingSoon {
          Text("Coming Soon").font(.system(.caption2, design: .rounded, weight: .bold))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(theme.surface.opacity(0.6), in: Capsule())
        }
      }.padding(18).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(color, in: RoundedRectangle(cornerRadius: 22))
    }.buttonStyle(.plain).disabled(busy)
  }
}

struct RecentBattleRow: View {
  @Environment(\.battleTheme) private var theme
  @Environment(\.dynamicTypeSize) private var typeSize
  let battle: HomeBattle
  let open: () -> Void
  private var badgeColor: Color {
    switch battle.outcome {
    case .victory: theme.mint
    case .defeat: theme.pink
    default: theme.lavender
    }
  }
  var body: some View {
    Button(action: open) {
      let layout =
        typeSize.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
        : AnyLayout(HStackLayout(spacing: 12))
      layout {
        HStack(spacing: 12) {
          PlayerAvatar(name: battle.opponent?.name ?? "You", color: theme.blue, avatarId: battle.opponent?.avatarId,
          photoOwner: battle.opponent?.id, photoContext: PhotoAvatarContext(kind: "match", id: battle.id))
          VStack(alignment: .leading, spacing: 4) {
            Text(battle.mode == .solo ? "Solo practice" : battle.opponent?.name ?? "Your friend")
              .font(.system(.subheadline, design: .rounded, weight: .bold)).lineLimit(2)
            Text("Counting Boxes · \(battle.roundCount) rounds").font(.caption).foregroundStyle(
              theme.muted)
          }
        }
        if !typeSize.isAccessibilitySize { Spacer(minLength: 2) }
        HStack(spacing: 8) {
          Text(battle.outcome?.title ?? "Completed")
            .font(.system(.caption2, design: .rounded, weight: .bold))
            .padding(.horizontal, 10).padding(.vertical, 7).background(badgeColor, in: Capsule())
          Image(systemName: "chevron.right").font(.caption2.bold()).foregroundStyle(
            theme.muted)
        }
      }.padding(.vertical, 14).contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityIdentifier("recentBattle.\(battle.id)")
  }
}

/// Flat artwork for navigation, invitations and results.
struct BattleIllustration: View {
  @Environment(\.battleTheme) private var theme
  enum Motif {
    case game(BattleGame)
    case faceOff
    case celebration
  }

  var motif: Motif

  var body: some View {
    Canvas { context, size in
      let height: CGFloat = switch motif {
      case .faceOff: 106
      case .celebration, .game: 76
      }
      let scale = min(size.width / 120, size.height / height)
      var canvas = context
      canvas.translateBy(x: (size.width - 120 * scale) / 2, y: (size.height - height * scale) / 2)
      canvas.scaleBy(x: scale, y: scale)
      let artwork = Artwork(context: canvas, theme: theme)
      switch motif {
      case .game(let game): artwork.game(game)
      case .faceOff:
        if theme.isGameNight { artwork.tabletopGathering() } else { artwork.faceOff() }
      case .celebration:
        if theme.isGameNight { artwork.tabletopCelebration() } else { artwork.celebration() }
      }
    }
    .accessibilityHidden(true)
  }

  private struct Artwork {
    let context: GraphicsContext
    let theme: BattleTheme

    func game(_ game: BattleGame) {
      if theme.isGameNight {
        tabletopGame(game)
        return
      }
      switch game {
      case .visual:
        for row in 0..<3 {
          for column in 0..<4 {
            let active = [1, 4, 6, 9, 10].contains(row * 4 + column)
            tile(23 + CGFloat(column) * 19, 11 + CGFloat(row) * 19, side: 15,
              fill: active ? theme.printInk : theme.onHero)
          }
        }
        sparkle(105, 19, radius: 8, fill: theme.accent)
      case .reaction:
        line([(23, 29), (42, 29)])
        line([(13, 40), (34, 40)])
        line([(21, 51), (38, 51)])
        bolt(41, 5, fill: theme.onHero)
        eyes(63, 33)
        sparkle(104, 26, radius: 7, fill: theme.oddGame)
      case .number:
        tile(21, 13, side: 49, fill: theme.onHero, width: 74, radius: 10)
        tile(16, 18, side: 49, fill: theme.numberGame, width: 74, radius: 10)
        context.draw(
          Text("123").font(.system(size: 32, weight: .heavy, design: .monospaced))
            .foregroundStyle(theme.printInk),
          at: CGPoint(x: 53, y: 42)
        )
        sparkle(105, 21, radius: 10, fill: theme.accent)
      case .boxes:
        cube(39, 49, scale: 0.82, fill: theme.cubesGame)
        cube(78, 49, scale: 0.82, fill: theme.cubesGame)
        cube(59, 26, scale: 0.88, fill: theme.cubesGame)
        sparkle(101, 19, radius: 8, fill: theme.onHero)
      case .objectMemory:
        ObjectMemoryArtwork.draw(MemoryObject(category: .robot, color: 0, detail: 1, artworkVersion: 2),
          in: context, origin: CGPoint(x: 13, y: 7), size: 56)
        ObjectMemoryArtwork.draw(MemoryObject(category: .camera, color: 1, detail: 2, artworkVersion: 2),
          in: context, origin: CGPoint(x: 51, y: 17), size: 56)
      case .quickMath:
        bolt(46, 4, fill: theme.accent)
        mathMark("+", x: 33, y: 32, fill: theme.onHero)
        mathMark("×", x: 81, y: 47, fill: theme.numberGame)
      case .odd:
        for row in 0..<2 {
          for column in 0..<3 {
            let x = 31 + CGFloat(column) * 29
            let y = 23 + CGFloat(row) * 30
            if row == 0 && column == 2 {
              sparkle(x, y, radius: 12, fill: theme.accent)
            } else {
              circle(x, y, radius: 10, fill: theme.onHero)
            }
          }
        }
      case .mixed:
        cube(32, 45, scale: 0.95, fill: theme.cubesGame)
        circle(73, 33, radius: 23, fill: theme.numberGame)
        eyes(73, 31)
        line([(69, 40), (73, 42), (77, 40)])
        sparkle(99, 54, radius: 15, fill: theme.accent)
        sparkle(40, 13, radius: 6, fill: theme.onHero)
      }
    }

    private func tabletopGame(_ game: BattleGame) {
      switch game {
      case .visual:
        for row in 0..<3 {
          for column in 0..<4 {
            let x = 23 + CGFloat(column) * 19
            let y = 11 + CGFloat(row) * 19
            let patterned = [1, 4, 6, 9, 10].contains(row * 4 + column)
            tile(x, y, side: 16, fill: patterned ? theme.hero : theme.onHero, radius: 3)
            if patterned { sparkle(x + 8, y + 8, radius: 4, fill: theme.accent) }
          }
        }
      case .reaction:
        bolt(31, 8, fill: theme.cubesGame)
        bolt(29, 4, fill: theme.hero)
        line([(12, 32), (31, 32)])
        line([(15, 43), (26, 43)])
        sparkle(100, 25, radius: 8, fill: theme.onHero)
      case .number:
        let back = rotated(x: 75, y: 38, degrees: 14)
        back.tile(-20, -27, side: 54, fill: theme.visualGame, width: 40, radius: 5)
        numberedCard("23", x: 49, y: 37, degrees: -10, fill: theme.onHero)
      case .boxes:
        cube(36, 47, scale: 0.9, fill: theme.cubesGame)
        cube(80, 47, scale: 0.9, fill: theme.cubesGame)
        cube(57, 24, scale: 0.94, fill: theme.accent)
        line([(27, 54), (33, 57)])
        line([(87, 47), (92, 44)])
      case .objectMemory:
        let first = rotated(x: 45, y: 38, degrees: -12)
        ObjectMemoryArtwork.draw(MemoryObject(category: .plant, color: 0, detail: 3, artworkVersion: 2),
          in: first.context, origin: CGPoint(x: -27, y: -27), size: 54)
        let second = rotated(x: 76, y: 40, degrees: 10)
        ObjectMemoryArtwork.draw(MemoryObject(category: .camera, color: 3, detail: 0, artworkVersion: 2),
          in: second.context, origin: CGPoint(x: -27, y: -27), size: 54)
      case .quickMath:
        numberedCard("7", x: 43, y: 36, degrees: -13, fill: theme.onHero)
        numberedCard("×", x: 77, y: 42, degrees: 14, fill: theme.accent)
        sparkle(98, 13, radius: 7, fill: theme.visualGame)
      case .odd:
        for row in 0..<2 {
          for column in 0..<3 {
            let x = 31 + CGFloat(column) * 29
            let y = 23 + CGFloat(row) * 29
            if row == 1 && column == 1 {
              polygon([(x, y - 12), (x + 12, y), (x, y + 12), (x - 12, y)], fill: theme.cubesGame)
            } else {
              circle(x, y, radius: 10, fill: theme.onHero)
              circle(x, y, radius: 6, fill: theme.visualGame)
            }
          }
        }
      case .mixed:
        numberedCard("7", x: 43, y: 36, degrees: -16, fill: theme.onHero)
        die(x: 76, y: 46, degrees: 12, fill: theme.cubesGame)
        sparkle(95, 17, radius: 8, fill: theme.accent)
      }
    }

    func tabletopGathering() {
      let back = rotated(x: 72, y: 43, degrees: 15)
      back.tile(-25, -30, side: 60, fill: theme.visualGame, width: 50, radius: 7)
      back.tile(-20, -25, side: 50, fill: theme.numberGame, width: 40, radius: 4)
      numberedCard("7", x: 47, y: 45, degrees: -13, fill: theme.onHero)
      die(x: 80, y: 77, degrees: 12, fill: theme.accent)
      sparkle(19, 75, radius: 9, fill: theme.cubesGame)
      sparkle(103, 29, radius: 7, fill: theme.onHero)
    }

    func tabletopCelebration() {
      circle(59, 39, radius: 29, fill: theme.visualGame)
      line([(45, 24), (36, 24), (37, 35), (47, 40)])
      line([(73, 24), (82, 24), (81, 35), (71, 40)])
      line([(59, 45), (59, 57)])
      tile(47, 56, side: 6, fill: theme.accent, width: 24, radius: 2)
      polygon([(44, 18), (74, 18), (72, 36), (66, 44), (59, 48), (52, 44), (46, 36)], fill: theme.accent)
      sparkle(59, 31, radius: 8, fill: theme.onHero)
      sparkle(18, 33, radius: 8, fill: theme.terracotta)
      sparkle(100, 47, radius: 10, fill: theme.numberGame)
    }

    private func mathMark(_ mark: String, x: CGFloat, y: CGFloat, fill: Color) {
      circle(x, y, radius: 16, fill: fill)
      context.draw(
        Text(mark).font(.system(size: 22, weight: .heavy, design: .monospaced))
          .foregroundStyle(theme.printInk), at: CGPoint(x: x, y: y)
      )
    }

    private func numberedCard(_ number: String, x: CGFloat, y: CGFloat, degrees: Double, fill: Color) {
      let card = rotated(x: x, y: y, degrees: degrees)
      card.tile(-22, -28, side: 56, fill: fill, width: 44, radius: 6)
      card.tile(-17, -23, side: 46, fill: fill, width: 34, radius: 3)
      card.context.draw(
        Text(number).font(.system(size: 23, weight: .heavy, design: .serif))
          .foregroundStyle(theme.printInk),
        at: .zero
      )
    }

    private func die(x: CGFloat, y: CGFloat, degrees: Double, fill: Color) {
      let die = rotated(x: x, y: y, degrees: degrees)
      die.tile(-20, -18, side: 36, fill: theme.cubesGame, width: 39, radius: 7)
      die.tile(-20, -21, side: 36, fill: fill, width: 39, radius: 7)
      let pips: [(CGFloat, CGFloat)] = [(-10, -12), (0, -3), (10, 6)]
      for (x, y) in pips {
        die.circle(x, y, radius: 2, fill: theme.printInk)
      }
    }

    private func rotated(x: CGFloat, y: CGFloat, degrees: Double) -> Artwork {
      var piece = context
      piece.translateBy(x: x, y: y)
      piece.rotate(by: .degrees(degrees))
      return Artwork(context: piece, theme: theme)
    }

    func faceOff() {
      line([(5, 68), (22, 65)], color: theme.onHero)
      line([(6, 77), (17, 75)], color: theme.onHero)
      line([(95, 37), (115, 33)], color: theme.onHero)
      line([(102, 45), (115, 42)], color: theme.onHero)
      circle(77, 42, radius: 30, fill: theme.numberGame)
      eyes(78, 40)
      line([(72, 50), (82, 49)])
      cube(44, 72, scale: 1.16, fill: theme.accent)
      eyes(48, 74)
      line([(44, 82), (48, 84), (53, 82)])
      sparkle(22, 24, radius: 13, fill: theme.oddGame)
      sparkle(100, 80, radius: 11, fill: theme.onHero)
    }

    func celebration() {
      circle(60, 38, radius: 26, fill: theme.accent)
      sparkle(60, 38, radius: 21, fill: theme.oddGame)
      eyes(60, 36)
      line([(56, 42), (60, 44), (64, 42)])
      sparkle(19, 25, radius: 10, fill: theme.numberGame)
      sparkle(101, 52, radius: 11, fill: theme.cubesGame)
      line([(91, 20), (99, 13)], color: theme.onHero)
      line([(22, 57), (30, 62)], color: theme.onHero)
    }

    private func cube(_ x: CGFloat, _ y: CGFloat, scale: CGFloat, fill: Color) {
      func face(_ points: [(CGFloat, CGFloat)], _ color: Color) {
        polygon(points.map { (x + $0.0 * scale, y + $0.1 * scale) }, fill: color)
      }
      face([(-23, -9), (0, -20), (23, -9), (0, 3)], theme.onHero)
      face([(-23, -9), (0, 3), (0, 24), (-23, 12)], fill)
      face([(0, 3), (23, -9), (23, 12), (0, 24)], fill)
    }

    private func bolt(_ x: CGFloat, _ y: CGFloat, fill: Color) {
      let points: [(CGFloat, CGFloat)] = [(24, 0), (50, 0), (37, 24), (57, 24), (18, 67), (25, 39), (0, 39)]
      polygon(points.map { (x + $0.0, y + $0.1) }, fill: fill)
    }

    private func sparkle(_ x: CGFloat, _ y: CGFloat, radius: CGFloat, fill: Color) {
      let inset = radius * 0.26
      polygon(
        [(x, y - radius), (x + inset, y - inset), (x + radius, y), (x + inset, y + inset),
         (x, y + radius), (x - inset, y + inset), (x - radius, y), (x - inset, y - inset)],
        fill: fill
      )
    }

    private func eyes(_ x: CGFloat, _ y: CGFloat) {
      for offset: CGFloat in [-4, 4] {
        let eye = Path(ellipseIn: CGRect(x: x + offset - 1.4, y: y - 2.5, width: 2.8, height: 5))
        context.fill(eye, with: .color(theme.printInk))
      }
    }

    private func circle(_ x: CGFloat, _ y: CGFloat, radius: CGFloat, fill: Color) {
      paint(Path(ellipseIn: CGRect(x: x - radius, y: y - radius, width: 2 * radius, height: 2 * radius)), fill: fill)
    }

    private func tile(_ x: CGFloat, _ y: CGFloat, side: CGFloat, fill: Color, width: CGFloat? = nil, radius: CGFloat = 4) {
      paint(Path(roundedRect: CGRect(x: x, y: y, width: width ?? side, height: side), cornerRadius: radius), fill: fill)
    }

    private func polygon(_ points: [(CGFloat, CGFloat)], fill: Color) {
      let path = Path { path in
        path.addLines(points.map { CGPoint(x: $0.0, y: $0.1) })
        path.closeSubpath()
      }
      paint(path, fill: fill)
    }

    private func line(_ points: [(CGFloat, CGFloat)], color: Color? = nil) {
      let path = Path { $0.addLines(points.map { CGPoint(x: $0.0, y: $0.1) }) }
      context.stroke(path, with: .color(color ?? theme.printInk), style: StrokeStyle(lineWidth: theme.illustrationStroke, lineCap: .round, lineJoin: .round))
    }

    private func paint(_ path: Path, fill: Color) {
      context.fill(path, with: .color(fill))
      context.stroke(path, with: .color(theme.printInk), style: StrokeStyle(lineWidth: theme.illustrationStroke, lineCap: .round, lineJoin: .round))
    }
  }
}

struct BattleCubeIllustration: View {
  var body: some View {
    BattleIllustration(motif: .game(.boxes))
  }
}
