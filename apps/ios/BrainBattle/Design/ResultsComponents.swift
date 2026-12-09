import SwiftUI

struct RoomCodeCard: View {
  let code: String
  @State private var copied = false
  var body: some View {
    HStack(spacing: 8) {
      Text(code).font(.system(.largeTitle, design: .monospaced, weight: .bold))
        .tracking(4).lineLimit(1).minimumScaleFactor(0.5)
        .frame(maxWidth: .infinity).accessibilityIdentifier("liveRoomCode")
      Button {
        UIPasteboard.general.string = code
        copied = true
      } label: {
        Image(systemName: copied ? "checkmark" : "doc.on.doc")
          .font(.title3).frame(width: 48, height: 48)
          .background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 16))
      }.buttonStyle(.plain).accessibilityLabel(copied ? "Room code copied" : "Copy room code")
        .accessibilityIdentifier("copyRoomCode")
    }.padding(14).background(BattleTheme.lavender.opacity(0.6), in: RoundedRectangle(cornerRadius: 22))
      .overlay(alignment:.topTrailing) {
        if copied {Text("Copied").font(.caption2.bold()).padding(5).background(BattleTheme.surface,in:Capsule()).offset(y:-10)}
      }
      .sensoryFeedback(.success, trigger: copied)
      .onChange(of: code) { _, _ in copied = false }
      .task(id: copied) {
        guard copied else { return }
        try? await Task.sleep(for:.seconds(2))
        if !Task.isCancelled { copied=false }
      }
  }
}

struct ResultHero: View {
  let title: String
  var symbol = "trophy.fill"
  var identifier = "resultTitle"
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var appeared = false
  var body: some View {
    VStack(spacing: 18) {
      Image(systemName: symbol).font(.system(size: 66, weight: .medium))
        .foregroundStyle(BattleTheme.orange).frame(height: 104)
        .background { Circle().fill(BattleTheme.peach.opacity(0.5)).frame(width: 110, height: 110) }
        .scaleEffect(appeared || reduceMotion ? 1 : 0.85).accessibilityHidden(true)
      Text(title).font(.system(.largeTitle, design: .rounded, weight: .bold)).tracking(-0.8)
        .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier(identifier)
    }.frame(maxWidth: .infinity).padding(.vertical, 16)
      .onAppear { withAnimation(reduceMotion ? nil : .spring(duration: 0.4)) { appeared = true } }
  }
}

struct ResultScoreCard: View {
  let name: String
  let value: String
  var avatarId: String? = nil
  var detail = "points"
  var color = BattleTheme.peach
  var body: some View {
    VStack(spacing: 8) {
      PlayerAvatar(name: name, avatarId: avatarId, size: 36)
      Text(name).font(.system(.subheadline, design: .rounded, weight: .bold))
        .multilineTextAlignment(.center).lineLimit(3)
      Text(value).font(.system(.largeTitle, design: .rounded, weight: .bold)).monospacedDigit()
        .lineLimit(1).minimumScaleFactor(0.5)
      Text(detail).font(.caption).foregroundStyle(BattleTheme.muted)
    }.padding(18).frame(maxWidth: .infinity).background(color, in: RoundedRectangle(cornerRadius: 22))
  }
}

struct LiveResultComparison: View {
  let room: LiveSnapshot
  let playerID: String
  @Environment(\.dynamicTypeSize) private var typeSize
  var body: some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
    layout {
      ForEach(room.standings.sorted { ($0.playerId == playerID ? 0 : 1) < ($1.playerId == playerID ? 0 : 1) }) { standing in
        ResultScoreCard(name: room.players.first { $0.id == standing.playerId }?.name ?? "Player",
          value: room.isReactionTime
            ? room.reaction?.players.first { $0.playerId == standing.playerId }?.averageMs.map { "\(Int($0.rounded()))" } ?? "—"
            : room.isVisualMemory ? "\(room.memory?.players.first { $0.playerId == standing.playerId }?.completedLevel ?? max(0, (room.memory?.players.first { $0.playerId == standing.playerId }?.level ?? 1) - 1))"
            : room.survival != nil ? "\(standing.totalScore)" : room.isNumberMemory ? "\(standing.totalScore / 1000)" : standing.totalScore.formatted(),
          avatarId: room.players.first { $0.id == standing.playerId }?.avatarId,
          detail: room.isOddOneOut ? "\(room.odd?.players.first{$0.playerId == standing.playerId}?.correct ?? 0) correct · points" : room.isReactionTime ? "ms average" : room.isVisualMemory ? "levels · \(room.memory?.players.first { $0.playerId == standing.playerId }?.lives ?? 0) hearts" : room.isNumberMemory || room.survival != nil ? "levels completed" : "points",
          color: standing.playerId == playerID ? BattleTheme.peach : BattleTheme.blue)
      }
    }
  }
}

/// Display only: the server owns this deadline and the transition it describes.
struct SharedReviewCountdown: View {
  let nextAt: Double
  let clock: ServerClock
  var destination = "Next level"
  var message = "Review the results"
  var body: some View {
    TimelineView(.periodic(from:.now,by:0.2)) { _ in
      let seconds = max(0,Int(ceil((nextAt-clock.milliseconds())/1000)))
      Text(seconds == 0 ? "Starting…" : seconds <= 3 ? "\(destination) in \(seconds)" : message)
        .font(.caption.bold()).monospacedDigit().foregroundStyle(BattleTheme.muted)
        .accessibilityIdentifier("sharedReviewCountdown")
    }
  }
}
