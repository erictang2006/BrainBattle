import SwiftUI

struct VisualMemoryMenuView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @State private var history: MemoryHistory?
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        GameArtwork(game: .visual, size: 88)
        Text("Visual Memory").font(.system(.largeTitle, design: theme.displayDesign, weight: .bold))
        Text("Memorize the tiles, then tap the pattern. Three hearts to go as far as you can.").font(.subheadline).foregroundStyle(theme.muted)
        Button("Start Solo Practice") { startSolo() }.buttonStyle(BattleButtonStyle())
          .disabled(busy).accessibilityIdentifier("memorySolo")
        Button("Play with Friends") { app.path.append(.memoryLiveMenu) }
          .buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("memoryLive")
        if busy { ProgressView("Preparing your grid…") }
        if let history {
          Label("Solo & Friends best · Level \(history.bestLevel)", systemImage: "trophy")
            .font(.system(.title3, design: .rounded, weight: .bold))
            .accessibilityIdentifier("memoryPersonalBest")
          if !history.games.isEmpty {
            Text("Recent Visual Memory games").font(.headline)
            ForEach(history.games) { game in
              Button {
                app.path.append(.liveRoom(game.code, solo: game.mode == "solo"))
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 4) {
                    Text(game.mode == "solo" ? "Solo" : "Friends")
                      .font(.headline)
                    Text("Level \(game.level)")
                      .font(.subheadline).foregroundStyle(theme.muted)
                    Text(Date(timeIntervalSince1970: game.updatedAt / 1000), style: .date)
                      .font(.caption).foregroundStyle(theme.muted)
                  }
                  Spacer()
                  Text(
                    game.completed
                      ? (game.mode == "solo" ? "Results" : "Rank \(game.rank)") : "Resume"
                  )
                  .font(.caption.bold())
                  Image(systemName: "chevron.right").font(.caption)
                }.padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius: 20))
              }.buttonStyle(.plain)
            }
          }
        }
        if let error { ErrorNotice(message: error) }
      }.padding(22).frame(maxWidth: 560)
    }.frame(maxWidth: .infinity).background(theme.paper).navigationBarTitleDisplayMode(.inline).navigationTitle("Visual Memory")
      .task {
        do {
          history = try await APIClient(baseURL: app.configuration.apiURL).memoryHistory()
        } catch { self.error = error.localizedDescription }
      }
  }
  private func startSolo() {
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do {
        let room = try await APIClient(baseURL: app.configuration.apiURL).createMemorySolo()
        app.path.append(.liveRoom(room.code, solo: true))
      } catch { self.error = error.localizedDescription }
    }
  }
}

