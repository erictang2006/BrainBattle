import SwiftUI

struct ResultsView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  let match: BattleMatch
  let busy: Bool
  let rematch: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize
  private var title: String {
    if match.mode == .solo { return "Practice Complete" }
    if !match.complete { return "Your score is set." }
    if match.winner == "draw" { return "It’s a Draw!" }
    return match.winner == match.you.id ? "You Won!" : "\(match.opponent?.name ?? "Your Friend") Won!"
  }
  private var shareText: String {
    "Brain Battle · Counting Boxes\n\(match.you.name): \(match.total.formatted()) points"
      + (match.mode == .challenge && match.complete ? "\n\(match.opponent?.name ?? "Friend"): \((match.opponentTotal ?? 0).formatted()) points" : "")
      + "\n\(match.rounds.count) rounds"
  }
  var body: some View {
    VStack(spacing: 22) {
      ResultHero(title: title, celebrates: match.complete || match.mode != .challenge)
      if !match.complete && match.mode == .challenge {
        Text("Saved challenge result")
          .font(.subheadline).foregroundStyle(theme.muted).multilineTextAlignment(.center)
      }
      let scoresLayout = typeSize >= .xxLarge ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
      scoresLayout {
        ResultScoreCard(name: match.you.name, value: match.total.formatted(), avatarId: match.you.avatarId, photoOwner: match.you.id)
        if match.mode == .challenge {
          ResultScoreCard(name: match.opponent?.name ?? "Your Friend",
            value: match.complete ? match.opponentTotal?.formatted() ?? "—" : "—",
            avatarId: match.opponent?.avatarId, photoOwner: match.opponent?.id,
            photoContext: PhotoAvatarContext(kind: "match", id: match.id),
            detail: match.complete ? "points" : "Waiting for friend", color: theme.visualGame)
        }
      }
      if let opponent = match.opponent, opponent.matchAlias != true {
        PlayerSafetyButton(name: opponent.name,
          interaction: SafetyInteraction(targetId: opponent.id, contextId: match.id, contextKind: "match"))
      }
      Text("\(match.rounds.filter { $0.attempt?.correct == true }.count) of \(match.rounds.count) correct · Counting Boxes")
        .font(.caption).foregroundStyle(theme.muted)
      VStack(alignment: .leading, spacing: 8) {
        Text("Rounds").font(.system(.headline, design: .rounded, weight: .bold)).padding(.bottom, 4)
        ForEach(match.rounds) { round in
          let mine = round.attempt?.score ?? 0
          HStack(spacing: 10) {
            Text("R\(round.number)").font(.caption.bold()).padding(.horizontal, 12).padding(.vertical, 7)
              .background(theme.lavender, in: Capsule())
            Spacer(minLength: 0)
            Text(mine.formatted()).font(.system(.subheadline, design: .rounded, weight: .bold))
              .accessibilityLabel("You, \(mine) points")
            if match.mode == .challenge {
              Text("–").foregroundStyle(theme.muted)
              Text(round.finalized ? round.opponent?.score.formatted() ?? "—" : "—")
                .font(.system(.subheadline, design: .rounded, weight: .semibold))
                .accessibilityLabel(round.finalized ? "Friend, \(round.opponent?.score ?? 0) points" : "Friend’s result hidden")
            }
            Spacer(minLength: 0)
            Image(systemName: round.attempt?.correct == true ? "checkmark.circle.fill" : "minus.circle")
              .foregroundStyle(round.attempt?.correct == true ? theme.orange : theme.muted)
              .accessibilityLabel(round.attempt?.correct == true ? "Correct" : "Incorrect or unanswered")
          }.padding(.trailing, 12).padding(.vertical, 3)
            .background(round.number.isMultiple(of: 2) ? theme.blue.opacity(0.6) : theme.peach.opacity(0.6), in: Capsule())
        }
        if match.mode == .challenge {
          Text("Your points · Your friend’s points").font(.caption2).foregroundStyle(theme.muted).padding(.top, 6)
        }
      }
      let actions = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
      actions {
        ShareLink(item: shareText) { Label("Share", systemImage: "square.and.arrow.up") }
          .buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("shareResults")
        Button {
          if match.mode == .solo { rematch() } else { app.path.append(.liveMenu) }
        } label: {
          Label(busy ? "Creating…" : match.mode == .solo ? "Play Again" : "Play with Friends", systemImage: "arrow.counterclockwise")
        }.buttonStyle(BattleButtonStyle()).disabled(busy).accessibilityIdentifier("createRematch")
      }
    }.frame(maxWidth: .infinity)
  }
}
