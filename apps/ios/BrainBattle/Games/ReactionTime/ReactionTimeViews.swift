import SwiftUI

struct ReactionTimeMenuView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @State private var history: ReactionHistory?
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        GameArtwork(game: .reaction, size: 88)
        Text("Reaction Time").font(.system(.largeTitle, design: theme.displayDesign, weight: .bold))
        Text("Wait for green, then tap. Five attempts. Lowest average wins.").font(.subheadline)
          .foregroundStyle(theme.muted)
        Button("Start Solo Practice") { SoundEffects.shared.menu(); startSolo() }.buttonStyle(BattleButtonStyle())
          .disabled(busy).accessibilityIdentifier("reactionSolo")
        Button("Play with Friends") { SoundEffects.shared.menu(); app.path.append(.reactionLiveMenu) }
          .buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("reactionLive")
        if busy { ProgressView("Preparing your game…") }
        if let history {
          if let best = history.bestAverageMs {
            Label("Solo & Friends best · \(ReactionTimeText.average(best)) ms", systemImage: "trophy.fill")
              .font(.title3.bold()).accessibilityIdentifier("reactionPersonalBest")
          }
          if !history.games.isEmpty { Text("Recent Reaction Time games").font(.headline) }
          ForEach(history.games) { game in
            Button {
              app.path.append(.liveRoom(game.code, solo: game.mode == "solo"))
            } label: {
              HStack {
                VStack(alignment: .leading, spacing: 4) {
                  Text(game.mode == "solo" ? "Solo" : "Friends")
                    .font(.headline)
                  Text(
                    game.averageMs.map { "\(ReactionTimeText.average($0)) ms average" }
                      ?? "\(game.attempts)/5 attempts"
                  ).font(.subheadline)
                  Text(Date(timeIntervalSince1970: game.updatedAt / 1000), style: .date)
                    .font(.caption).foregroundStyle(theme.muted)
                }
                Spacer()
                Text(game.completed ? "Results" : "Resume").font(.caption.bold())
                Image(systemName: "chevron.right").font(.caption)
              }.padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius: 20))
            }.buttonStyle(.plain)
          }
        }
        if let error { ErrorNotice(message: error) }
      }.padding(22).frame(maxWidth: 560)
    }.frame(maxWidth: .infinity).background(theme.paper).navigationBarTitleDisplayMode(
      .inline
    ).navigationTitle("Reaction Time")
      .task {
        do {
          history = try await APIClient(baseURL: app.configuration.apiURL).reactionHistory()
        } catch { self.error = error.localizedDescription }
      }
  }
  private func startSolo() {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        let api = APIClient(baseURL: app.configuration.apiURL)
        _ = try await api.session()
        let room = try await api.createReactionSolo()
        app.path.append(.liveRoom(room.code, solo: true))
      } catch { self.error = error.localizedDescription }
    }
  }
}