struct VisualMemoryBoardView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(\.gameColors) private var colors
  let player: MemoryPlayer
  let clock: ServerClock
  let endsAt: Double?
  var answerDeadline: Double? = nil
  let enabled: Bool
  let pending: (Int) -> Bool
  var fastFeedback = false
  var ghost = false
  let select: (Int) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var phaseBoundary: Double = 0
  @State private var audioScope = UUID()

  var body: some View {
    // Wake semantic state at the persisted boundaries, independently of paint-only fades.
    // This also keeps the accessibility tree stable between phase changes.
    let now = max(clock.milliseconds(), phaseBoundary)
      let phase = player.phase(at: now)
      let inTime = (endsAt.map { now < $0 } ?? true) && (answerDeadline.map { now < $0 } ?? true)
      VStack(spacing: 18) {
        Text(title(phase, inTime: inTime)).font(.title3.weight(.semibold))
          .multilineTextAlignment(.center).frame(maxWidth: .infinity, minHeight: 36)
          .accessibilityIdentifier("memoryPhase")
        grid(phase: phase, now: now, inTime: inTime)
        if phase == "prepare" {
          TimelineView(.periodic(from: .now, by: 0.1)) { _ in
            Text("Starting in \(max(1, Int(ceil((player.startsAt - clock.milliseconds()) / 1000))))")
              .font(.subheadline).monospacedDigit().accessibilityIdentifier("memoryNextCountdown")
          }
        } else if phase == "display" {
          TimelineView(.animation(minimumInterval: 0.05, paused: !enabled)) { _ in
            ProgressView(value: player.memorizationRemaining(at: clock.milliseconds()))
              .tint(theme.navigationTint).accessibilityLabel("Memorization time remaining")
          }
        }
        if ghost {
          Text("\(player.wrong.count) \(player.wrong.count == 1 ? "mistake" : "mistakes")")
            .font(.caption.bold()).accessibilityIdentifier("memoryMistakes")
        } else {
          HStack(spacing: 8) {
            ForEach(0..<3) { index in
              Circle().fill(
                index < player.mistakes ? theme.orange : theme.muted.opacity(0.18)
              )
              .frame(width: 9, height: 9)
            }
            Text("\(player.mistakes) of 3 mistakes").font(.caption.bold())
          }.accessibilityElement(children: .combine).accessibilityIdentifier("memoryMistakes")
        }
        if phase == "recall" && inTime {
          if let answerDeadline, answerDeadline - now <= 10000 {
            TimelineView(.periodic(from:.now,by:1)) { _ in
              Text("\(max(0, Int(ceil((answerDeadline - clock.milliseconds()) / 1000))))s to finish")
                .font(.caption.bold()).monospacedDigit()
            }
          }

        }
        if !enabled {
          Label("Reconnecting… Your progress is saved.", systemImage: "wifi.exclamationmark")
            .font(.footnote).foregroundStyle(theme.muted)
        }
      }
      .animation(reduceMotion ? nil : .spring(duration: 0.3), value: player.lives)
      .onChange(of: enabled && inTime && phase == "recall", initial: true) { _, interactive in
        if interactive { LiveTiming.event("Visual Memory interactive view updated") }
      }
      .sensoryFeedback(.selection, trigger: player.correct.count)
      .sensoryFeedback(.error, trigger: ghost ? player.wrong.count : player.totalMistakes)
      .sensoryFeedback(.decrease, trigger: player.lives)
      .onAppear {if enabled {SoundEffects.shared.begin(audioScope)}}
      .onDisappear {SoundEffects.shared.end(audioScope)}
      .onChange(of:enabled){_,value in if value {SoundEffects.shared.begin(audioScope)} else {SoundEffects.shared.end(audioScope)}}
      .onChange(of:player.turnID){_,_ in SoundEffects.shared.end(audioScope);audioScope=UUID();if enabled {SoundEffects.shared.begin(audioScope)}}
      .task(id:"\(player.turnID):\(player.startsAt):\(player.displayUntil):\(enabled):\(endsAt ?? 0):\(answerDeadline ?? 0)") {
        phaseBoundary=clock.milliseconds()
        guard enabled else {return}
        let boundaries = [player.startsAt,player.fullyVisibleAt,player.fadeOutAt,player.displayUntil,
          endsAt,answerDeadline,answerDeadline.map{$0-10000}].compactMap{$0}
        for boundary in Set(boundaries).sorted() where boundary > clock.milliseconds() {
          try? await Task.sleep(for:.milliseconds(max(0,boundary-clock.milliseconds())))
          guard !Task.isCancelled else {return}
          phaseBoundary=clock.milliseconds()
        }
      }
  }
  private func grid(phase: String, now: Double, inTime: Bool) -> some View {
    return TimelineView(.animation(minimumInterval:1.0/60,paused:!enabled || reduceMotion || phase != "display")) { _ in
      tileGrid(phase:phase,now:now,inTime:inTime,
        patternOpacity:player.patternOpacity(at:clock.milliseconds(),reduceMotion:reduceMotion))
    }
  }
  private func tileGrid(phase: String, now: Double, inTime: Bool, patternOpacity: Double) -> some View {
    let spacing: CGFloat = player.gridSize >= 6 ? 5 : 8
    return LazyVGrid(
      columns: Array(repeating: GridItem(.flexible(), spacing: spacing), count: player.gridSize),
      spacing: spacing
    ) {
      ForEach(0..<(player.gridSize * player.gridSize), id: \.self) { tile in
        let correct = player.correct.contains(tile)
        let wrong = player.wrong.contains(tile)
        let awaiting = pending(tile)
        let highlighted =
          enabled && phase == "display"
          && (player.highlighted?.contains(tile) ?? false)
        MemoryFlipTile(correct:correct,wrong:wrong,highlighted:highlighted,
          pending:awaiting,cornerRadius:player.gridSize >= 6 ? 6 : 9,
          enabled:enabled && inTime && player.canSelect(tile,at:now,ghost:ghost),
          highlightOpacity:highlighted ? patternOpacity : 0, fastFeedback:fastFeedback,
          interactionSound: { outcome in
            let sound:SoundEffects.Effect = outcome == nil ? .flip : outcome == true
              ? (player.phase == "cleared" ? .completion : .correct)
              : ((player.phase == "lifeLost" || player.lifeLossReason == "mistakes") ? .heartLoss : .incorrect)
            SoundEffects.shared.play(sound,scope:audioScope,event:"\(player.turnID).\(tile).\(outcome == nil ? "tap" : "result")")
          }) {select(tile)}
          .accessibilityLabel(
            "Row \(tile / player.gridSize + 1), column \(tile % player.gridSize + 1)"
          )
          .accessibilityValue(
            wrong ? "Incorrect" : correct ? "Correct" : highlighted ? "Memorize"
              : awaiting ? "Waiting for result" : "Unselected"
          )
          .accessibilityIdentifier("memoryTile.\(tile)")
      }
    }.padding(player.gridSize >= 6 ? 8 : 10)
      .background(colors.visualBoard.board, in: RoundedRectangle(cornerRadius: 16))
      .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(colors.visualBoard.edge) }
      .accessibilityElement(children: .contain).accessibilityIdentifier("memoryBoard")
      .id(player.turnID)
  }
  private func title(_ phase: String, inTime: Bool) -> String {
    switch phase {
    case "prepare": return "Get ready"
    case "display": return "Remember the pattern"
    case "recall": return inTime ? "Tap the pattern" : "Time’s up"
    case "cleared": return "Level complete!"
    case "lifeLost": return player.lifeLossReason == "timeout" ? "Time’s up · One heart lost" : "One heart lost"
    default: return ghost ? "Pattern closed" : player.lives == 0 ? "All hearts used" : "Run complete"
    }
  }

}

