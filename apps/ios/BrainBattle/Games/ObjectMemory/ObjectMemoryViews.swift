import SwiftUI

struct ObjectMemoryInstructions: View {
  @Environment(\.battleTheme) private var theme

  var body: some View {
    Text("Memorize the objects, then decide if each exact object appeared. Look for different details. A wrong answer or a six-second timeout costs one of your three lives.")
      .font(.subheadline).foregroundStyle(theme.muted)
  }
}

struct ObjectMemoryMenuView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.battleTheme) private var theme
  @State private var history: ObjectMemoryHistory?
  @State private var error: String?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        GameArtwork(game: .objectMemory, size: 88)
        Text("Object Memory").font(theme.display()).accessibilityAddTraits(.isHeader)
        ObjectMemoryInstructions()
        Button("Practice Solo") { SoundEffects.shared.menu(); GameLauncher.select(.objectMemory, mode: .solo, app: app) }
          .buttonStyle(BattleButtonStyle()).disabled(app.busy)
        Button("Play with Friends") { SoundEffects.shared.menu(); GameLauncher.select(.objectMemory, mode: .live, app: app) }
          .buttonStyle(BattleButtonStyle(secondary: true)).disabled(app.busy)
        if let history {
          Label("Solo best · Level \(history.bestLevel)", systemImage: "star.fill").font(.headline)
          Text("Most correct · \(history.bestCorrect)").font(.subheadline)
          ForEach(history.games) { game in
            Button { app.path.append(.liveRoom(game.code, solo: game.mode == "solo")) } label: {
              HStack {
                VStack(alignment: .leading) {
                  Text(game.mode == "solo" ? "Solo practice" : "Play with friends").font(.headline)
                  Text(Date(timeIntervalSince1970: game.updatedAt / 1000), style: .date)
                    .font(.caption).foregroundStyle(theme.muted)
                }
                Spacer(minLength: 8)
                Text(game.completed ? "Level \(game.level) · \(game.correct) correct" : "Resume")
                  .font(.subheadline.bold()).multilineTextAlignment(.trailing)
              }.padding(12).battleCard(theme.surface, radius: theme.controlRadius)
            }.buttonStyle(.plain)
          }
        } else if error == nil {
          ProgressView("Loading history…")
        }
        if let problem = error ?? app.error { ErrorNotice(message: problem) }
      }.padding(theme.pageInset).frame(maxWidth: theme.contentWidth)
    }
    .frame(maxWidth: .infinity).background(theme.paper)
    .navigationTitle("Object Memory").navigationBarTitleDisplayMode(.inline)
    .task { await loadHistory() }
    .refreshable { await loadHistory() }
  }

  private func loadHistory() async {
    do {
      history = try await APIClient(baseURL: app.configuration.apiURL).objectMemoryHistory()
      error = nil
    } catch { self.error = error.localizedDescription }
  }
}

struct ObjectMemoryRoomContent: View {
  @Environment(\.battleTheme) private var theme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var audioScope = UUID()
  @State private var shake: CGFloat = 0
  @State private var history: ObjectMemoryHistory?
  let model: LiveRoomModel
  let room: LiveSnapshot
  let game: ObjectMemoryGame
  let active: Bool

