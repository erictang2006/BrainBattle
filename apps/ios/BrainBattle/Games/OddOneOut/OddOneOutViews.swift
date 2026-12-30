import SwiftUI

struct OddRoundPicker: View {
  static let values = [5, 10, 15, 20]
  @Binding var rounds: Int

  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      Text("Number of rounds").font(.subheadline)
      Picker("Number of rounds", selection: $rounds) {
        ForEach(Self.values, id: \.self) { value in
          Text(String(value)).tag(value).accessibilityLabel("\(value) rounds")
        }
      }.pickerStyle(.segmented).accessibilityIdentifier("oddRoundCount")
    }
  }
}

struct OddOneOutMenuView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @State private var history: OddHistory?
  @State private var error: String?
  @State private var busy = false
  var soloOnly = false
  @AppStorage("oddSoloRoundCount") private var rounds = 10
  private var validRounds: Int { OddRoundPicker.values.contains(rounds) ? rounds : 10 }
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        GameArtwork(game: .odd, size: 88)
        Text("Odd One Out").font(.system(.largeTitle, design: theme.displayDesign, weight: .bold))
        Text(
          "Find the different tile before time runs out."
        )
        .foregroundStyle(theme.muted)
        OddRoundPicker(rounds: Binding(get: { validRounds }, set: { rounds = $0 }))
          .disabled(busy)
        Button("Start Solo Practice") {
          SoundEffects.shared.menu()
          busy = true
          Task {
            defer { busy = false }
            do {
              let room = try await APIClient(baseURL: app.configuration.apiURL).createOddSolo(roundCount: validRounds)
              app.path.append(.liveRoom(room.code, solo: true))
            } catch { self.error = error.localizedDescription }
          }
        }.buttonStyle(BattleButtonStyle()).disabled(busy).accessibilityIdentifier("oddSolo")
        if !soloOnly {
          Button("Play with Friends") { SoundEffects.shared.menu(); app.path.append(.oddLiveMenu) }
            .buttonStyle(BattleButtonStyle(secondary: true))
        }
        if let history {
          if let best = history.bestScoresByRounds?[validRounds] {
            Label("Solo best · \(best.formatted()) points in \(validRounds) rounds",
              systemImage: "trophy").font(.subheadline)
          }
          ForEach(soloOnly ? [] : history.games) { game in
            Button {
              app.path.append(.liveRoom(game.code, solo: game.mode == "solo"))
            } label: {
              HStack {
                VStack(alignment: .leading, spacing: 5) {
                  Text((game.mode == "solo" ? "Solo" : "Friends") + (game.roundCount.map { " · \($0) rounds" } ?? ""))
                    .font(.headline)
                  Text("Level \(game.level) · \(game.correct) correct · \(game.score) points").font(
                    .caption)
                  Text(Date(timeIntervalSince1970: game.updatedAt / 1000), style: .date).font(
                    .caption)
                }
                Spacer()
                Text(game.completed ? "Results" : "Resume").font(.caption.bold())
              }.padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius: 20))
            }.buttonStyle(.plain)
          }
        }
        if let error { ErrorNotice(message: error) }
      }.padding(22).frame(maxWidth: 560)
    }.frame(maxWidth: .infinity).background(theme.paper).navigationTitle("Odd One Out")
      .task {
        do { history = try await APIClient(baseURL: app.configuration.apiURL).oddHistory() } catch {
          self.error = error.localizedDescription
        }
      }
  }
}