/// Pinned outside the scrolling grid so lives and level stay visible on compact iPhones.
struct VisualMemoryStatusHeader: View {
  @Environment(\.battleTheme) private var theme
  let player: MemoryPlayer
  let clock: ServerClock
  let endsAt: Double?
  var ghostPoints: Int? = nil
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    TimelineView(.periodic(from: .now, by: 0.2)) { _ in
      VStack(spacing: 8) {
        HStack {
          Text("Level \(player.level)").font(.system(.title, design: .rounded, weight: .bold))
            .accessibilityIdentifier("memoryLevel")
          Spacer(minLength: 8)
          if let ghostPoints {
            GhostBadge(points: ghostPoints)
          } else {
            HStack(spacing: 5) {
              ForEach(0..<3) { heart in
                Image(systemName: heart < player.lives ? "heart.fill" : "heart")
                  .font(.system(size: 23, weight: .semibold))
                  .foregroundStyle(
                    heart < player.lives ? theme.orange : theme.muted.opacity(0.5)
                  )
                  .scaleEffect(heart < player.lives ? 1 : 0.85)
              }
            }.accessibilityElement(children: .ignore)
              .accessibilityLabel("\(player.lives) lives remaining")
              .accessibilityIdentifier("memoryLives")
          }
        }
        Text("Highest completed · Level \(player.completedLevel ?? max(0, player.level - 1))")
          .font(.caption.bold()).foregroundStyle(theme.muted)
      }.padding(.horizontal, 22).padding(.vertical, 10).frame(maxWidth: 560)
        .animation(reduceMotion ? nil : .spring(duration: 0.3), value: player.lives)
    }.frame(maxWidth: .infinity).background(theme.paper)
  }
}