struct ReactionTimeRoomContent: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Bindable var model: LiveRoomModel
  let room: LiveSnapshot
  let active: Bool
  @State private var best: Double?
  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      if let player = model.reactionPlayer {
        if player.phase == "finished" {
          results(player)
        } else {
          HStack {
            Text("Attempt \(min(5, player.completedAttempts + 1))/5")
              .font(.system(.title2, design: .rounded, weight: .bold))
              .accessibilityIdentifier("reactionAttempt")
            Spacer()
            HStack(spacing: 6) {
              ForEach(0..<5) { index in
                Circle().fill(
                  index < player.completedAttempts ? theme.orange : theme.lavender
                )
                .frame(width: 12, height: 12)
              }
            }.accessibilityLabel("\(player.completedAttempts) of 5 attempts scored")
          }
          if let reveal = room.reaction?.reveal {
            VStack(alignment: .leading, spacing: 12) {
              Text("Attempt \(reveal.attempt) results").font(.headline)
              ForEach(reveal.players) { result in
                HStack(spacing: 10) {
                  PlayerAvatar(name: room.players.first { $0.id == result.playerId }?.name ?? "Player",
                    avatarId: room.players.first { $0.id == result.playerId }?.avatarId, size: 32)
                  Text(room.players.first { $0.id == result.playerId }?.name ?? "Player")
                  Spacer()
                  Text(ReactionTimeText.elapsed(result.milliseconds, outcome: result.outcome)).bold().monospacedDigit()
                }
              }
              if room.progressionGate == nil, let next=room.reaction?.nextAt,let clock=model.clock {
                SharedReviewCountdown(nextAt:next,clock:clock,destination:"Next attempt")
              }
            }.padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius:22))
          } else if let authorization = player.active {
            if active && model.connected && model.reactionArmedToken == authorization.token {
              ReactionTapArea(
                waitMs: authorization.waitMs,
                scheduledGreenAt: authorization.greenAt.map {
                  ProcessInfo.processInfo.systemUptime
                    + ($0 - (model.clock?.milliseconds() ?? room.serverNow)) / 1000
                },
                remoteCue: authorization.remoteCue == true
              ) { outcome, ms in
                model.submitReaction(outcome: outcome, milliseconds: ms)
              }.id(authorization.token)
                .frame(height: min(470, max(250, UIScreen.main.bounds.height * 0.46)))
                .transaction { $0.animation = nil }
            } else {
              ProgressView("Saving interrupted attempt…").frame(maxWidth: .infinity, minHeight: 210)
            }
          } else {
            VStack(spacing: 18) {
              if let last = player.attempts?.last {
                Text(
                  last.outcome == "early"
                    ? "Too Soon!" : last.valid ? "Quick thinking." : "Attempt interrupted"
                )
                .font(.title2.bold()).accessibilityIdentifier("reactionFeedback")
                Text(ReactionTimeText.elapsed(last.milliseconds, outcome: last.outcome)).font(
                  .system(size: last.valid ? 58 : 34, weight: .bold, design: .rounded)
                )
                .monospacedDigit().accessibilityIdentifier("reactionMilliseconds")
                if !last.valid {
                  Text(penaltyMessage(last.outcome)).font(.subheadline).multilineTextAlignment(
                    .center)
                }
              } else {
                Image(systemName: "bolt.fill").font(.system(size: 56)).foregroundStyle(
                  theme.orange)
                Text("Ready for a quick five?").font(.title2.bold())
                Text("Start below, wait for green, then tap the large area.")
                  .multilineTextAlignment(.center)
              }
              if room.reaction?.shared == true {
                Label("The next attempt starts together", systemImage: "person.2").font(
                  .subheadline)
              } else {
                TimelineView(.animation(minimumInterval: 0.1)) { _ in
                  Button(player.completedAttempts == 0 ? "Start Attempt" : "Next Attempt") {
                    Task { await model.beginReaction() }
                  }.buttonStyle(BattleButtonStyle())
                    .disabled(
                      !active || !model.connected || model.reactionStarting || model.reactionSending
                        || model.reactionPending != nil
                        || (model.clock?.milliseconds() ?? 0) < (player.nextAt ?? 0)
                    )
                    .accessibilityIdentifier("reactionStart")
                }
              }
            }.padding(24).frame(maxWidth: .infinity)
              .background(theme.surface, in: RoundedRectangle(cornerRadius: 28))
              .animation(
                reduceMotion ? nil : .easeOut(duration: 0.15), value: player.completedAttempts)
          }

        }
        if player.phase != "finished", player.completedAttempts > 0 {
          HStack {
            Text("Average · \(ReactionTimeText.average(player.averageMs)) ms")
            Spacer()
            Text(player.fastestMs.map { "Fastest valid · \($0) ms" } ?? "No valid tap yet")
          }.font(.caption).foregroundStyle(theme.muted)
        }
        if model.reactionPending != nil {
          Button("Retry Saving") { Task { await model.flushReaction() } }
            .buttonStyle(BattleButtonStyle(secondary: true)).disabled(model.reactionSending)
        }
        if room.reaction?.reveal == nil && room.mode != "solo" && room.status != "completed" {
          leaderboard
        }
      }
    }.sensoryFeedback(.selection, trigger: model.reactionPlayer?.completedAttempts)
      .onChange(of: active) { _, value in if !value { model.interruptReaction() } }
      .onChange(of: model.connected) { _, value in if !value { model.interruptReaction() } }
      .task(id: room.status) {
        if room.status == "completed" {
          best = try? await model.api.reactionHistory().bestAverageMs
        }
      }
  }
  private func penaltyMessage(_ outcome: String) -> String {
    switch outcome {
    case "early": "You tapped red. Wait for TAP! next time. This attempt counts as 1,000 ms."
    case "timeout": "The reaction window expired. This attempt counts as 1,000 ms."
    case "invalid": "That timing could not be validated. This attempt counts as 1,000 ms."
    case "deadline": "The match deadline passed. Unplayed attempts count as 1,000 ms each."
    case "left": "You left this game. Unplayed attempts count as 1,000 ms each."
    default: "The attempt was interrupted. This attempt counts as 1,000 ms."
    }
  }
  private func results(_ player: ReactionPlayer) -> some View {
    VStack(alignment: .leading, spacing: 18) {
      ResultHero(title: resultTitle, identifier: "reactionGameOver")
      if room.mode != "solo" && room.status == "completed" {
        if room.isHeadToHead {
          LiveResultComparison(room: room, playerID: model.playerID)
        } else {
          FinalRankings(room: room) { standing, participant in
            let result = room.reaction?.players.first { $0.playerId == standing.playerId }
            RankedResultRow(
              standing: standing,
              player: participant,
              score: result?.averageMs.map { "\(ReactionTimeText.average($0)) ms average" } ?? "—",
              detail: result?.fastestMs.map { "Fastest valid · \($0) ms" } ?? "No valid reactions"
            )
          }
        }
      }
      Text("\(ReactionTimeText.average(player.averageMs)) ms")
        .font(.system(size: 58, weight: .bold, design: .rounded)).monospacedDigit()
        .accessibilityIdentifier("reactionAverage")
      Text("Five-attempt average · Lower is better").font(.headline)
      Text("Each penalty adds 1,000 ms to the five-attempt total.")
        .font(.subheadline).foregroundStyle(theme.muted)
      Text(
        player.fastestMs.map { "Fastest valid reaction · \($0) ms" }
          ?? "No valid reactions this game"
      )
      .accessibilityIdentifier("reactionFastest")
      ForEach(player.attempts ?? []) { attempt in
        HStack {
          Text("Attempt \(attempt.attempt)")
          if !attempt.valid {
            Text(attempt.outcome == "early" ? "Too soon" : attempt.outcome.capitalized)
              .font(.caption).foregroundStyle(theme.muted)
          }
          Spacer()
          Text(ReactionTimeText.elapsed(attempt.milliseconds, outcome: attempt.outcome)).monospacedDigit().bold()
        }
      }
      if let last = player.attempts?.last, !last.valid {
        Text(penaltyMessage(last.outcome)).font(.caption).foregroundStyle(theme.muted)
      }
      if let best {
        Label(
          player.finishReason == "complete" && (player.averageMs ?? .infinity) <= best
            ? "Solo & Friends best · \(ReactionTimeText.average(best)) ms!"
            : "Solo & Friends best · \(ReactionTimeText.average(best)) ms",
          systemImage: "star.fill"
        ).font(.headline)
      }
      if room.status != "completed" {
        Text(
          "Your friends are finishing. Your results are saved."
        )
        .font(.subheadline).foregroundStyle(theme.muted)
      }
      ShareLink(
        item:
          "Brain Battle · Reaction Time\n\(app.profile?.name ?? "You"): \(ReactionTimeText.average(player.averageMs)) ms average"
      ) {
        Label("Share Results", systemImage: "square.and.arrow.up")
      }.buttonStyle(BattleButtonStyle(secondary: true))
    }.frame(maxWidth: .infinity)
  }
  private var resultTitle: String {
    guard room.status == "completed", room.mode != "solo" else { return "Five taps. One result." }
    let winners = room.standings.filter { standing in
      standing.rank == 1 && room.players.first(where:{$0.id == standing.playerId})?.forfeited != true
    }
    if winners.isEmpty { return "Match ended." }
    if winners.count > 1 {
      return winners.contains{$0.playerId == model.playerID}
        ? "A shared victory." : "\(winners.count) players tied for first"
    }
    let winningName = room.players.first { $0.id == winners.first?.playerId }?.name ?? "Your Friend"
    return winners.first?.playerId == model.playerID
      ? "Fastest in the room!" : "\(winningName) wins!"
  }
  private var leaderboard: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text(room.status == "completed" ? "Final leaderboard" : "Around the room").font(.headline)
      ForEach(
        room.standings.sorted { $0.rank == $1.rank ? $0.playerId < $1.playerId : $0.rank < $1.rank }
      ) { standing in
        let player = room.reaction?.players.first { $0.playerId == standing.playerId }
        HStack {
          if room.status == "completed" {
            Text("\(standing.rank)").font(.title2.bold())
            if standing.rank == 1 {
              Image(systemName: "crown.fill").foregroundStyle(theme.orange)
            }
          }
          VStack(alignment: .leading) {
            PlayerAvatar(
              name: "Player", avatarId: room.players.first { $0.id == standing.playerId }?.avatarId,
              size: 32)
            Text(room.players.first { $0.id == standing.playerId }?.name ?? "Player").font(
              .headline)
            if player?.finishReason == "left" { Text("Forfeited").font(.caption) }
            if room.status == "completed" {
              Text(player?.fastestMs.map { "Fastest valid · \($0) ms" } ?? "No valid reactions")
                .font(.caption).foregroundStyle(theme.muted)
            }
          }
          Spacer()
          Text(
            room.status == "completed"
              ? "\(ReactionTimeText.average(player?.averageMs)) ms average"
              : "\(player?.completedAttempts ?? 0)/5"
          ).monospacedDigit().bold()
        }
      }
    }.padding(20).background(theme.surface, in: RoundedRectangle(cornerRadius: 24))
  }
}
