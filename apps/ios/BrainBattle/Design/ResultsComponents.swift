import SwiftUI

struct RoomCodeCard: View {
  @Environment(\.battleTheme) private var theme
  let code: String
  @State private var copied = false
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("Room code").font(.subheadline.weight(.semibold))
      let layout = typeSize >= .xxLarge
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
        : AnyLayout(HStackLayout(spacing: 10))
      layout {
        Text(code).font(.system(.largeTitle, design: .monospaced, weight: .heavy))
          .tracking(2).lineLimit(1).minimumScaleFactor(0.65)
          .accessibilityIdentifier("liveRoomCode")
        if typeSize < .xxLarge { Spacer(minLength: 0) }
        HStack(spacing: 8) {
          Button {
            UIPasteboard.general.string = code
            copied = true
          } label: {
            ticketAction(copied ? "checkmark" : "doc.on.doc", title: copied ? "Copied" : "Copy")
          }
          .accessibilityLabel(copied ? "Room code copied" : "Copy room code")
          .accessibilityIdentifier("copyRoomCode")
          ShareLink(item: LiveRoomCode.shareText(code)) {
            ticketAction("square.and.arrow.up", title: "Share")
          }.accessibilityLabel("Share invite").accessibilityIdentifier("shareRoomInvite")
        }.buttonStyle(.plain)
      }
    }
    .padding(14).frame(maxWidth: .infinity, alignment: .leading)
    .foregroundStyle(theme.onHero)
    .battleCard(theme.hero, radius: theme.panelRadius)
    .sensoryFeedback(.success, trigger: copied)
    .onChange(of: code) { _, _ in copied = false }
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(for: .seconds(2))
      if !Task.isCancelled { copied = false }
    }
  }

  private func ticketAction(_ icon: String, title: String) -> some View {
    ViewThatFits(in: .horizontal) {
      Label(title, systemImage: icon).fixedSize()
      Image(systemName: icon)
    }
    .font(.subheadline.weight(.bold))
    .padding(.horizontal, 8).frame(minWidth: 44, minHeight: 44)
    .foregroundStyle(theme.printInk)
    .battleCard(theme.accent, radius: theme.controlRadius)
  }
}

struct ResultHero: View {
  @Environment(\.battleTheme) private var theme
  let title: String
  var celebrates = true
  var identifier = "resultTitle"
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var appeared = false

  var body: some View {
    HStack(spacing: 8) {
      Text(title).font(theme.display()).tracking(-0.8)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier(identifier)
        .frame(maxWidth: .infinity, alignment: .leading)
      if typeSize < .xxLarge {
        Group {
          if celebrates {
            BattleIllustration(motif: .celebration)
          } else {
            Image(systemName: "checkmark.seal.fill").font(.title)
              .foregroundStyle(theme.accent)
          }
        }
        .frame(width: 92, height: 64)
        .scaleEffect(appeared || reduceMotion ? 1 : 0.92)
        .accessibilityHidden(true)
      }
    }
    .foregroundStyle(theme.onHero)
    .padding(16)
    .battleCard(theme.hero, radius: theme.panelRadius)
    .onAppear { withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) { appeared = true } }
  }
}

struct ResultPlacement: View {
  @Environment(\.battleTheme) private var theme
  let rank: Int
  var forfeited = false

  var body: some View {
    Text("#\(rank)").font(.system(.subheadline, design: .monospaced, weight: .bold))
      .foregroundStyle(theme.printInk)
      .padding(.horizontal, 8).padding(.vertical, 5)
      .background(rank == 1 && !forfeited ? theme.accent : theme.neutralToken, in: Capsule())
      .accessibilityLabel("Placement \(rank)")
      .fixedSize()
  }
}

struct FinalRankings<Row: View>: View {
  @Environment(\.battleTheme) private var theme
  let room: LiveSnapshot
  @ViewBuilder let row: (LiveStanding, LivePlayer?) -> Row

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Final rankings").font(theme.display(.title2)).accessibilityAddTraits(.isHeader)
      LiveRankingRows(room: room, row: row)
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .battleCard(theme.surface, radius: theme.controlRadius)
  }
}

struct LiveRankingRows<Row: View>: View {
  @Environment(\.battleTheme) private var theme
  let room: LiveSnapshot
  @ViewBuilder let row: (LiveStanding, LivePlayer?) -> Row