private struct MemoryTileStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    // Settled tiles remain disabled for input without fading their result colors.
    configuration.label.overlay {
      if configuration.isPressed {
        RoundedRectangle(cornerRadius: radius).strokeBorder(.white.opacity(0.85), lineWidth: 2)
          .allowsHitTesting(false)
          .onAppear { LiveTiming.event("Visual Memory pressed feedback update") }
      }
    }
  }
  let radius: CGFloat
}

struct VisualMemoryRoomContent: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @Bindable var model: LiveRoomModel
  let room: LiveSnapshot
  let active: Bool
  @State private var bestLevel: Int?
  @State private var presentationWakeup: Double = 0

  var body: some View {
    VStack(alignment: .leading, spacing: 22) {
      if let p = model.memoryPlayer {
        let now=max(model.clock?.milliseconds() ?? room.serverNow,presentationWakeup)
        let quick = room.memory?.quickTransitions == true
        let reveal = room.memory?.reveal
        let feedbackEnd = max(p.feedbackUntil ?? 0, quick ? 0 : reveal?.startsAt ?? 0,
          model.memoryFeedbackUntil ?? 0)
        let holding = room.memory?.polished == true && now < feedbackEnd
        let settled = ["cleared", "lifeLost", "finished"].contains(p.phase)
        let shared = room.memory?.shared == true
        let ghost = room.ghostPoints(for: p.playerId) != nil
        let eligible = room.memory?.eligible?.contains(p.playerId) ?? (p.phase != "finished" || holding)
        let keepBoard = holding || (room.status == "running" && (!shared || eligible || ghost))
        if keepBoard, let clock = model.clock {
          VisualMemoryBoardView(player: p, clock: clock, endsAt: settled ? nil : room.memory?.endsAt,
            answerDeadline: settled ? nil : room.memory?.deadline, enabled: active && model.connected,
            pending: model.memoryTilePending, fastFeedback: quick, ghost: ghost, select: { model.memorySelection(tile: $0) })
          if quick, let reveal, reveal.final != true, room.progressionGate == nil {
            SharedReviewCountdown(nextAt: reveal.nextAt, clock: clock, destination: "Next pattern",
              countdownSeconds: (room.experienceVersion ?? 0) >= LiveExperience.polish ? 4 : 3,
              identifier: "memorySharedResults")
          } else if room.mode == "solo", let next = p.nextAt {
            SharedReviewCountdown(nextAt: next, clock: clock, destination: "Next pattern",
              countdownSeconds: (room.experienceVersion ?? 0) >= LiveExperience.polish ? 4 : 3)
          }
          if shared && settled {
            if ghost && reveal == nil {
              Text("Waiting for the survivors to finish the pattern.").font(.subheadline)
                .foregroundStyle(theme.muted)
            } else if let mine = reveal?.players.first(where: { $0.playerId == p.playerId }) {
              Text("\(mine.mistakes) \(mine.mistakes == 1 ? "mistake" : "mistakes") · \(mine.heartsLost) \(mine.heartsLost == 1 ? "heart" : "hearts") lost")
                .font(.subheadline).foregroundStyle(theme.muted)
            }
            if room.hasGhosts {
              if reveal == nil && !ghost { waitingForPlayers }
              if reveal != nil { rankings }
            } else {
              waitingForPlayers
            }
          }
          if let reveal, !quick { sharedResults(reveal) }
          if room.mode != "solo" && !shared { rankings }
        } else if room.status == "completed" {
          finalResults(p)
        } else if let reveal {
          sharedResults(reveal)
        } else if p.phase == "finished" {
          VStack(alignment: .leading, spacing: 14) {
            Label("Your run is complete.", systemImage: "flag.checkered").font(.title2.bold())
            Text("Level \(p.completedLevel ?? max(0, p.level - 1)) completed · \(p.lives) hearts remaining").font(
              .headline)
            Text(
              p.finishReason == "eliminated"
                ? "All hearts used. You’re spectating."
                : "Your progress is saved. The final rankings will appear when everyone finishes."
            )
            .foregroundStyle(theme.muted)
            if room.memory?.shared != true, let end = room.memory?.endsAt, let clock = model.clock {
              TimelineView(.periodic(from: .now, by: 1)) { _ in
                Text("Up to \(max(0, Int(ceil((end - clock.milliseconds()) / 1000))))s remaining")
                  .font(.caption.bold()).monospacedDigit()
              }
            }
            Text("You can leave this screen and return to the saved game for results.").font(
              .footnote)
          }.padding(16).background(theme.surface, in: RoundedRectangle(cornerRadius: 24))
          if let level = room.memory?.level { Text("Watching Level \(level)").font(.headline) }
          rankings
        } else if let clock = model.clock {
          VisualMemoryBoardView(
            player: p, clock: clock, endsAt: room.memory?.endsAt, answerDeadline: room.memory?.deadline,
            enabled: model.connected && active, pending: model.memoryTilePending,
            select: { model.memorySelection(tile: $0) })
          if room.mode != "solo" { rankings }
        } else {
          ProgressView("Synchronizing your grid…")
        }
      }
    }.task(id: room.status) {
      if room.status == "completed" {
        bestLevel = try? await model.api.memoryHistory().bestLevel
      }
    }
    .task(id: "\(room.matchNumber ?? 0):\(model.memoryPlayer?.feedbackUntil ?? 0):\(room.memory?.reveal?.startsAt ?? 0):\(model.memoryFeedbackUntil ?? 0)") {
      let scheduledHold = room.memory?.quickTransitions == true ? 0 : room.memory?.reveal?.startsAt ?? 0
      let end = max(model.memoryPlayer?.feedbackUntil ?? 0, scheduledHold, model.memoryFeedbackUntil ?? 0)
      guard end > 0 else { return }
      try? await Task.sleep(for: .milliseconds(max(0, end - (model.clock?.milliseconds() ?? room.serverNow))))
      guard !Task.isCancelled else { return }
      presentationWakeup = model.clock?.milliseconds() ?? end
    }
  }
  private var waitingForPlayers: some View {
    let players = room.memory?.players ?? []
    let eligible = players.filter { room.memory?.eligible?.contains($0.playerId) ?? ($0.finishReason != "left") }
    let finished = eligible.filter { !["prepare", "display", "recall"].contains($0.phase) }.count
    let stillPlaying = Set(eligible.filter { ["prepare", "display", "recall"].contains($0.phase) }.map(\.playerId))
    return VStack(alignment: .leading, spacing: 7) {
      if stillPlaying.count == 1, let player = room.players.first(where: { stillPlaying.contains($0.id) }) {
        Text("Waiting for \(player.name) to finish…").font(.subheadline)
      } else if stillPlaying.count > 1 {
        Text("Waiting for \(stillPlaying.count) players…").font(.subheadline)
      }
      Text("\(finished) of \(eligible.count) players finished").font(.headline)
        .accessibilityIdentifier("memoryCompletionCount")
      ForEach(room.players.filter { room.ghostPoints(for: $0.id) == nil }) { player in
        if let progress = players.first(where: { $0.playerId == player.id }) {
          let playing = ["prepare", "display", "recall"].contains(progress.phase)
          HStack(spacing: 10) {
            PlayerAvatar(name: player.name, avatarId: player.avatarId, size: 24)
            Text(player.name).font(.subheadline.bold())
            Spacer()
            Text(player.forfeited ? "Forfeited" : progress.finishReason == "eliminated" ? "Eliminated"
              : playing ? (player.connected ? "Still Playing" : "Still Playing · Offline") : "Finished")
              .font(.caption).foregroundStyle(theme.muted)
          }
        }
      }
    }.padding(16).background(theme.surface, in: RoundedRectangle(cornerRadius: 20))
  }
  private func sharedResults(_ reveal: MemoryReveal) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      if room.progressionGate == nil, room.memory?.quickTransitions == true, reveal.final != true, let clock = model.clock {
        SharedReviewCountdown(nextAt: reveal.nextAt, clock: clock, destination: "Next pattern")
      }
      Text("Level \(reveal.level) Results").font(.title2.bold())
        .accessibilityIdentifier("memorySharedResults")
      Text(reveal.players.contains { !$0.completed && !$0.eliminated }
        ? "A new shared pattern is next." : reveal.players.contains{$0.eliminated} ? "Survivors advance!" : "Everyone advances!")
        .font(.subheadline).foregroundStyle(theme.muted)
      ForEach(reveal.players) { result in
        HStack(spacing: 10) {
          PlayerAvatar(name: room.players.first { $0.id == result.playerId }?.name ?? "Player",
            avatarId: room.players.first { $0.id == result.playerId }?.avatarId, size: 32)
          VStack(alignment: .leading, spacing: 3) {
            Text(room.players.first { $0.id == result.playerId }?.name ?? "Player").font(.subheadline.bold())
            Text("\(result.mistakes) \(result.mistakes == 1 ? "mistake" : "mistakes") · \(result.heartsLost) \(result.heartsLost == 1 ? "heart" : "hearts") lost")
              .font(.caption).foregroundStyle(theme.muted)
          }.frame(maxWidth: .infinity, alignment: .leading)
          VStack(alignment: .trailing, spacing: 4) {
            HStack(spacing: 3) {
              ForEach(0..<3) { index in
                Image(systemName: index < result.hearts ? "heart.fill" : "heart")
                  .font(.caption).foregroundStyle(theme.orange)
              }
            }.accessibilityElement(children: .ignore).accessibilityLabel("\(result.hearts) hearts remaining")
            Text(room.players.first { $0.id == result.playerId }?.forfeited == true
              ? "Forfeited" : result.eliminated ? "Eliminated" : result.completed ? "Finished" : "Continues")
              .font(.caption.bold())
          }
        }.padding(12).background(theme.surface, in: RoundedRectangle(cornerRadius: 18))
      }
      if room.progressionGate == nil, room.memory?.quickTransitions != true, let clock = model.clock {
        SharedReviewCountdown(nextAt:reveal.nextAt,clock:clock,
          destination:reveal.players.filter{!$0.eliminated}.count <= 1 ? "Final results" : "Next pattern")
      }
    }
  }
  private func finalResults(_ p: MemoryPlayer) -> some View {
    let levelReached = room.ghostPoints(for: p.playerId) == nil ? p.level
      : max(1, p.completedLevel ?? 0, (p.eliminatedAt ?? 100) / 100)
    return VStack(alignment: .leading, spacing: 18) {
      ResultHero(title: resultTitle, identifier: "memoryGameOver")
      if room.mode != "solo" && room.status == "completed" {
        if room.isHeadToHead && !room.hasGhosts {
          LiveResultComparison(room: room, playerID: model.playerID)
        } else {
          FinalRankings(room: room) { standing, player in
            let result = room.memory?.players.first { $0.playerId == standing.playerId }
            RankedResultRow(
              standing: standing,
              player: player,
              score: "\(result?.completedLevel ?? 0) levels",
              detail: result.map { "\($0.lives) hearts · \($0.totalMistakes) mistakes" }
            )
          }
        }
      }
      VStack(alignment: .leading, spacing: 5) {
        Text("Highest level reached").font(.subheadline).foregroundStyle(theme.muted)
        Text("Level \(levelReached)").font(.title.weight(.semibold)).monospacedDigit()
        Text("\(p.lives) hearts remaining · \(p.totalMistakes) total \(p.totalMistakes == 1 ? "mistake" : "mistakes")")
          .font(.subheadline).foregroundStyle(theme.muted).accessibilityIdentifier("memoryFinalScore")
      }
      if let bestLevel {
        Label("Solo & Friends best · Level \(bestLevel)", systemImage: "star").font(.subheadline)
      }
      if room.status != "completed" && room.mode != "solo" && !room.isHeadToHead { rankings }
      ShareLink(
        item:
          "Brain Battle · Visual Memory\nLevel \(levelReached) · \(p.lives) hearts\nCan you remember more?"
      ) {
        Label("Share Result", systemImage: "square.and.arrow.up")
      }.buttonStyle(BattleButtonStyle(secondary: true))
    }.frame(maxWidth: .infinity)
  }
  private var resultTitle: String {
    if room.mode == "solo" { return "Game over. Nicely remembered." }
    let winners = room.standings.filter { standing in
      standing.rank == 1
        && room.players.first(where: { $0.id == standing.playerId })?.forfeited != true
    }
    if winners.isEmpty { return "A battle well played." }
    if winners.count > 1 {
      return winners.contains{$0.playerId == model.playerID}
        ? "A shared victory!" : "\(winners.count) players tied for first"
    }
    let winner = winners[0].playerId
    if winner == model.playerID { return "You take the win!" }
    return "\(room.players.first { $0.id == winner }?.name ?? "Your rival") wins!"
  }
  private var rankings: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text(room.status == "completed" ? "Final rankings" : "Players").font(.headline)
      if room.hasGhosts {
        LiveRankingRows(room: room) { standing, player in
          let progress = room.memory?.players.first { $0.playerId == standing.playerId }
          let score = standing.ghostPoints == nil ? "\(progress?.lives ?? 0) hearts"
            : "\(progress?.completedLevel ?? 0) levels"
          RankedResultRow(standing: standing, player: player, score: score)
        }
      } else {
        ForEach(
          room.standings.sorted { $0.rank == $1.rank ? $0.playerId < $1.playerId : $0.rank < $1.rank }
        ) { s in
          HStack(spacing: 12) {
            Text("\(s.rank)").font(.title2.bold()).frame(width: 28)
            VStack(alignment: .leading, spacing: 4) {
              PlayerAvatar(name: "Player", avatarId: room.players.first { $0.id == s.playerId }?.avatarId, size: 32)
              Text(room.players.first { $0.id == s.playerId }?.name ?? "Player").font(.headline)
              if let p = room.memory?.players.first(where: { $0.playerId == s.playerId }) {
                Text(
                  "Level \(p.level) · \(p.lives) hearts\(p.finishReason == "left" ? " · Forfeited" : p.phase == "finished" ? " · Finished" : "")"
                )
                .font(.caption).foregroundStyle(theme.muted)
              }
            }
            Spacer(minLength: 4)
            Text("\(room.memory?.players.first { $0.playerId == s.playerId }?.completedLevel ?? 0) levels")
              .font(.headline).monospacedDigit()
          }
        }
      }
    }.padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius: 22))
  }
}

