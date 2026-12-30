import SwiftUI

struct QuickMathMenuView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.battleTheme) private var theme
  @State private var history: QuickMathHistory?
  @State private var error: String?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        GameArtwork(game: .quickMath, size: 88)
        Text("Quick Math").font(theme.display()).accessibilityAddTraits(.isHeader)
        QuickMathInstructions()
        Button("Practice Solo") { SoundEffects.shared.menu(); GameLauncher.select(.quickMath, mode: .solo, app: app) }
          .buttonStyle(BattleButtonStyle()).disabled(app.busy)
        Button("Play with Friends") { SoundEffects.shared.menu(); GameLauncher.select(.quickMath, mode: .live, app: app) }
          .buttonStyle(BattleButtonStyle(secondary: true)).disabled(app.busy)
        if let history {
          if let best = history.bestScore {
            Label("Solo best · \(best) correct", systemImage: "star.fill").font(.headline)
          }
          ForEach(history.games) { game in
            Button { app.path.append(.liveRoom(game.code, solo: game.mode == "solo")) } label: {
              HStack {
                VStack(alignment: .leading) {
                  Text(game.mode == "solo" ? "Solo practice" : "Play with friends").font(.headline)
                  Text(Date(timeIntervalSince1970: game.updatedAt / 1000), style: .date)
                    .font(.caption).foregroundStyle(theme.muted)
                }
                Spacer(minLength: 8)
                Text(game.completed ? "\(game.correct) correct" : "Resume").font(.subheadline.bold())
              }.padding(12)
                .battleCard(theme.surface, radius: theme.controlRadius)
            }.buttonStyle(.plain)
          }
        } else if error == nil {
          ProgressView("Loading history…")
        }
        if let problem = error ?? app.error { ErrorNotice(message: problem) }
      }.padding(theme.pageInset).frame(maxWidth: theme.contentWidth)
    }
    .frame(maxWidth: .infinity).background(theme.paper)
    .navigationTitle("Quick Math").navigationBarTitleDisplayMode(.inline)
    .task { await loadHistory() }
    .refreshable { await loadHistory() }
  }

  private func loadHistory() async {
    do {
      history = try await APIClient(baseURL: app.configuration.apiURL).quickMathHistory()
      error = nil
    } catch { self.error = error.localizedDescription }
  }
}

struct QuickMathInstructions: View {
  @Environment(\.battleTheme) private var theme

  var body: some View {
    Text("Pick the answer. Each correct answer earns one point. A wrong answer locks the choices for one second while the 30-second timer keeps running.")
      .font(.subheadline).foregroundStyle(theme.muted)
  }
}

struct QuickMathRoomContent: View {
  @Environment(\.battleTheme) private var theme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ScaledMetric(relativeTo: .title2) private var answerHeight: CGFloat = 52
  @ScaledMetric(relativeTo: .largeTitle) private var expressionHeight: CGFloat = 60
  let model: LiveRoomModel
  let room: LiveSnapshot
  let game: QuickMathGame
  let active: Bool
  @State private var audioScope = UUID()
  @State private var shake: CGFloat = 0
  @State private var history: QuickMathHistory?

  private var me: QuickMathProgress? { game.players.first { $0.playerId == model.playerID } }

  var body: some View {
    Group {
      if room.status == "completed" {
        results
      } else if let clock = model.clock {
        TimelineView(.animation(minimumInterval: reduceMotion ? 0.1 : 1.0 / 30, paused: !active)) { _ in
          board(now: clock.milliseconds())
        }
        if room.mode != "solo" { leaderboard }
      } else {
        ProgressView("Synchronizing Quick Math…")
      }
    }
    .onAppear { if active { SoundEffects.shared.begin(audioScope) } }
    .onChange(of: active) { _, value in
      if value { SoundEffects.shared.begin(audioScope) } else { SoundEffects.shared.end(audioScope) }
    }
    .onDisappear { SoundEffects.shared.end(audioScope) }
    .onChange(of: model.quickMathFeedback?.receipt.index) { _, value in
      guard active, let value, let receipt = model.quickMathFeedback?.receipt else { return }
      SoundEffects.shared.play(receipt.correct ? .correct : .incorrect, scope: audioScope, event: "\(game.startsAt).\(value)")
      if !receipt.correct && !reduceMotion {
        shake = 0
        withAnimation(.linear(duration: 0.26)) { shake = 1 }
      }
    }
    .sensoryFeedback(trigger: model.quickMathFeedback?.receipt.index) { _, index in
      active && index != nil && model.quickMathFeedback?.receipt.correct == true ? .impact(weight: .light) : nil
    }
    .task(id: "\(game.startsAt):\(room.status)") {
      if room.mode == "solo" {
        history = try? await model.api.quickMathHistory(excluding: room.code)
      }
    }
  }

