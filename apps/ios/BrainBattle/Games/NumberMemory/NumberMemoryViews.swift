import SwiftUI

struct NumberMemoryMenuView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @State private var history: NumberMemoryHistory?
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        GameArtwork(game: .number, size: 88)
        Text("Number Memory").font(.system(.largeTitle, design: theme.displayDesign, weight: .bold))
        Text("Remember the number and type it back. Each correct answer adds a digit.").font(
          .subheadline
        ).foregroundStyle(theme.muted)
        Button("Start Solo Practice") { SoundEffects.shared.menu(); startSolo() }.buttonStyle(BattleButtonStyle())
          .disabled(busy).accessibilityIdentifier("numberSolo")
        Button("Play with Friends") { SoundEffects.shared.menu(); app.path.append(.numberLiveMenu) }
          .buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("numberLive")
        if busy { ProgressView("Preparing your number…") }
        if let history {
          Label("Solo & Friends best · Level \(history.bestLevel)", systemImage: "trophy.fill")
            .font(.system(.title3, design: .rounded, weight: .bold))
            .accessibilityIdentifier("numberPersonalBest")
          if !history.games.isEmpty { Text("Recent Number Memory games").font(.headline) }
          ForEach(history.games) { game in
            Button {
              app.path.append(.liveRoom(game.code, solo: game.mode == "solo"))
            } label: {
              HStack {
                VStack(alignment: .leading, spacing: 4) {
                  Text(game.mode == "solo" ? "Solo" : "Friends")
                    .font(.headline)
                  Text("Level \(game.level) completed").font(.subheadline)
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
    ).navigationTitle("Number Memory")
      .task {
        do {
          history = try await APIClient(baseURL: app.configuration.apiURL).numberHistory()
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
        let room = try await api.createNumberSolo()
        app.path.append(.liveRoom(room.code, solo: true))
      } catch { self.error = error.localizedDescription }
    }
  }
}

/// Fixed-width rows preserve every digit on compact iPhones, including very long numbers.
struct NumberDigitsView: View {
  let digits: String
  var body: some View {
    ViewThatFits(in: .horizontal) {
      Text(digits).font(.system(size: 64, weight: .bold, design: .monospaced))
        .fixedSize(horizontal: true, vertical: true)
      Text(digits).font(.system(size: 38, weight: .bold, design: .monospaced))
        .fixedSize(horizontal: true, vertical: true)
      Text(Self.rows(digits)).font(.system(size: 26, weight: .bold, design: .monospaced))
        .fixedSize(horizontal: false, vertical: true)
    }.multilineTextAlignment(.center).frame(maxWidth: .infinity)
      .accessibilityLabel(digits.map(String.init).joined(separator: ", "))
  }
  static func rows(_ digits: String, width: Int = 10) -> String {
    let chars = Array(digits)
    return stride(from: 0, to: chars.count, by: width).map {
      String(chars[$0..<min($0 + width, chars.count)])
    }.joined(separator: "\n")
  }
}

struct NumberMemoryRoomContent: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Bindable var model: LiveRoomModel
  let room: LiveSnapshot
  let active: Bool
  var safetyAction: (LivePlayer) -> AnyView = { _ in AnyView(EmptyView()) }
  @State private var bestLevel: Int?
  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      if let p = model.numberPlayer {
        if let reveal = room.numberMemory?.reveal, room.status != "completed" {
          VStack(alignment: .leading, spacing: 12) {
            Text("Level \(reveal.level) results").font(.title2.bold())
            Text("Correct number").font(.caption.bold())
            NumberDigitsView(digits: reveal.number)
            ForEach(reveal.players) { entry in
              HStack(spacing: 10) {
                PlayerAvatar(
                  name: room.players.first { $0.id == entry.playerId }?.name ?? "Player",
                  avatarId: room.players.first { $0.id == entry.playerId }?.avatarId, size: 36)
                VStack(alignment: .leading, spacing: 3) {
                  Text(room.players.first { $0.id == entry.playerId }?.name ?? "Player").font(
                    .subheadline.bold())
                  Text(
                    NumberAnswerComparison.highlighted(
                      original: reveal.number, answer: entry.answer ?? "")
                  ).font(.system(.title3, design: .monospaced))
                  if (entry.answer?.count ?? 0) != reveal.number.count {
                    Text("\(entry.answer?.count ?? 0) of \(reveal.number.count) digits").font(
                      .caption)
                  }
                }
                Spacer(minLength: 0)
                if let points = room.ghostPoints(for: entry.playerId) {
                  GhostBadge(points: points)
                } else {
                  Label(
                    entry.advances ? "Advances" : "Eliminated",
                    systemImage: entry.advances ? "checkmark.circle" : "xmark.circle"
                  ).font(.caption)
                }
              }
            }
            if room.progressionGate == nil, let clock=model.clock {
              SharedReviewCountdown(nextAt:reveal.nextAt,clock:clock,
                destination:reveal.players.filter(\.advances).count <= 1 ? "Final results" : "Next level")
            }
          }
          if room.hasGhosts { rankings }
        } else if p.phase == "finished", room.status != "completed",
          room.numberMemory?.elimination == true
        {
          if let points = room.ghostPoints(for: model.playerID) {
            GhostBadge(points: points)
            Text("Waiting for the survivors to finish this number.").font(.headline)
          } else {
            Text("Eliminated · Spectating the remaining players").font(.headline)
          }
        } else if room.status == "completed" || p.phase == "finished" {
          results(p)
        } else if let clock = model.clock {
          TimelineView(.animation(minimumInterval: 1.0 / 30)) { _ in
            let now = clock.milliseconds()
            let visibleUntil = model.numberVisibleUntil(p)
            let phase = p.phase(at: now, visibleUntil: visibleUntil)
            // Keep the memorization panel and the timed digits at the same contrast in both themes.
            let panelTheme = phase == "display" ? BattleTheme.puzzle : theme
            VStack(spacing: 20) {
              HStack {
                Text("Level \(p.level)").font(.title3.weight(.semibold))
                  .accessibilityIdentifier("numberLevel")
                Spacer()
                if let points = room.ghostPoints(for: model.playerID) {
                  GhostBadge(points: points)
                }
              }

              if !active {
                Label("Your timer continues.", systemImage: "eye.slash")
                  .frame(maxWidth: .infinity, minHeight: 160)
              } else if let end = room.numberMemory?.endsAt, now >= end {
                Text("Time’s up.").font(.headline).frame(minHeight: 160)
              } else {
                board(p, phase: phase, now: now, visibleUntil: visibleUntil)
              }
            }
            .foregroundStyle(panelTheme.ink)
            .padding(16).background(panelTheme.surface, in: RoundedRectangle(cornerRadius: 20))
              .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: phase == "cleared")
              .sensoryFeedback(.success, trigger: phase == "cleared")
          }
        } else {
          ProgressView("Synchronizing your number…")
        }
        if room.numberMemory?.reveal == nil && room.mode != "solo" && room.status != "completed" {
          rankings
        }
      }
    }.task(id: room.status) {
      if room.status == "completed" { bestLevel = try? await model.api.numberHistory().bestLevel }
    }
  }
  @ViewBuilder private func board(_ p: NumberMemoryPlayer, phase: String, now: Double, visibleUntil: Double) -> some View
  {
    switch phase {
    case "display":
      Text("Remember this number.").font(.headline)
      if let number = p.number {
        NumberDigitsView(digits: number).privacySensitive().accessibilityIdentifier(
          "numberToRemember")
      } else {
        Color.clear.frame(height: 80).accessibilityHidden(true)
      }
      GeometryReader { geometry in
        Capsule().fill(.white.opacity(0.7))
          .overlay(alignment: .leading) {
            Capsule().fill(BattleTheme.puzzle.orange)
              .frame(
                width: geometry.size.width
                  * max(0, min(1, (visibleUntil - now) / max(1, p.memorizationDuration))))
          }
      }.frame(height: 8).accessibilityLabel("Memorization time remaining")
        .accessibilityValue("\(max(0, Int(ceil((visibleUntil - now) / 1000)))) seconds")
        .accessibilityIdentifier("numberProgress")
    case "recall":
      NumberAnswerEntry(model: model, player: p, now: now)
        .id(p.level)
    case "cleared":
      Image(systemName: "checkmark.circle.fill").font(.system(size: 62))
        .foregroundStyle(theme.ink).symbolEffect(.bounce, value: p.completedLevel)
        .accessibilityHidden(true)
      Text("Level \(p.level) cleared!").font(.title2.bold())
        .accessibilityIdentifier("numberSuccess")
      Text(
        room.mode != "solo" && p.nextAt == nil
          ? "Answer locked. Waiting for everyone else…" : "One more digit coming up…"
      )
      .foregroundStyle(theme.muted)
    case "waiting": Text("Time’s up.").font(.headline).frame(minHeight: 160)
    default:
      Text("A moment to focus.").font(.title2.bold()).frame(minHeight: 120)
      Text("\(p.level) \(p.level == 1 ? "digit" : "digits") · \(p.level + 1) seconds to memorize")
        .font(.subheadline).foregroundStyle(theme.muted)
    }
  }
  private func results(_ p: NumberMemoryPlayer) -> some View {
    VStack(alignment: .leading, spacing: 18) {
      ResultHero(title: resultTitle, identifier: "numberGameOver")
      if room.mode != "solo" && room.status == "completed" {
        if room.isHeadToHead && !room.hasGhosts {
          LiveResultComparison(room: room, playerID: model.playerID)
        } else {
          FinalRankings(room: room) { standing, player in
            let level = room.numberMemory?.players.first { $0.playerId == standing.playerId }?.completedLevel ?? 0
            RankedResultRow(standing: standing, player: player, score: "\(level) \(level == 1 ? "level" : "levels")")
          }
        }
      }
      if room.mode != "solo",
        let rank = room.standings.first(where: { $0.playerId == model.playerID })?.rank
      {
        Text("Final placement · #\(rank)").font(.subheadline)
      }
      Text("Highest completed level · \(p.completedLevel)").font(.title2.bold())
        .accessibilityIdentifier("numberFinalLevel")

      if p.finishReason == "incorrect", let original = p.correctNumber,
        let answer = p.submittedAnswer
      {
        NumberAnswerComparison(original: original, answer: answer)
      } else if p.finishReason == "inactive" {
        Text("Answer window expired.").font(.subheadline).foregroundStyle(theme.muted)
      }
      if let bestLevel {
        Label("Solo & Friends best · Level \(bestLevel)", systemImage: "star.fill").font(.headline)
      }
      if room.status != "completed" {
        Text(
          "Others are still playing. Final rankings will appear here within five minutes of the start. You can return from Number Memory history."
        )
        .font(.subheadline).foregroundStyle(theme.muted)
      }
      ShareLink(
        item:
          "Brain Battle · Number Memory\n\(app.profile?.name ?? "You"): \(p.completedLevel) levels completed"
      ) {
        Label("Share Results", systemImage: "square.and.arrow.up")
      }.buttonStyle(BattleButtonStyle(secondary: true))
    }.frame(maxWidth: .infinity)
  }
  private var resultTitle: String {
    guard room.status == "completed", room.mode != "solo" else {
      return room.status == "completed" ? "A number to beat." : "Your run is complete."
    }
    let winners = room.standings.filter { s in
      s.rank == 1 && room.players.first(where: { $0.id == s.playerId })?.forfeited != true
    }
    if winners.count > 1 {
      return winners.contains{$0.playerId == model.playerID}
        ? "A shared victory!" : "\(winners.count) players tied for first"
    }
    guard let winner = winners.first else { return "A battle well played." }
    if winner.playerId == model.playerID { return "You take the win!" }
    return "\(room.players.first { $0.id == winner.playerId }?.name ?? "Your rival") wins!"
  }
  private var rankings: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Live progress").font(.headline)
      if room.hasGhosts {
        if room.players.count > 4 {
          ScrollView { ghostProgressRows }.frame(maxHeight: 220)
        } else {
          ghostProgressRows
        }
      } else if room.players.count > 4 {
        ScrollView { progressRows }.frame(maxHeight: 190)
      } else {
        progressRows
      }
    }.padding(12).background(theme.surface, in: RoundedRectangle(cornerRadius: 18))
  }

  private var ghostProgressRows: some View {
    LiveRankingRows(room: room) { standing, player in
      HStack(spacing: 4) {
        RankedResultRow(standing: standing, player: player, score: "\(standing.totalScore / 1000) levels")
        if let player { safetyAction(player) }
      }
    }
  }

  private var progressRows: some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(room.players) { player in
        if let progress = room.numberMemory?.players.first(where: { $0.playerId == player.id }) {
          let level = progress.completedLevel
          let status = player.forfeited ? "Forfeited" : progress.phase == "finished"
            ? "Finished" : player.connected ? "Playing" : "Offline"
          HStack(spacing: 7) {
            PlayerAvatar(name: player.name, avatarId: player.avatarId, size: 24)
            ViewThatFits(in: .horizontal) {
              HStack {
                Text(player.name).font(.subheadline.weight(.medium))
                Spacer(minLength: 4)
                progressText(level, status: status)
              }.fixedSize(horizontal: true, vertical: false)
              VStack(alignment: .leading, spacing: 2) {
                Text(player.name).font(.subheadline.weight(.medium))
                progressText(level, status: status)
              }
            }.frame(maxWidth: .infinity, alignment: .leading)
            safetyAction(player)
          }
        }
      }
    }
  }

  private func progressText(_ level: Int, status: String) -> some View {
    Text("\(level) \(level == 1 ? "level" : "levels") · \(status)")
      .font(.subheadline).monospacedDigit().foregroundStyle(theme.muted)
  }

}