struct OddOneOutRoomContent: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Bindable var model: LiveRoomModel
  let room: LiveSnapshot
  let active: Bool
  @State private var history: OddHistory?
  var body: some View {
    if let game = room.odd, let player = model.oddPlayer {
      VStack(alignment: .leading, spacing: 20) {
        if room.status == "completed" && model.oddShowingResults {
          results(game, player: player)
        } else if let clock = model.clock {
          TimelineView(.animation(minimumInterval: 0.05)) { _ in
            board(game, player: player, now: clock.milliseconds())
          }
          if room.status == "completed" {
            Button("View Results") { model.oddShowingResults = true }
              .buttonStyle(BattleButtonStyle()).accessibilityIdentifier("oddViewResults")
          }
        }
        if room.mode != "solo" && !(room.status == "completed" && model.oddShowingResults) { rankings }
        if model.oddPending != nil, !model.oddSending {
          Button("Retry Saving") { Task { await model.flushOdd() } }.buttonStyle(
            BattleButtonStyle(secondary: true))
        }
      }.task(id: room.status) {
        if room.status == "completed" { history = try? await model.api.oddHistory() }
      }
    }
  }
  private func board(_ game: OddGame, player: OddPlayer, now: Double) -> some View {
    let mine = game.reveal?.results.first { $0.playerId == model.playerID }
    let locked = game.submitted.contains(model.playerID) || model.oddPending != nil
    let playable =
      active && model.connected && game.canAnswer(playerID: model.playerID, at: now) && !locked
      && room.status == "running"
    return VStack(spacing: 18) {
      HStack(alignment: .top) {
        VStack(alignment: .leading, spacing: 4) {
          Text(room.mode == "solo" && game.roundCount == nil ? "Level \(game.level)"
            : "Round \(game.round) of \(game.roundCount ?? 5)")
            .font(.system(.title2, design: .rounded, weight: .bold)).accessibilityIdentifier(
              "oddLevel")
          Text("\(player.score.formatted()) points · \(player.correct) correct").font(
            .caption.bold())
        }
        Spacer()
        if room.mode == "solo" && game.roundCount == nil {
          Label("\(player.lives)", systemImage: "heart.fill").font(.headline)
            .foregroundStyle(theme.orange).accessibilityLabel(
              "\(player.lives) hearts remaining")
        }
      }
      HStack {
        Text(
          game.reveal != nil
            ? "The odd tile is outlined"
            : locked
              ? "Answer locked"
              : now < game.startsAt ? "Get ready…" : "Tap the one that’s different"
        )
        .font(.headline)
        Spacer(minLength: 8)
        if game.reveal == nil {
          Text(
            "\(max(0, (now < game.startsAt ? game.startsAt : game.deadline) - now) / 1000, specifier: "%.1f")s"
          )
          .font(.headline).monospacedDigit().accessibilityIdentifier("oddTimer")
        }
      }
      ProgressView(
        value: game.reveal != nil
          ? 0 : max(0, min(1, (game.deadline - now) / (game.deadline - game.startsAt)))
      )
      .tint(theme.purple).accessibilityLabel("Time remaining")
      if active, model.connected, let puzzle = game.puzzle, now >= game.startsAt,
        now < game.deadline || game.reveal != nil
      {
        OddPuzzleGrid(
          puzzle: puzzle, answer: game.reveal?.answer,
          selection: mine?.tile ?? model.oddPending?.tile, enabled: playable,
          select: model.selectOdd
        )
        .id(game.round).privacySensitive()
      } else {
        VStack(spacing: 14) {
          Image(
            systemName: !active || !model.connected
              ? "wifi.exclamationmark" : "square.grid.3x3.fill"
          ).font(.system(size: 48))
          Text(
            !active || !model.connected
              ? "Your timer continues while away."
              : now < game.startsAt ? "Find your focus." : "Time’s up. Checking answers…"
          )
          .font(.headline).multilineTextAlignment(.center)
        }.frame(maxWidth: .infinity, minHeight: 240)
      }
      if let mine {
        Label(
          mine.correct
            ? "Correct! +\(mine.score) points · \(String(format:"%.1f",mine.elapsedMs/1000))s"
            : mine.timedOut ? "Time’s up · No points" : "Not quite · No points",
          systemImage: mine.correct ? "checkmark.circle.fill" : "xmark.circle.fill"
        )
        .font(.headline).accessibilityIdentifier("oddFeedback")
        if room.status != "completed" {
          if room.progressionGate == nil, let next=game.nextAt,let clock=model.clock {SharedReviewCountdown(nextAt:next,clock:clock,destination:"Next puzzle")}
        }
        if room.mode != "solo" {
          ForEach(game.reveal?.results ?? []) { result in
            HStack {
              Text(name(result.playerId))
              Spacer()
              Image(systemName: result.correct ? "checkmark.circle" : "xmark.circle")
              Text("+\(result.score)").monospacedDigit()
            }.font(.subheadline)
          }
        }
      } else if locked {
        Label(
          room.mode == "solo"
            ? "Checking your answer…" : "Waiting for everyone. Results stay hidden.",
          systemImage: "lock.fill"
        )
        .font(.subheadline).foregroundStyle(theme.muted)
      }
    }.padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius: 26))
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.16), value: game.round)
      .sensoryFeedback(.success, trigger: mine?.correct == true)
      .sensoryFeedback(.error, trigger: mine?.correct == false)
  }
  private func name(_ id: String) -> String { room.players.first { $0.id == id }?.name ?? "Player" }
  private var resultTitle: String {
    if room.mode == "solo" { return "Sharp eyes!" }
    // Rank comes from the server; equal totals share the win.
    let eligible = room.standings.filter { standing in
      standing.rank == 1
        && room.players.first(where: { $0.id == standing.playerId })?.forfeited == false
    }
    if eligible.count > 1 {
      return eligible.contains{$0.playerId == model.playerID}
        ? "It’s a Draw!" : "\(eligible.count) players tied for first"
    }
    guard let winner = eligible.first else { return "Match Complete" }
    return winner.playerId == model.playerID ? "You Won!" : "\(name(winner.playerId)) Won!"
  }
  private func results(_ game: OddGame, player: OddPlayer) -> some View {
    VStack(alignment: .leading, spacing: 18) {
      ResultHero(title: resultTitle, identifier: "oddGameOver")
      Text("Odd One Out").font(.headline).foregroundStyle(theme.muted)
      if room.mode != "solo" {
        if room.isHeadToHead {
          LiveResultComparison(room: room, playerID: model.playerID)
        } else {
          FinalRankings(room: room) { standing, participant in
            let result = game.players.first { $0.playerId == standing.playerId }
            let average = result?.averageResponseMs.map { String(format: "%.1fs avg", $0 / 1000) } ?? "—"
            RankedResultRow(
              standing: standing,
              player: participant,
              score: "\(standing.totalScore.formatted()) pts",
              detail: result.map { "\($0.correct) correct · \(average)" }
            )
          }
        }
      }
      if !room.isHeadToHead {Text("\(player.score.formatted()) points").font(
        .system(.largeTitle, design: .rounded, weight: .bold)
      )
      .accessibilityIdentifier("oddFinalScore")}
      if let rounds = game.roundCount ?? (room.mode == "solo" ? nil : 5) {
        Text("Odd One Out · \(rounds) rounds").font(.subheadline).foregroundStyle(theme.muted)
      }
      Text("Correct answers · \(player.correct) of \(game.round)").font(.subheadline)
      Text(player.averageResponseMs.map{"Average response time · \(String(format:"%.1f",$0/1000))s"} ?? "Average response time · —")
        .font(.subheadline).accessibilityIdentifier("oddAverageResponse")
      if player.left { Text("Run ended early.").foregroundStyle(theme.muted) }
      if room.mode == "solo", let history,
        let best = (game.roundCount == nil ? history.bestScore : history.bestScoresByRounds?[game.roundCount ?? 0]) {
        Label("Solo best · \(best.formatted()) points", systemImage: "trophy")
          .font(.headline).accessibilityIdentifier("oddPersonalBest")
      }
      ShareLink(
        item: "Brain Battle · Odd One Out\n"
          + room.odd!.players.map {
            "\(name($0.playerId)): \($0.score) points · \($0.correct) correct"
          }.joined(separator: "\n")
      ) {
        Label("Share Results", systemImage: "square.and.arrow.up")
      }.buttonStyle(BattleButtonStyle(secondary: true))
    }
  }
  private var rankings: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(room.status == "completed" ? "Final Rankings" : "Scores").font(.headline)
      ForEach(
        room.standings.sorted { $0.rank == $1.rank ? $0.playerId < $1.playerId : $0.rank < $1.rank }
      ) { standing in
        HStack {
          Text("\(standing.rank)").font(.title2.bold()).frame(width: 28)
          PlayerAvatar(name: name(standing.playerId), avatarId: room.players.first { $0.id == standing.playerId }?.avatarId, size: 32)
          VStack(alignment:.leading,spacing:3) {
            Text(name(standing.playerId)).font(.headline)
            if let p=room.odd?.players.first(where:{$0.playerId == standing.playerId}) {
              Text("\(p.correct) correct · \(p.averageResponseMs.map{String(format:"%.1fs avg",$0/1000)} ?? "—")")
                .font(.caption).foregroundStyle(theme.muted)
            }
          }
          if room.players.first(where: { $0.id == standing.playerId })?.forfeited == true {
            Text("Left").font(.caption)
          }
          Spacer()
          Text("\(standing.totalScore.formatted())").font(.headline).monospacedDigit()
        }
      }
    }.padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius: 22))
  }
}