  var body: some View {
    let sorted = room.standings.sorted {
      $0.rank == $1.rank ? $0.playerId < $1.playerId : $0.rank < $1.rank
    }
    if room.hasGhosts {
      let forfeited = Set(room.players.filter(\.forfeited).map(\.id))
      let survivors = sorted.filter { $0.ghostPoints == nil && !forfeited.contains($0.playerId) }
      if !survivors.isEmpty {
        section("Survivors", standings: survivors)
      }
      section("Ghosts", standings: sorted.filter { $0.ghostPoints != nil })
      let left = sorted.filter { forfeited.contains($0.playerId) }
      if !left.isEmpty {
        section("Forfeited", standings: left)
      }
    } else {
      rows(sorted)
    }
  }

  private func section(_ title: String, standings: [LiveStanding]) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(title).font(.subheadline.bold()).foregroundStyle(theme.muted)
        .accessibilityAddTraits(.isHeader)
      rows(standings)
    }
  }

  private func rows(_ standings: [LiveStanding]) -> some View {
    ForEach(standings) { standing in
      row(standing, room.players.first { $0.id == standing.playerId })
    }
  }
}

private struct GhostIcon: View {
  var body: some View {
    GeometryReader { geometry in
      let scale = geometry.size.width / 20
      Path { path in
        path.move(to: CGPoint(x: 2, y: 18))
        path.addLine(to: CGPoint(x: 2, y: 9))
        path.addQuadCurve(to: CGPoint(x: 18, y: 9), control: CGPoint(x: 10, y: -6))
        path.addLine(to: CGPoint(x: 18, y: 18))
        path.addLine(to: CGPoint(x: 14, y: 15))
        path.addLine(to: CGPoint(x: 10, y: 18))
        path.addLine(to: CGPoint(x: 6, y: 15))
        path.closeSubpath()
        path.addEllipse(in: CGRect(x: 6, y: 8, width: 2.5, height: 3))
        path.addEllipse(in: CGRect(x: 11.5, y: 8, width: 2.5, height: 3))
      }.applying(CGAffineTransform(scaleX: scale, y: scale))
        .fill(style: FillStyle(eoFill: true))
    }.aspectRatio(1, contentMode: .fit).accessibilityHidden(true)
  }
}

struct GhostBadge: View {
  @Environment(\.battleTheme) private var theme
  @ScaledMetric(relativeTo: .caption) private var iconSize = 16.0
  let points: Int
  var topGhost = false

  var body: some View {
    Label {
      Text(topGhost ? "Top Ghost · \(points) pts" : "Ghost · \(points) pts")
    } icon: {
      GhostIcon().frame(width: iconSize, height: iconSize)
    }
    .font(.caption.bold()).foregroundStyle(theme.purple)
    .monospacedDigit()
    .accessibilityLabel(topGhost ? "Top Ghost, \(points) ghost points" : "Ghost, \(points) ghost points")
  }
}

struct GhostIntroduction: View {
  @Environment(\.battleTheme) private var theme
  @ScaledMetric(relativeTo: .headline) private var iconSize = 28.0

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      GhostIcon().frame(width: iconSize, height: iconSize).foregroundStyle(theme.purple)
      VStack(alignment: .leading, spacing: 4) {
        Text("You’re a ghost!").font(.headline).accessibilityAddTraits(.isHeader)
        Text("Keep playing for ghost points. Answer before the survivors finish.")
          .font(.subheadline).foregroundStyle(theme.muted)
      }
    }.padding(12).frame(maxWidth: .infinity, alignment: .leading)
      .battleCard(theme.surface, radius: theme.controlRadius)
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("ghostIntroduction")
  }
}

