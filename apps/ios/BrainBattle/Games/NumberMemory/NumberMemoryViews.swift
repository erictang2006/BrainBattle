import SwiftUI

struct NumberMemoryMenuView: View {
  @Environment(AppModel.self) private var app
  @State private var history: NumberMemoryHistory?
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        GameArtwork(game: .number, size: 88)
        Text("Number Memory").font(.system(.largeTitle, design: .rounded, weight: .bold))
        Text("Remember the number and type it back. Each correct answer adds a digit.").font(
          .subheadline
        ).foregroundStyle(BattleTheme.muted)
        Button("Start Solo Practice") { startSolo() }.buttonStyle(BattleButtonStyle())
          .disabled(busy).accessibilityIdentifier("numberSolo")
        Button("Play with Friends") { app.path.append(.numberLiveMenu) }
          .buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("numberLive")
        if busy { ProgressView("Preparing your number…") }
        if let history {
          Label("Personal best · Level \(history.bestLevel)", systemImage: "trophy.fill")
            .font(.system(.title3, design: .rounded, weight: .bold))
            .accessibilityIdentifier("numberPersonalBest")
          if !history.games.isEmpty { Text("Recent Number Memory games").font(.headline) }
          ForEach(history.games) { game in
            Button {
              app.path.append(.liveRoom(game.code))
            } label: {
              HStack {
                VStack(alignment: .leading, spacing: 4) {
                  Text(game.mode == "solo" ? "Solo" : "Friends")
                    .font(.headline)
                  Text("Level \(game.level) completed").font(.subheadline)
                  Text(Date(timeIntervalSince1970: game.updatedAt / 1000), style: .date)
                    .font(.caption).foregroundStyle(BattleTheme.muted)
                }
                Spacer()
                Text(game.completed ? "Results" : "Resume").font(.caption.bold())
                Image(systemName: "chevron.right").font(.caption)
              }.padding(18).background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 20))
            }.buttonStyle(.plain)
          }
        }
        if let error { ErrorNotice(message: error) }
      }.padding(22).frame(maxWidth: 560)
    }.frame(maxWidth: .infinity).background(BattleTheme.paper).navigationBarTitleDisplayMode(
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
        app.path.append(.liveRoom(room.code))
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
  @Environment(AppModel.self) private var app
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Bindable var model: LiveRoomModel
  let room: LiveSnapshot
  let active: Bool
  @State private var bestLevel: Int?
  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      if let p = model.numberPlayer {
        if let reveal = room.numberMemory?.reveal, room.status != "completed" {
          VStack(alignment: .leading, spacing: 12) {
            Text("Level \(reveal.level) results").font(.title2.bold())
            if reveal.players.allSatisfy(\.correct) { Text("Everyone advances!").font(.headline).foregroundStyle(BattleTheme.purple) }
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
                Label(
                  entry.advances ? "Advances" : "Eliminated",
                  systemImage: entry.advances ? "checkmark.circle" : "xmark.circle"
                ).font(.caption)
              }
            }
            if let clock=model.clock {
              SharedReviewCountdown(nextAt:reveal.nextAt,clock:clock,
                destination:reveal.players.filter(\.advances).count <= 1 ? "Final results" : "Next level")
            }
          }
        } else if p.phase == "finished", room.status != "completed",
          room.numberMemory?.elimination == true
        {
          Text("Eliminated · Spectating the remaining players").font(.headline)
        } else if room.status == "completed" || p.phase == "finished" {
          results(p)
        } else if let clock = model.clock {
          TimelineView(.animation(minimumInterval: 1.0 / 30)) { _ in
            let now = clock.milliseconds()
            let phase = p.phase(at: now)
            VStack(spacing: 20) {
              HStack {
                Text("Level \(p.level)").font(.system(.title, design: .rounded, weight: .bold))
                  .accessibilityIdentifier("numberLevel")
                Spacer()
                Text("\(p.completedLevel) completed").font(.caption.bold())
              }

              if !active || !model.connected {
                Label("Reconnecting preserves your timer.", systemImage: "eye.slash")
                  .frame(maxWidth: .infinity, minHeight: 160)
              } else if let end = room.numberMemory?.endsAt, now >= end {
                ProgressView("Saving results…").frame(minHeight: 160)
              } else {
                board(p, phase: phase, now: now)
              }
            }.padding(22).background(BattleTheme.lavender, in: RoundedRectangle(cornerRadius: 26))
              .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: phase == "cleared")
              .sensoryFeedback(.success, trigger: phase == "cleared")
          }
        } else {
          ProgressView("Synchronizing your number…")
        }
        if (room.numberMemory?.reveal == nil || room.status == "completed")
          && ((room.mode != "solo" && !room.isHeadToHead) || (room.isHeadToHead && room.status != "completed"))
        {
          rankings
        }
      }
    }.task(id: room.status) {
      if room.status == "completed" { bestLevel = try? await model.api.numberHistory().bestLevel }
    }
  }
  @ViewBuilder private func board(_ p: NumberMemoryPlayer, phase: String, now: Double) -> some View
  {
    switch phase {
    case "display":
      Text("Remember this number.").font(.headline)
      if let number = p.number {
        NumberDigitsView(digits: number).privacySensitive().accessibilityIdentifier(
          "numberToRemember")
      } else {
        ProgressView("Receiving your number…").frame(minHeight: 80)
      }
      GeometryReader { geometry in
        Capsule().fill(.white.opacity(0.7))
          .overlay(alignment: .leading) {
            Capsule().fill(BattleTheme.orange)
              .frame(
                width: geometry.size.width
                  * max(0, min(1, (p.displayUntil - now) / (p.displayUntil - p.startsAt))))
          }
      }.frame(height: 8).accessibilityLabel("Memorization time remaining")
        .accessibilityValue("\(max(0, Int(ceil((p.displayUntil - now) / 1000)))) seconds")
        .accessibilityIdentifier("numberProgress")
    case "recall":
      NumberAnswerEntry(model: model, player: p, now: now)
        .id(p.level)
    case "cleared":
      Image(systemName: "checkmark.circle.fill").font(.system(size: 62))
        .foregroundStyle(BattleTheme.ink).symbolEffect(.bounce, value: p.completedLevel)
        .accessibilityHidden(true)
      Text("Level \(p.completedLevel) cleared!").font(.title2.bold())
        .accessibilityIdentifier("numberSuccess")
      Text(
        room.mode != "solo" && p.nextAt == nil
          ? "Answer locked. Waiting for everyone else…" : "One more digit coming up…"
      )
      .foregroundStyle(BattleTheme.muted)
    case "waiting": ProgressView("Saving results…").frame(minHeight: 160)
    default:
      Text("A moment to focus.").font(.title2.bold()).frame(minHeight: 120)
      Text("\(p.level) \(p.level == 1 ? "digit" : "digits") · \(p.level + 1) seconds to memorize")
        .font(.subheadline).foregroundStyle(BattleTheme.muted)
    }
  }
  private func results(_ p: NumberMemoryPlayer) -> some View {
    VStack(alignment: .leading, spacing: 18) {
      ResultHero(title: resultTitle, identifier: "numberGameOver")
      if room.isHeadToHead && room.status == "completed" {
        LiveResultComparison(room: room, playerID: model.playerID)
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
      } else {
        Text(
          p.finishReason == "inactive"
            ? "The 30-second answer window expired."
            : p.finishReason == "time"
              ? "Your completed levels are saved."
              : "Your completed levels are saved."
        ).foregroundStyle(BattleTheme.muted)
      }
      if let bestLevel {
        Label("Personal best · Level \(bestLevel)", systemImage: "star.fill").font(.headline)
      }
      if room.status == "completed" {
        Button(model.replayTitle) { rematch() }
          .buttonStyle(BattleButtonStyle()).disabled(!model.canReplay)
          .accessibilityIdentifier("numberPlayAgain")
      } else {
        Text(
          "Others are still playing. Final rankings will appear here within five minutes of the start. You can return from Number Memory history."
        )
        .font(.subheadline).foregroundStyle(BattleTheme.muted)
      }
      ShareLink(
        item:
          "Brain Battle · Number Memory\n\(app.profile?.name ?? "You"): \(p.completedLevel) levels completed"
      ) {
        Label("Share Results", systemImage: "square.and.arrow.up")
      }.buttonStyle(BattleButtonStyle(secondary: true))
      Button("Back to Games") {
        app.selectedTab = .games
        app.path = []
      }
      .buttonStyle(BattleButtonStyle(secondary: true))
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
    VStack(alignment: .leading, spacing: 16) {
      Text(room.status == "completed" ? "Final rankings" : "Live progress").font(.headline)
      ForEach(
        room.standings.sorted { $0.rank == $1.rank ? $0.playerId < $1.playerId : $0.rank < $1.rank }
      ) { s in
        HStack {
          if room.status == "completed" { Text("\(s.rank)").font(.title2.bold()).frame(width: 28) }
          VStack(alignment: .leading, spacing: 4) {
            PlayerAvatar(
              name: "Player", avatarId: room.players.first { $0.id == s.playerId }?.avatarId,
              size: 32)
            Text(room.players.first { $0.id == s.playerId }?.name ?? "Player").font(.headline)
            if let p = room.numberMemory?.players.first(where: { $0.playerId == s.playerId }) {
              Text(
                "\(p.completedLevel) completed · \(room.players.first { $0.id == s.playerId }?.forfeited == true ? "Forfeited" : p.phase == "finished" ? "Finished" : "Playing")"
              )
              .font(.caption).foregroundStyle(BattleTheme.muted)
            }
          }
          Spacer(minLength: 4)
          Text(
            "\(room.numberMemory?.players.first{$0.playerId == s.playerId}?.completedLevel ?? 0) levels"
          ).font(.headline).monospacedDigit()
        }
      }
    }.padding(18).background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 22))
  }
  private func rematch() {
    Task { await model.replay(app: app) }
  }
}