  private var me: ObjectMemoryProgress? { game.players.first { $0.playerId == model.playerID } }
  private var ghostPoints: Int? { room.ghostPoints(for: model.playerID) }
  private var feedbackID: String? {
    game.you?.feedback.map { "\(game.stageStartedAt).\(game.level).\($0.index)" }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if room.status == "completed" {
        results
      } else if let clock = model.clock {
        statusHeader
        TimelineView(.animation(minimumInterval: reduceMotion ? 0.15 : 0.05, paused: !active)) { _ in
          let now = clock.milliseconds()
          if !active {
            Label("Your timer keeps running.", systemImage: "eye.slash").font(.headline)
          } else if game.phase == "review" {
            review(now: now)
          } else if (me?.lives ?? 0) == 0 && ghostPoints == nil && game.you?.feedback == nil {
            waiting(eliminated: true)
          } else if now < game.memorizeAt {
            VStack(spacing: 14) {
              GameArtwork(game: .objectMemory, size: 92)
              Text("Get ready").font(theme.display(.title2))
              Text(seconds(until: game.memorizeAt, from: now).formatted())
                .font(.system(.largeTitle, design: .monospaced, weight: .heavy))
                .accessibilityIdentifier("objectMemoryCountdown")
            }.frame(maxWidth: .infinity)
          } else if now < game.recognizeAt, game.phase == "study" {
            memorize(now: now)
          } else if game.phase == "recognition" && me?.waiting == true && game.you?.feedback == nil {
            waiting(eliminated: false)
          } else {
            recognize(now: now)
          }
        }
        if room.mode != "solo" { playerProgress }
      } else {
        ProgressView("Synchronizing Object Memory…")
      }
    }
    .onAppear { if active { SoundEffects.shared.begin(audioScope) } }
    .onChange(of: active) { _, active in
      if active { SoundEffects.shared.begin(audioScope) } else { SoundEffects.shared.end(audioScope) }
    }
    .onDisappear { SoundEffects.shared.end(audioScope) }
    .onChange(of: feedbackID) { _, key in
      guard active, let key, let feedback = game.you?.feedback else { return }
      if feedback.correct {
        SoundEffects.shared.play(.correct, scope: audioScope, event: key)
      } else {
        if feedback.selected != nil {
          SoundEffects.shared.play(.incorrect, scope: audioScope, event: key)
        }
        if !reduceMotion {
          shake = 0
          withAnimation(.linear(duration: 0.26)) { shake = 1 }
        }
      }
    }
    .sensoryFeedback(trigger: feedbackID) { _, new in
      guard active, new != nil, let feedback = game.you?.feedback else { return nil }
      return feedback.correct ? .impact(weight: .light) : .error
    }
    .task(id: room.status) {
      if room.mode == "solo", room.status == "completed" {
        history = try? await model.api.objectMemoryHistory()
      }
    }
  }

  private var statusHeader: some View {
    HStack {
      Text("Level \(game.level)").font(theme.display(.title3))
        .accessibilityIdentifier("objectMemoryLevel")
      Spacer(minLength: 8)
      if let ghostPoints {
        GhostBadge(points: ghostPoints)
      } else {
        HStack(spacing: 4) {
          ForEach(0..<3, id: \.self) { index in
            Image(systemName: index < (me?.lives ?? 0) ? "heart.fill" : "heart")
              .foregroundStyle(index < (me?.lives ?? 0) ? theme.orange : theme.muted)
          }
        }.accessibilityElement(children: .ignore)
          .accessibilityLabel("\(me?.lives ?? 0) lives remaining")
          .accessibilityIdentifier("objectMemoryLives")
      }
    }
  }

  private func memorize(now: Double) -> some View {
    let collection = game.you?.collection ?? []
    let count = collection.count > 6 ? 4 : 3
    let total = max(1, game.recognizeAt - game.memorizeAt)
    let remaining = max(0, game.recognizeAt - now)
    return VStack(alignment: .leading, spacing: 8) {
      Text("Remember these exact objects.").font(.headline).accessibilityAddTraits(.isHeader)
      ProgressView(value: min(1, remaining / total)).tint(theme.purple)
        .accessibilityLabel("\(seconds(until: game.recognizeAt, from: now)) seconds to memorize")
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 5), count: count), spacing: 5) {
        ForEach(Array(collection.enumerated()), id: \.offset) { index, object in
          ObjectMemoryArtwork(object: object).accessibilityIdentifier("objectMemoryStudy.\(index)")
        }
      }.frame(maxWidth: 420).privacySensitive()
    }
  }

  private func recognize(now: Double) -> some View {
    let turn = game.you?.turn.flatMap { $0.deadline > now ? $0 : nil }
    let feedback = game.you?.feedback.flatMap { $0.until > now ? $0 : nil }
    let object = turn?.object ?? feedback?.object
    let index = turn?.index ?? feedback?.index
    let enabled = active && turn != nil && model.connected && model.objectMemoryPending == nil
    return VStack(spacing: 8) {
      Text("Did you see this exact object?")
        .font(.headline).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
      HStack {
        Text(index.map { "Object \($0) of \(game.questionCount)" } ?? "Object recognition")
        Spacer(minLength: 8)
        if let turn {
          Text("\(seconds(until: turn.deadline, from: now))s")
            .accessibilityLabel("\(seconds(until: turn.deadline, from: now)) seconds to answer")
        }
      }.font(.subheadline.monospacedDigit()).foregroundStyle(theme.muted)
      ZStack {
        Color.clear
        if let object {
          ObjectMemoryArtwork(object: object).privacySensitive()
            .accessibilityIdentifier("objectMemoryRecognition")
        }
      }.frame(width: 156, height: 156)
      HStack(spacing: 10) {
        answer(seen: false, turn: turn, feedback: feedback, enabled: enabled)
        answer(seen: true, turn: turn, feedback: feedback, enabled: enabled)
      }
      ZStack(alignment: .leading) {
        Text("One life lost").hidden().accessibilityHidden(true)
        if let feedback {
          if feedback.correct {
            Label("Correct", systemImage: "checkmark").accessibilityIdentifier("objectMemoryFeedback")
          } else if feedback.ghostAnswer == true {
            Label(feedback.selected == nil ? "Time’s up" : "Incorrect", systemImage: "xmark.circle")
              .foregroundStyle(theme.orange).accessibilityIdentifier("objectMemoryFeedback")
          } else {
            Label(feedback.selected == nil ? "Time’s up · One life lost" : "One life lost", systemImage: "heart.slash")
              .foregroundStyle(theme.orange).accessibilityIdentifier("objectMemoryFeedback")
          }
        }
      }.font(.footnote.bold()).frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private func answer(seen: Bool, turn: ObjectMemoryGame.Turn?, feedback: ObjectMemoryGame.Feedback?, enabled: Bool) -> some View {
    let selected = feedback?.selected == seen
    let wrong = selected && feedback?.correct == false
    let pending = model.objectMemoryPending?.seen == seen
    return Button {
      if let turn { model.selectObjectMemory(seen: seen, level: game.level, index: turn.index) }
    } label: {
      HStack(spacing: 6) {
        if selected || pending {
          Image(systemName: pending ? "circle.dotted" : wrong ? "xmark" : "checkmark").accessibilityHidden(true)
        }
        Text(seen ? "Yes" : "No")
      }.font(.headline)
        .frame(maxWidth: .infinity, minHeight: 52)
        .foregroundStyle(theme.ink)
        .battleCard(wrong ? theme.pink : selected ? theme.mint : pending ? theme.blue : theme.surface,
          radius: theme.controlRadius)
        .modifier(MemoryTileShake(progress: wrong ? shake : 0))
        .contentShape(Rectangle())
    }.buttonStyle(.plain).disabled(!enabled)
      .accessibilityValue(selected ? (wrong ? "Incorrect" : "Correct") : pending ? "Submitting" : "")
      .accessibilityIdentifier(seen ? "objectMemoryYes" : "objectMemoryNo")
  }

  private func waiting(eliminated: Bool) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(eliminated ? "Spectating" : "Level complete")
        .font(theme.display(.title2))
      if ghostPoints == nil {
        Text("\(me?.correct ?? 0) correct · \(me?.lives ?? 0) lives left")
          .font(.subheadline.monospacedDigit())
      }
      Text("The survivors are finishing this level.").font(.subheadline).foregroundStyle(theme.muted)
    }.accessibilityIdentifier("objectMemoryWaiting")
  }

  private func review(now: Double) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Level \(game.level) complete").font(theme.display(.title2))
      if let me, ghostPoints == nil {
        Text("\(me.levelCorrect) correct this level · \(me.lives) lives left").font(.subheadline.monospacedDigit())
      }
      if room.progressionGate == nil, let next = game.reviewUntil {
        Text("Next level in \(seconds(until: next, from: now))")
          .font(.headline.monospacedDigit()).accessibilityIdentifier("objectMemoryReview")
      }
    }
  }

  private var playerProgress: some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(game.phase == "review" ? "Level summary" : "Around the room").font(.subheadline.bold())
      if room.hasGhosts {
        LiveRankingRows(room: room) { standing, player in
          let progress = game.players.first { $0.playerId == standing.playerId }
          let score = standing.ghostPoints == nil ? "\(progress?.lives ?? 0) lives"
            : "\(progress?.correct ?? 0) correct"
          RankedResultRow(standing: standing, player: player, score: score)
        }
      } else {
        ForEach(room.players) { player in
          if let progress = game.players.first(where: { $0.playerId == player.id }) {
            HStack(spacing: 8) {
              PlayerAvatar(name: player.name, avatarId: player.avatarId, size: 24)
              Text(player.name).lineLimit(1)
              Spacer(minLength: 6)
              if game.phase == "review" {
                Text("\(progress.levelCorrect) correct · \(progress.lives) lives")
              } else {
                Text(player.forfeited ? "Left" : progress.lives == 0 ? "Spectating" :
                  progress.waiting ? "Ready for next level" : "\(progress.lives) lives")
              }
            }.font(.caption)
          }
        }
      }
    }.padding(10).battleCard(theme.surface, radius: theme.controlRadius)
  }

  private var results: some View {
    VStack(alignment: .leading, spacing: 12) {
      ResultHero(title: resultTitle, identifier: "objectMemoryResult")
      if let me {
        Text("Level \(me.levelReached) · \(me.correct) correct").font(theme.display(.title2))
        Text("\(me.incorrect) incorrect · \(me.accuracy) accuracy · \(me.lives) lives left")
          .font(.subheadline.monospacedDigit())
        if room.mode != "solo" { Text("Final placement · #\(me.rank)").font(.subheadline.bold()) }
      }
      if room.mode != "solo" { ObjectMemoryRankings(room: room, game: game) }
      if let history {
        Label("Solo best · Level \(history.bestLevel)", systemImage: "star.fill").font(.headline)
        Text("Most correct · \(history.bestCorrect)").font(.subheadline)
      }
      if let me {
        ShareLink(item: "Brain Battle · Object Memory\nLevel \(me.levelReached) · \(me.correct) correct · \(me.accuracy) accuracy") {
          Label("Share Results", systemImage: "square.and.arrow.up")
        }.buttonStyle(BattleButtonStyle(secondary: true))
      }
    }
  }

  private var resultTitle: String {
    if room.mode == "solo" { return "Run complete" }
    let leaders = game.players.filter { score in
      score.rank == 1 && room.players.contains { $0.id == score.playerId && !$0.forfeited }
    }
    if leaders.count > 1 { return "It’s a draw!" }
    guard let leader = leaders.first else { return "Match complete" }
    if leader.playerId == model.playerID { return "You won!" }
    return "\(room.players.first { $0.id == leader.playerId }?.name ?? "Your rival") won!"
  }

  private func seconds(until end: Double, from now: Double) -> Int {
    max(0, Int(ceil((end - now) / 1000)))
  }
}

struct ObjectMemoryRankings: View {
  let room: LiveSnapshot
  let game: ObjectMemoryGame

  var body: some View {
    FinalRankings(room: room) { standing, player in
      if let score = game.players.first(where: { $0.playerId == standing.playerId }) {
        RankedResultRow(
          standing: standing,
          player: player,
          score: "Level \(score.levelReached) · \(score.correct) correct",
          detail: "\(score.accuracy) accuracy · \(score.lives) lives"
        )
      }
    }
  }
}