struct OddPuzzleGrid: View {
  let puzzle: OddPuzzle
  let answer: Int?
  let selection: Int?
  let enabled: Bool
  let select: (Int) -> Void
  var body: some View {
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 44), spacing: 4), count: puzzle.columns), spacing: 4) {
      ForEach(puzzle.tiles.indices, id: \.self) { index in
        let tile = puzzle.tiles[index]
        Button { select(index) } label: {
          OddGlyph(tile: tile).padding(9).frame(maxWidth: .infinity).aspectRatio(1, contentMode: .fit)
            .background(answer == index ? BattleTheme.puzzle.mint : BattleTheme.puzzle.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay {
              RoundedRectangle(cornerRadius: 12).strokeBorder(
                answer == index ? BattleTheme.puzzle.ink : selection == index ? BattleTheme.puzzle.orange : BattleTheme.puzzle.border,
                lineWidth: answer == index || selection == index ? 3 : 1)
            }
            .overlay(alignment: .topTrailing) {
              if answer == index {
                Image(systemName: "checkmark.circle.fill").font(.caption).foregroundStyle(BattleTheme.puzzle.ink).padding(2)
              } else if selection == index, answer != nil {
                Image(systemName: "xmark.circle.fill").font(.caption).foregroundStyle(BattleTheme.puzzle.orange).padding(2)
              }
            }
        }.buttonStyle(.plain).disabled(!enabled)
          .accessibilityLabel("Row \(index / puzzle.columns + 1), column \(index % puzzle.columns + 1): \(tile.glyph)\(tile.rotation == 0 ? "" : ", rotated \(Int(tile.rotation)) degrees")")
          .accessibilityValue(answer == index ? "Correct tile" : selection == index ? "Selected" : "")
          .accessibilityIdentifier("oddTile.\(index)")
      }
    }.accessibilityIdentifier("oddGrid")
  }
}