/// Front and back are separate faces. The back counter-rotates so symbols stay upright.
struct MemoryFlipTile: View {
  let correct: Bool
  let wrong: Bool
  let highlighted: Bool
  let pending: Bool
  let cornerRadius: CGFloat
  let enabled: Bool
  var reduceMotionOverride: Bool? = nil
  var highlightOpacity: Double? = nil
  var fastFeedback = false
  var interactionSound: ((Bool?) -> Void)? = nil
  let select: () -> Void
  @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
  private var reduceMotion:Bool { reduceMotionOverride ?? systemReduceMotion }
  @State private var angle: Double = 0
  @State private var requested = false
  @State private var pressedAt: Double?
  @State private var shakeProgress: CGFloat = 0
  @State private var feedbackOpacity = 1.0
  private var settled: Bool {correct || wrong}
  var body: some View {
    Button {
      guard !requested && !pending && !settled else {return}
      LiveTiming.event("Visual Memory tap action")
      requested=true
      pressedAt=ProcessInfo.processInfo.systemUptime
      interactionSound?(nil)
      if !reduceMotion && !fastFeedback {withAnimation(.easeInOut(duration:0.18)){angle=90}}
      select()
    } label: {
      Group {
        if reduceMotion {MemoryTileFace(correct:correct,wrong:wrong,highlighted:highlighted,cornerRadius:cornerRadius,highlightOpacity:highlightOpacity)}
        else {
          MemoryTileFace(correct:false,wrong:false,highlighted:highlighted,cornerRadius:cornerRadius,highlightOpacity:highlightOpacity)
            .modifier(MemoryFlipFaces(angle:angle,correct:correct,wrong:wrong,cornerRadius:cornerRadius))
        }
      }.aspectRatio(1,contentMode:.fit)
        .modifier(MemoryTileShake(progress:shakeProgress))
        .opacity(feedbackOpacity)
        .overlay {
          if fastFeedback, (requested || pending), !settled {
            RoundedRectangle(cornerRadius: cornerRadius).strokeBorder(.white.opacity(0.65), lineWidth: 2)
          } else if !fastFeedback, (requested || pending), !settled {
            ProgressView().controlSize(.mini)
          }
        }
    }.buttonStyle(MemoryTileStyle(radius: cornerRadius)).disabled(!enabled || requested || pending || settled)
      .onAppear {angle=settled ? 180 : 0}
      .task(id:settled) {
        guard settled else {return}
        let remaining = fastFeedback ? 0 : max(0,0.18-(ProcessInfo.processInfo.systemUptime-(pressedAt ?? 0)))
        if remaining > 0 {try? await Task.sleep(for:.seconds(remaining))}
        guard !Task.isCancelled else {return}
        if requested {
          interactionSound?(correct)
          LiveTiming.event("Visual Memory result animation started")
        }
        if reduceMotion { angle = 180 }
        else {
          withAnimation(.spring(duration: 0.18, bounce: 0.08), completionCriteria: .logicallyComplete) {
            angle = 180
          } completion: {
            LiveTiming.event("Visual Memory result animation completed")
          }
        }
        if wrong && requested {
          if !reduceMotion {try? await Task.sleep(for:.seconds(0.18))}
          guard !Task.isCancelled else {return}
          if reduceMotion {feedbackOpacity=0.65;withAnimation(.easeOut(duration:0.2)){feedbackOpacity=1}}
          else {withAnimation(.linear(duration:0.26)){shakeProgress=1}}
        }
      }
      .onChange(of:pending) { _,value in
        if !value && !settled && requested {
          requested=false;pressedAt=nil
          withAnimation(reduceMotion ? nil : .easeOut(duration:0.15)){angle=0}
        }
      }
  }
}
private struct MemoryTileFace: View {
  @Environment(\.gameColors) private var colors
  let correct: Bool
  let wrong: Bool
  let highlighted: Bool
  let cornerRadius: CGFloat
  var highlightOpacity: Double? = nil
  var body: some View {
    let palette = colors.visualBoard
    let color = wrong ? gameColor(0xF3D9D5) : correct ? gameColor(0xD9EADF) : palette.idle
    let outline = wrong ? gameColor(0x963A36) : correct ? gameColor(0x316249) : palette.edge
    RoundedRectangle(cornerRadius: cornerRadius)
      .fill(color)
      .overlay {
        if !correct && !wrong {
          RoundedRectangle(cornerRadius: cornerRadius).fill(palette.highlight)
            .opacity(highlightOpacity ?? (highlighted ? 1 : 0))
        }
      }
      .overlay { RoundedRectangle(cornerRadius: cornerRadius).strokeBorder(outline, lineWidth: 1) }
      .overlay {
        if correct || wrong {
          Image(systemName: wrong ? "xmark" : "checkmark")
            .font(.caption.weight(.semibold)).foregroundStyle(outline).accessibilityHidden(true)
        }
      }

  }
}

struct MemoryTileShake: GeometryEffect {
  var progress: CGFloat
  var animatableData: CGFloat {get{progress}set{progress=newValue}}
  func effectValue(size:CGSize)->ProjectionTransform {
    ProjectionTransform(CGAffineTransform(translationX:6*sin(progress * .pi * 6)*(1-progress),y:0))
  }
}
private struct MemoryFlipFaces: @MainActor AnimatableModifier {
  var angle: Double
  let correct: Bool
  let wrong: Bool
  let cornerRadius: CGFloat
  var animatableData: Double {get{angle}set{angle=newValue}}
  func body(content:Content) -> some View {
    ZStack {
      content.opacity(angle < 90 ? 1 : 0)
      MemoryTileFace(correct:correct,wrong:wrong,highlighted:false,cornerRadius:cornerRadius)
        .rotation3DEffect(.degrees(180),axis:(x:0,y:1,z:0)).opacity(angle >= 90 ? 1 : 0)
    }.rotation3DEffect(.degrees(angle),axis:(x:0,y:1,z:0),perspective:0.35)
  }
}