struct NumberAnswerComparison: View {
  @Environment(\.battleTheme) private var theme
  let original: String
  let answer: String
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("The number").font(.caption.bold())
      Text(NumberDigitsView.rows(original)).foregroundStyle(theme.ink)
        .accessibilityIdentifier("numberCorrectAnswer")
      Text("Your answer · differences highlighted").font(.caption.bold())
      Text(Self.highlighted(original: original, answer: answer))
        .accessibilityIdentifier("numberSubmittedAnswer")
      if original.count != answer.count {
        Text("Expected \(original.count) digits; you entered \(answer.count).")
          .font(.caption).foregroundStyle(theme.muted)
      }
    }.font(.system(.title3, design: .monospaced, weight: .semibold))
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading).padding(16)
      .background(theme.surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 18))
  }
  static func highlighted(original: String, answer: String) -> AttributedString {
    let expected = Array(original)
    var result = AttributedString()
    let actual = Array(answer)
    for index in 0..<max(expected.count, actual.count) {
      if index > 0 && index % 10 == 0 { result += AttributedString("\n") }
      var digit = AttributedString(index < actual.count ? String(actual[index]) : "_")
      if index >= actual.count || index >= expected.count || actual[index] != expected[index] {
        digit.foregroundColor = .red
        digit.underlineStyle = .single
      } else { digit.foregroundColor = .green }
      result += digit
    }
    return result
  }
}