struct RankedResultRow: View {
  @Environment(\.battleTheme) private var theme
  let standing: LiveStanding
  let player: LivePlayer?
  let score: String
  var detail: String?
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let layout = typeSize >= .xxLarge
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 5))
      : AnyLayout(HStackLayout(spacing: 8))
    HStack(alignment: .top, spacing: 8) {
      ResultPlacement(rank: standing.rank, forfeited: player?.forfeited == true)
      PlayerAvatar(name: player?.name ?? "Player", avatarId: player?.avatarId, size: 32)
      layout {
        VStack(alignment: .leading, spacing: 3) {
          Text(player?.name ?? "Player").font(theme.label(.subheadline))
          if let points = standing.ghostPoints {
            GhostBadge(points: points, topGhost: standing.topGhost == true)
          }
          if let detail {
            Text(detail).font(.footnote).foregroundStyle(theme.muted)
          }
          if player?.forfeited == true {
            Text("Forfeited").font(.footnote.weight(.semibold))
          }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        Text(score).font(.subheadline.weight(.bold)).monospacedDigit()
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .padding(8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .battleCard(theme.paper, radius: theme.controlRadius)
  }
}

struct ResultScoreCard: View {
  @Environment(\.battleTheme) private var theme
  let name: String
  let value: String
  var avatarId: String? = nil
  var detail = "points"
  var color: Color?
  var placement: Int?
  var forfeited = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        PlayerAvatar(name: name, avatarId: avatarId, size: 36)
        if let placement {
          Spacer(minLength: 0)
          ResultPlacement(rank: placement, forfeited: forfeited)
        }
      }
      Text(name).font(theme.label(.subheadline))
        .fixedSize(horizontal: false, vertical: true)
      Text(value).font(theme.score).monospacedDigit()
        .lineLimit(1).minimumScaleFactor(0.65)
      Text(detail).font(.subheadline)
        .fixedSize(horizontal: false, vertical: true)
      if forfeited { Text("Forfeited").font(.subheadline.weight(.semibold)) }
    }
    .foregroundStyle(theme.printInk)
    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
    .battleCard(color ?? theme.cubesGame, radius: theme.controlRadius)
  }
}

struct LiveResultComparison: View {
  @Environment(\.battleTheme) private var theme
  let room: LiveSnapshot
  let playerID: String
  @Environment(\.dynamicTypeSize) private var typeSize
  var body: some View {
    let layout = typeSize >= .xxLarge ? AnyLayout(VStackLayout(spacing: 10))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
    layout {
      ForEach(room.standings.sorted { lhs, rhs in
        if lhs.rank != rhs.rank { return lhs.rank < rhs.rank }
        return (lhs.playerId == playerID ? 0 : 1) < (rhs.playerId == playerID ? 0 : 1)
      }) { standing in
        let player = room.players.first { $0.id == standing.playerId }
        ResultScoreCard(
          name: player?.name ?? "Player",
          value: score(for: standing),
          avatarId: player?.avatarId,
          detail: detail(for: standing.playerId),
          color: standing.rank == 1 && player?.forfeited != true ? theme.accent : theme.visualGame,
          placement: standing.rank,
          forfeited: player?.forfeited == true
        )
      }
    }
  }

  private func score(for standing: LiveStanding) -> String {
    if room.isReactionTime {
      return ReactionTimeText.average(room.reaction?.players.first { $0.playerId == standing.playerId }?.averageMs)
    }
    if room.isVisualMemory {
      let memory = room.memory?.players.first { $0.playerId == standing.playerId }
      return "\(memory?.completedLevel ?? max(0, (memory?.level ?? 1) - 1))"
    }
    if room.survival != nil { return "\(standing.totalScore)" }
    if room.isNumberMemory { return "\(standing.totalScore / 1000)" }
    return standing.totalScore.formatted()
  }

  private func detail(for id: String) -> String {
    if room.isOddOneOut {
      return "points · \(room.odd?.players.first { $0.playerId == id }?.correct ?? 0) correct"
    }
    if room.isReactionTime {
      let fastest = room.reaction?.players.first { $0.playerId == id }?.fastestMs
      return "ms average\n" + (fastest.map { "Fastest valid · \($0) ms" } ?? "No valid reactions")
    }
    if room.isVisualMemory {
      return "levels · \(room.memory?.players.first { $0.playerId == id }?.lives ?? 0) hearts"
    }
    if room.isNumberMemory || room.survival != nil { return "levels completed" }
    return "points"
  }
}

/// Display only: the server owns this deadline and the transition it describes.
struct SharedReviewCountdown: View {
  @Environment(\.battleTheme) private var theme
  let nextAt: Double
  let clock: ServerClock
  var destination = "Next level"
  var message = "Review the results"
  var countdownSeconds = 3
  var identifier = "sharedReviewCountdown"
  var body: some View {
    TimelineView(.periodic(from:.now,by:0.2)) { _ in
      let seconds = max(0,Int(ceil((nextAt-clock.milliseconds())/1000)))
      Text(seconds == 0 ? "Starting…" : seconds <= countdownSeconds ? "\(destination) in \(seconds)" : message)
        .font(.caption.bold()).monospacedDigit().foregroundStyle(theme.muted)
        .accessibilityIdentifier(identifier)
    }
  }
}