  private func board(now: Double) -> some View {
    let time = max(0, game.endsAt - max(now, game.startsAt))
    let seconds = Int(ceil(time / 1000))
    let countdown = Int(ceil((game.startsAt - now) / 1000))
    let feedback = model.quickMathFeedback.flatMap { $0.visibleUntil > now ? $0 : nil }
    let inTime = active && now >= game.startsAt && now < game.endsAt
    let question = inTime ? (feedback?.question ?? game.you?.question) : nil
    let receipt = feedback?.receipt ?? game.you?.receipt
    let answerFeedback = receipt?.index == question?.index ? receipt : nil
    let canChoose = model.connected && model.quickMathPending == nil && inTime &&
      question != nil && question?.index == game.you?.index && feedback == nil
    let progress = time / max(1, game.endsAt - game.startsAt)

    return VStack(spacing: 8) {
      HStack {
        Text("\(me?.correct ?? 0) correct").font(.headline.monospacedDigit())
          .accessibilityIdentifier("quickMathScore")
        Spacer(minLength: 4)
        Text("\(seconds)s").font(.title3.bold().monospacedDigit())
          .foregroundStyle(seconds <= 5 ? theme.orange : theme.ink)
          .accessibilityLabel("\(seconds) seconds remaining").accessibilityIdentifier("quickMathTimer")
      }
      ProgressView(value: min(1, progress))
        .tint(seconds <= 5 ? theme.orange : gameColor(0xA98641))
        .accessibilityHidden(true)
      HStack {
        if countdown > 0 {
          Text("Get ready")
        } else if now - game.startsAt < 550 && inTime {
          Text("GO").bold()
        } else if let question {
          Text("Question \(question.index)").monospacedDigit()
        }
        Spacer(minLength: 4)
        if let me, room.mode != "solo" {
          Text("Place \(me.rank)").monospacedDigit()
        } else if let best = history?.bestScore {
          Text("Best \(best)").monospacedDigit()
        }
      }
      .font(.caption).foregroundStyle(theme.muted).frame(minHeight: 18)
      prompt(countdown: countdown, question: question, expired: time <= 0, justStarted: now - game.startsAt < 550)
        .frame(maxWidth: .infinity, minHeight: min(expressionHeight, 96))
      LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible())], spacing: 8) {
        ForEach(0..<4, id: \.self) { index in
          let value = question?.options.indices.contains(index) == true ? question?.options[index] : nil
          answer(value, position: index, feedback: answerFeedback, enabled: canChoose) {
            if let question { model.selectQuickMath(index, questionIndex: question.index) }
          }
        }
      }
      ZStack(alignment: .leading) {
        Text("Next question…").hidden().accessibilityHidden(true)
        if let until = answerFeedback?.lockedUntil, until > now {
          Label("Incorrect · Next in 1s", systemImage: "clock").foregroundStyle(theme.orange)
            .accessibilityIdentifier("quickMathCooldown")
        } else if question?.index != game.you?.index && inTime {
          Text("Next question…").foregroundStyle(theme.muted)
        }
      }
      .font(.caption.weight(.semibold))
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  @ViewBuilder private func prompt(countdown: Int, question: QuickMathQuestion?, expired: Bool, justStarted: Bool) -> some View {
    if !active {
      Text("Your timer keeps running.").font(.headline)
    } else if countdown > 0 {
      Text(countdown.formatted()).font(.system(.largeTitle, design: .monospaced, weight: .heavy))
        .accessibilityIdentifier("quickMathCountdown")
    } else if let question {
      Text(question.expression + " = ?")
        .font(.system(.largeTitle, design: .monospaced, weight: .heavy))
        .lineLimit(1).minimumScaleFactor(0.46)
        .accessibilityLabel(question.spoken)
        .accessibilityIdentifier("quickMathExpression")
        .privacySensitive()
    } else {
      Text(expired ? "Time’s up!" : justStarted ? "GO" : "Waiting for the question…").font(.headline)
    }
  }

  private func answer(
    _ value: Int?, position: Int, feedback: QuickMathReceipt?, enabled: Bool, select: @escaping () -> Void
  ) -> some View {
    let correct = feedback?.correctOption == position
    let wrong = feedback?.selected == position && !correct
    let pending = model.quickMathPending?.option == position
    let fill = correct ? theme.quickMathSuccess : wrong ? theme.pink : pending ? theme.blue : theme.surface
    return Button(action: select) {
      Text(value?.formatted() ?? "—")
        .font(.system(.title2, design: .monospaced, weight: .bold))
        .lineLimit(1).minimumScaleFactor(0.58)
        .padding(.horizontal, 19)
        .frame(maxWidth: .infinity, minHeight: min(answerHeight, 78))
        .foregroundStyle(correct && !theme.isGameNight ? theme.printInk : theme.ink)
        .battleCard(fill, radius: theme.controlRadius)
        .overlay(alignment: .topTrailing) {
          if correct || wrong || pending {
            Image(systemName: correct ? "checkmark" : wrong ? "xmark" : "circle.dotted")
              .font(.caption.bold()).padding(5).accessibilityHidden(true)
          }
        }
        .modifier(MemoryTileShake(progress: wrong ? shake : 0))
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain).disabled(!enabled)
    .accessibilityHidden(value == nil)
    .accessibilityValue(correct ? "Correct answer" : wrong ? "Incorrect answer" : pending ? "Submitting" : "")
    .accessibilityIdentifier("quickMathAnswer.\(position)")
  }

  private var leaderboard: some View {
    let visible = (room.players.filter { $0.id == model.playerID } +
      room.players.filter { $0.id != model.playerID }).prefix(4)
    return VStack(alignment: .leading, spacing: 5) {
      Text("Live scores").font(.subheadline.bold()).accessibilityAddTraits(.isHeader)
      ForEach(Array(visible)) { player in
        if let score = game.players.first(where: { $0.playerId == player.id }) {
          HStack(spacing: 7) {
            PlayerAvatar(name: player.name, avatarId: player.avatarId, size: 23)
            Text(player.name).lineLimit(1)
            Spacer(minLength: 4)
            Text("#\(score.rank)  ·  \(score.correct)").monospacedDigit().bold()
          }
          .font(.caption)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel("\(player.name), place \(score.rank), \(score.correct) correct")
        }
      }
      if room.players.count > visible.count {
        Text("+\(room.players.count - visible.count) more players")
          .font(.caption).foregroundStyle(theme.muted)
      }
    }.padding(10).battleCard(theme.surface, radius: theme.controlRadius)
  }

  private var results: some View {
    VStack(alignment: .leading, spacing: 12) {
      ResultHero(title: resultTitle, identifier: "quickMathResult")
      if let me {
        ResultScoreCard(name: room.mode == "solo" ? "Final score" : "Your score",
          value: me.correct.formatted(), detail: "Correct answers", color: theme.quickMathGame)
        Text("\(me.correct) correct · \(me.incorrect) incorrect · \(me.accuracy) accuracy")
          .font(.subheadline.monospacedDigit())
        if room.mode == "solo", let best = history?.bestScore {
          let eligible = room.players.contains { $0.id == model.playerID && !$0.forfeited }
          let improvement = history?.previousBest.map { eligible && me.correct == best ? max(0, best - $0) : 0 }
          Label(improvement.map { $0 > 0 ? "New best · \(best) correct (+\($0))" : "Solo best · \(best) correct" }
            ?? "Solo best · \(best) correct", systemImage: "star.fill")
            .font(.headline)
        }
      }
      if room.mode != "solo" {
        FinalRankings(room: room) { standing, player in
          if let score = game.players.first(where: { $0.playerId == standing.playerId }) {
            RankedResultRow(standing: standing, player: player, score: "\(score.correct) correct",
              detail: "\(score.accuracy) accuracy")
          }
        }
      }
      if let me {
        ShareLink(item: "Brain Battle · Quick Math\n\(me.correct) correct · \(me.accuracy) accuracy") {
          Label("Share Results", systemImage: "square.and.arrow.up")
        }.buttonStyle(BattleButtonStyle(secondary: true))
      }
    }
  }

  private var resultTitle: String {
    if room.mode == "solo" { return "Sprint complete" }
    let winners = game.players.filter { score in
      score.rank == 1 && room.players.contains { $0.id == score.playerId && !$0.forfeited }
    }
    if winners.count > 1 { return "It’s a draw!" }
    guard let winner = winners.first else { return "Match complete" }
    if winner.playerId == model.playerID { return "You won!" }
    let name = room.players.first { $0.id == winner.playerId }?.name ?? "Your rival"
    return "\(name) won!"
  }
}