private struct OddGlyph: View {
  let tile: OddTile
  private var symbol: String {
    switch tile.glyph {
    case "circle": "circle.fill"
    case "square": "square.fill"
    case "triangle": "triangle.fill"
    case "diamond": "diamond.fill"
    case "plus": "plus"
    case "cross": "multiply"
    case "arrow": "arrow.up"
    default: ""
    }
  }
  var body: some View {
    GeometryReader { geometry in
      Group {
        if tile.glyph == "smile" || tile.glyph == "neutral" {
          FaceGlyph(smiling: tile.glyph == "smile").stroke(style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
        } else if !symbol.isEmpty {
          Image(systemName: symbol).resizable().scaledToFit()
        } else {
          Text(tile.glyph).font(.system(size: min(geometry.size.width, geometry.size.height) * 0.95, weight: .bold, design: .monospaced))
        }
      }.frame(width: geometry.size.width, height: geometry.size.height)
        .rotationEffect(.degrees(tile.rotation)).foregroundStyle(BattleTheme.puzzle.ink)
    }.accessibilityHidden(true)
  }
}

private struct FaceGlyph: Shape {
  let smiling: Bool
  func path(in rect: CGRect) -> Path {
    let r = rect.insetBy(dx: 2, dy: 2)
    var p = Path(ellipseIn: r)
    for x in [0.33, 0.67] {
      p.addEllipse(in: CGRect(x: r.minX + r.width * x - 1, y: r.minY + r.height * 0.32, width: 2, height: 2))
    }
    p.move(to: CGPoint(x: r.minX + r.width * 0.28, y: r.minY + r.height * 0.62))
    p.addQuadCurve(to: CGPoint(x: r.minX + r.width * 0.72, y: r.minY + r.height * 0.62),
      control: CGPoint(x: r.midX, y: r.minY + r.height * (smiling ? 0.95 : 0.62)))
    return p
  }
}

