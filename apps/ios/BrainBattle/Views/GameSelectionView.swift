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
  var id: String { rawValue }
  var title: String {
    switch self {
    case .mixed: "Mixed Battle"
    case .boxes: "Counting Boxes"
    case .visual: "Visual Memory"
    case .number: "Number Memory"
    case .reaction: "Reaction Time"
    case .odd: "Odd One Out"
    }
  }
  var symbol: String {
    switch self {
    case .mixed: "shuffle"
    case .boxes: "cube.fill"
    case .visual: "square.3.layers.3d"
    case .number: "123.rectangle.fill"
    case .reaction: "bolt.fill"
    case .odd: "square.grid.3x3.fill"
    }
  }
  var color: Color {
    switch self {
    case .boxes, .reaction: BattleTheme.peach
    case .visual, .mixed: BattleTheme.lavender
    case .number: BattleTheme.blue
    case .odd: BattleTheme.mint
    }
  }
  var hint: String {
    switch self {
    case .mixed: "Five games. One leaderboard."
    case .boxes: "Look closely. Count the cubes."
    case .visual: "Remember the pattern."
    case .number: "Remember one more digit."
    case .reaction: "Wait for green. Tap fast."
    case .odd: "Spot the difference. Tap the tile."
    }
  }
}

struct GameArtwork: View {
  let game: BattleGame
  var size: CGFloat = 64
  var body: some View {
    Group {
      if game == .boxes {
        RivalryCubeIllustration().padding(6)
      } else if game == .number {
        Text("123").font(.system(size: size * 0.34, weight: .heavy, design: .rounded))
          .foregroundStyle(BattleTheme.purple)
      } else {
        Image(systemName: game.symbol)
          .font(.system(size: size * 0.46, weight: .semibold))
          .foregroundStyle(game == .reaction ? BattleTheme.orange : BattleTheme.purple)
      }
    }
    .frame(width: size, height: size)
    .background(game.color, in: RoundedRectangle(cornerRadius: size * 0.27))
    .accessibilityHidden(true)
  }
}

struct GameSelectionRow: View {
  let game: BattleGame
  var detail: String? = nil
  var selected: Bool = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 16) {
        GameArtwork(game: game)
        VStack(alignment: .leading, spacing: 5) {
          Text(game.title).font(.system(.headline, design: .rounded, weight: .bold))
          if let detail { Text(detail).font(.caption).foregroundStyle(BattleTheme.muted) }
        }.fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        Image(systemName: selected ? "checkmark.circle.fill" : "chevron.right").font(.subheadline.weight(.semibold))
          .foregroundStyle(BattleTheme.muted)
      }.padding(12).frame(maxWidth: .infinity, minHeight: 88, alignment: .leading)
        .background(BattleTheme.surface.opacity(0.7), in: RoundedRectangle(cornerRadius: 23))
        .overlay { RoundedRectangle(cornerRadius: 23).strokeBorder(BattleTheme.border) }
        .contentShape(RoundedRectangle(cornerRadius: 23))
    }.buttonStyle(.plain).accessibilityIdentifier("game.\(game.rawValue)")
      .accessibilityAddTraits(selected ? .isSelected : []).accessibilityValue(selected ? "Selected" : "")
  }
}

struct GameSelectionView: View {
  @Environment(AppModel.self) private var app
  let mode: PlayIntent
  var body: some View {
    ScrollView {
      GameCatalog(mode: mode).padding(22).frame(maxWidth: 560)
    }.frame(maxWidth: .infinity).background(BattleTheme.paper)
      .navigationTitle(mode.title).navigationBarTitleDisplayMode(.inline)
  }
}

struct GameCatalog: View {
  @Environment(AppModel.self) private var app
  let mode: PlayIntent
  var heading = true
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if heading {
        Text("Choose a game").font(.system(.title, design: .rounded, weight: .bold))
          .tracking(-0.8).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
      }
      ForEach(
        BattleGame.allCases.filter {
          (mode == .live || $0 != .mixed)
        }
      ) { game in
        GameSelectionRow(game: game, detail: game.hint) { select(game) }.disabled(busy || app.busy)
      }
      if busy || app.busy { ProgressView("Preparing your game…").frame(maxWidth: .infinity).padding() }
      if let error { ErrorNotice(message: error) }
      if let error = app.error { ErrorNotice(message: error) }
    }
  }
  private func select(_ game: BattleGame) {
    GameLauncher.select(game, mode: mode, app: app)
  }
}

@MainActor enum GameLauncher {
  static func select(_ game: BattleGame, mode: PlayIntent, app: AppModel) {
    if mode == .live {
      app.path.append(.selectedLiveMenu(game.rawValue))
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
        case .odd: room = try await api.createOddSolo()
        case .boxes: room = try await api.createBoxesSolo()
        case .mixed: return
        }
        app.path.append(.liveRoom(room.code))
      } catch { app.error = error.localizedDescription }
    }
  }
}

struct GameModesView: View {
  @Environment(AppModel.self) private var app
  let game: BattleGame
  var body: some View {
    ScrollView {
      VStack(spacing: 20) {
        GameArtwork(game: game, size: 92)
        Text(game.hint).foregroundStyle(BattleTheme.muted)
        Button("Play with Friends") { GameLauncher.select(game, mode: .live, app: app) }
          .buttonStyle(BattleButtonStyle())
        if game != .mixed {
          Button("Practice Solo") { GameLauncher.select(game, mode: .solo, app: app) }
            .buttonStyle(BattleButtonStyle(secondary: true))
        }
        if let error = app.error { ErrorNotice(message: error) }
      }.padding(22).disabled(app.busy)
    }.background(BattleTheme.paper).navigationTitle(game.title)
  }
}
struct GamesBrowseView: View {
  @Environment(AppModel.self) private var app
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Pick a game to get started.").foregroundStyle(BattleTheme.muted)
      ForEach(BattleGame.allCases) { game in
        GameSelectionRow(game: game, detail: game.hint) { app.path.append(.gameModes(game)) }
      }
    }
  }
}
