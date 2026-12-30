import SwiftUI

enum PlayIntent: String, CaseIterable, Hashable {
  case solo, live
  var title: String {
    switch self {
    case .solo: "Practice Solo"
    case .live: "Play with Friends"
    }
  }
}

enum BattleGame: String, CaseIterable, Identifiable, Hashable {
  case mixed = "mixed-battle"
  case boxes = "counting-boxes"
  case visual = "visual-memory"
  case number = "number-memory"
  case reaction = "reaction-time"
  case odd = "odd-one-out"
  case quickMath = "quick-math"
  case objectMemory = "object-memory"
  var id: String { rawValue }
  var title: String {
    switch self {
    case .mixed: "Mixed Battle"
    case .boxes: "Counting Boxes"
    case .visual: "Visual Memory"
    case .number: "Number Memory"
    case .reaction: "Reaction Time"
    case .odd: "Odd One Out"
    case .quickMath: "Quick Math"
    case .objectMemory: "Object Memory"
    }
  }
  func available(in experience: Int?) -> Bool {
    switch self {
    case .quickMath: (experience ?? 0) >= LiveExperience.quickMath
    case .objectMemory: (experience ?? 0) >= LiveExperience.objectMemory
    default: true
    }
  }
  var hint: String {
    switch self {
    case .mixed: "A series of games. One leaderboard."
    case .boxes: "Look closely. Count the cubes."
    case .visual: "Remember the pattern."
    case .number: "Remember one more digit."
    case .reaction: "Wait for green. Tap fast."
    case .odd: "Spot the difference. Tap the tile."
    case .quickMath: "Solve as many problems as you can in 30 seconds."
    case .objectMemory: "Remember the details. Spot what you’ve seen before."
    }
  }
}

struct GameArtwork: View {
  @Environment(\.battleTheme) private var theme
  let game: BattleGame
  var size: CGFloat = 64
  var body: some View {
    BattleIllustration(motif: .game(game))
      .padding(size * 0.06)
      .frame(width: size, height: size)
      .battleCard(theme.gameColor(game), radius: size * 0.24)
  }
}

struct GameSelectionRow: View {
  @Environment(\.battleTheme) private var theme
  let game: BattleGame
  var detail: String? = nil
  var selected: Bool = false
  var identifier: String?
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 16) {
        GameArtwork(game: game)
        VStack(alignment: .leading, spacing: 5) {
          Text(game.title).font(theme.display(.headline))
          if let detail { Text(detail).font(.caption).foregroundStyle(theme.muted) }
        }.fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        Image(systemName: selected ? "checkmark.circle.fill" : "chevron.right").font(.subheadline.weight(.semibold))
          .foregroundStyle(theme.muted).accessibilityHidden(true)
      }.padding(10).frame(maxWidth: .infinity, minHeight: 76, alignment: .leading)
        .battleCard(theme.surface, radius: theme.controlRadius)
        .contentShape(RoundedRectangle(cornerRadius: theme.controlRadius))
    }.buttonStyle(.plain).accessibilityIdentifier(identifier ?? "game.\(game.rawValue)")
      .accessibilityAddTraits(selected ? .isSelected : []).accessibilityValue(selected ? "Selected" : "")
  }
}

struct GameSelectionGrid: View {
  @Environment(\.battleTheme) private var theme
  @Environment(\.dynamicTypeSize) private var typeSize
  var games = BattleGame.allCases
  var selected: BattleGame?
  var identifierPrefix = "game"
  let select: (BattleGame) -> Void

  var body: some View {
    if typeSize >= .xxLarge {
      VStack(spacing: 10) {
        ForEach(games) { game in
          GameSelectionRow(game: game, detail: game.hint, selected: game == selected, identifier: identifier(game)) {
            SoundEffects.shared.menu()
            select(game)
          }
        }
      }
    } else {
      LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) {
        ForEach(games) { game in
          card(game)
        }
      }
    }
  }

  private func identifier(_ game: BattleGame) -> String {
    "\(identifierPrefix).\(game.rawValue)"
  }

  private func card(_ game: BattleGame) -> some View {
    let isSelected = selected == game
    return Button { SoundEffects.shared.menu(); select(game) } label: {
      VStack(alignment: .leading, spacing: 6) {
        BattleIllustration(motif: .game(game))
          .frame(height: 72)
          .frame(maxWidth: .infinity)
          .overlay(alignment: .topTrailing) {
            Image(systemName: isSelected ? "checkmark.circle.fill" : "arrow.up.right")
              .font(.footnote.weight(.bold)).accessibilityHidden(true)
          }
        Text(game.title)
          .font(theme.display(.headline))
          .fixedSize(horizontal: false, vertical: true)
        Text(game.hint)
          .font(.subheadline)
          .fixedSize(horizontal: false, vertical: true)
      }
      .padding(12)
      .frame(maxWidth: .infinity, minHeight: 164, alignment: .topLeading)
      .foregroundStyle(theme.gameInk(game))
      .battleCard(theme.gameColor(game), radius: theme.controlRadius)
      .overlay {
        if isSelected {
          RoundedRectangle(cornerRadius: theme.controlRadius)
            .strokeBorder(theme.gameInk(game), lineWidth: 2)
        }
      }
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(identifier(game))
    .accessibilityAddTraits(isSelected ? .isSelected : [])
  }
}