struct NumberAnswerEntry: View {
  @Environment(\.battleTheme) private var theme
  @Bindable var model: LiveRoomModel
  let player: NumberMemoryPlayer
  let now: Double
  @FocusState private var focused: Bool
  var body: some View {
    VStack(spacing: 16) {
      Text("What was the number?").font(.title2.bold())
      if model.numberDraft.count > 12 {
        NumberDigitsView(digits: model.numberDraft).accessibilityHidden(true)
      }
      TextField("Your answer", text: $model.numberDraft)
        .font(.system(model.numberDraft.count > 12 ? .body : .title, design: .monospaced, weight: .semibold))
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .keyboardType(.numberPad).textInputAutocapitalization(.never).autocorrectionDisabled()
        .focused($focused).padding(14).background(theme.paper, in: RoundedRectangle(cornerRadius: 14))
        .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(theme.muted.opacity(0.32)) }
        .accessibilityLabel("Remembered number").accessibilityIdentifier("numberAnswer")
        .disabled(model.numberSubmitting || model.numberAwaitingConfirmation)
        .onChange(of: model.numberDraft) { _, value in
          model.numberDraft = String(value.filter { $0.isASCII && $0.isNumber }.prefix(1_000_000))
        }
      if let deadline = player.answerDeadline {
        Text("\(max(0, Int(ceil((deadline - now) / 1000))))s to submit")
          .font(.caption.bold()).monospacedDigit().foregroundStyle(theme.muted)
      } else {
        Text("Take your time. Submit when you’re ready.").font(.caption)
      }
      Button(model.numberSubmitting ? "Checking…" : model.numberAwaitingConfirmation ? "Confirm Submission" : "Submit") {
        focused = false
        Task { await model.submitNumber() }
      }.buttonStyle(BattleButtonStyle())
        .disabled(model.numberSubmitting || model.numberDraft.isEmpty || !model.connected)
        .accessibilityIdentifier("numberSubmit")
    }.task { focused = true }
  }
}