struct NumberAnswerComparison: View {
  let original: String
  let answer: String
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("The number").font(.caption.bold())
      Text(NumberDigitsView.rows(original)).foregroundStyle(BattleTheme.ink)
        .accessibilityIdentifier("numberCorrectAnswer")
      Text("Your answer · differences highlighted").font(.caption.bold())
      Text(Self.highlighted(original: original, answer: answer))
        .accessibilityIdentifier("numberSubmittedAnswer")
      if original.count != answer.count {
        Text("Expected \(original.count) digits; you entered \(answer.count).")
          .font(.caption).foregroundStyle(BattleTheme.muted)
      }
    }.font(.system(.title3, design: .monospaced, weight: .semibold))
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading).padding(16)
      .background(BattleTheme.surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 18))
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
  @Bindable var model: LiveRoomModel
  let player: NumberMemoryPlayer
  let now: Double
  @FocusState private var focused: Bool
  var body: some View {
    VStack(spacing: 16) {
      Text("What was the number?").font(.title2.bold())
      TextField("Your answer", text: $model.numberDraft)
        .font(.system(.title, design: .monospaced, weight: .semibold))
        .keyboardType(.numberPad).textInputAutocapitalization(.never).autocorrectionDisabled()
        .focused($focused).padding(16).background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 16))
        .accessibilityLabel("Remembered number").accessibilityIdentifier("numberAnswer")
        .disabled(model.numberSubmitting || model.numberAwaitingConfirmation)
        .onChange(of: model.numberDraft) { _, value in
          model.numberDraft = String(value.filter { $0.isASCII && $0.isNumber }.prefix(1_000_000))
        }
      if let deadline = player.answerDeadline {
        Text("\(max(0, Int(ceil((deadline - now) / 1000))))s to submit")
          .font(.caption.bold()).monospacedDigit().foregroundStyle(BattleTheme.muted)
      } else {
        Text("Take your time. Submit when you’re ready.").font(.caption)
      }
      Button(model.numberAwaitingConfirmation ? "Confirm Submission" : "Submit") {
        focused = false
        Task { await model.submitNumber() }
      }.buttonStyle(BattleButtonStyle())
        .disabled(model.numberSubmitting || model.numberDraft.isEmpty || !model.connected)
        .accessibilityIdentifier("numberSubmit")
      if model.numberSubmitting { ProgressView("Checking…") }
    }.task { focused = true }
  }
}