struct GameSelectionView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  let mode: PlayIntent
  var body: some View {
    ScrollView {
      GameCatalog(mode: mode).padding(theme.pageInset).frame(maxWidth: theme.contentWidth)
    }.frame(maxWidth: .infinity).background(theme.paper)
      .navigationTitle(mode.title).navigationBarTitleDisplayMode(.inline)
  }
}

struct GameCatalog: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  let mode: PlayIntent
  var heading = true
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if heading {
        Text("Choose a game").font(theme.display()).tracking(-0.8)
          .accessibilityAddTraits(.isHeader)
      }
      GameSelectionGrid(games: BattleGame.allCases.filter { mode == .live || $0 != .mixed }) { game in
        GameLauncher.select(game, mode: mode, app: app)
      }.disabled(app.busy)
      if app.busy { ProgressView("Preparing your game…").frame(maxWidth: .infinity).padding() }
      if let error = app.error { ErrorNotice(message: error) }
    }
  }
}

@MainActor enum GameLauncher {
  static func select(_ game: BattleGame, mode: PlayIntent, app: AppModel) {
    if mode == .live {
      app.path.append(.selectedLiveMenu(game.rawValue))
      return
    }
    if game == .odd {
      app.path.append(.oddSoloSetup)
      return
    }
    guard !app.busy else { return }
    app.busy = true
    app.error = nil
    Task {
      defer { app.busy = false }
      do {
        let api = APIClient(baseURL: app.configuration.apiURL)
        let room: LiveSnapshot
        switch game {
        case .visual: room = try await api.createMemorySolo()
        case .number: room = try await api.createNumberSolo()
        case .reaction: room = try await api.createReactionSolo()
        case .odd: return
        case .quickMath: room = try await api.createQuickMathSolo()
        case .objectMemory: room = try await api.createObjectMemorySolo()
        case .boxes: room = try await api.createBoxesSolo()
        case .mixed: return
        }
        app.path.append(.liveRoom(room.code, solo: true))
      } catch { app.error = error.localizedDescription }
    }
  }
}

struct GameModesView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  let game: BattleGame
  var body: some View {
    ScrollView {
      VStack(spacing: 16) {
        VStack(alignment: .leading, spacing: 8) {
          BattleIllustration(motif: .game(game)).frame(height: 104)
          Text(game.title).font(theme.display()).accessibilityAddTraits(.isHeader)
          Text(game.hint).font(.subheadline)
        }
        .foregroundStyle(theme.gameInk(game)).padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .battleCard(theme.gameColor(game), radius: theme.panelRadius)
        if game == .quickMath { QuickMathInstructions() }
        if game == .objectMemory { ObjectMemoryInstructions() }
        Button("Play with Friends") { SoundEffects.shared.menu(); GameLauncher.select(game, mode: .live, app: app) }
          .buttonStyle(BattleButtonStyle())
        if game != .mixed {
          Button("Practice Solo") { SoundEffects.shared.menu(); GameLauncher.select(game, mode: .solo, app: app) }
            .buttonStyle(BattleButtonStyle(secondary: true))
        }
        if let error = app.error { ErrorNotice(message: error) }
      }.padding(theme.pageInset).frame(maxWidth: theme.contentWidth).disabled(app.busy)
    }.frame(maxWidth: .infinity).background(theme.paper).navigationTitle(game.title)
      .navigationBarTitleDisplayMode(.inline)
  }
}
struct GamesBrowseView: View {
  @Environment(AppModel.self) private var app
  var body: some View {
    GameSelectionGrid { game in
      app.path.append(.gameModes(game))
    }
  }
}
