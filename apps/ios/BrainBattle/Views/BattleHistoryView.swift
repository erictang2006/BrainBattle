import SwiftUI

struct BattleActivity: Identifiable {
  let id: String
  let game: BattleGame
  let title: String
  let detail: String
  let date: Date
  let complete: Bool
  let route: AppRoute
  var resumable = true
  var player: PlayerProfile? = nil
}

extension AppModel {
  var battleActivities: [BattleActivity] {
    let boxes = homeHistory.battles.map { battle in
      BattleActivity(
        id: battle.id, game: .boxes,
        title: battle.mode == .solo ? "Solo practice" : "vs \(battle.opponent?.name ?? "Your Friend")",
        detail: battle.outcome?.title ?? (battle.yoursComplete ? "Waiting for friend" : battle.playable ? "In progress" : "Expired"),
        date: Date(timeIntervalSince1970: (recent.first { $0.id == battle.id }?.createdAt ?? 0) / 1000),
        complete: battle.complete, route: .match(battle.id), resumable: battle.playable, player: battle.opponent)
    }
    return (boxes + extraActivities).sorted { $0.date > $1.date }
  }
  func refreshGameActivity() async {
    guard !deletionPending, let playerID = profile?.id, let api = self.api as? APIClient else { return }
    let origin = configuration.apiURL
    LiveTiming.event("Game histories requested")
    defer { LiveTiming.event("Game histories finished") }
    var items: [BattleActivity] = []
    var failed: [String] = []
    var boxesBest: Int?
    func title(_ mode: String) -> String {
      mode == "solo" ? "Solo practice" : "Friends"
    }
    do {
      let history=try await api.boxesHistory()
      boxesBest = history.bestLevel
      items += history.games.map { BattleActivity(id:$0.code,game:.boxes,title:title($0.mode),detail:"\($0.level) levels completed",date:Date(timeIntervalSince1970:$0.updatedAt/1000),complete:$0.completed,route:.liveRoom($0.code, solo: $0.mode == "solo")) }
    } catch { failed.append("Counting Boxes");items += extraActivities.filter{$0.game == .boxes} }
    // Preserve cached sections when an individual history endpoint is unavailable.
    do {
      let history = try await api.memoryHistory()
      items += history.games.map {
        BattleActivity(id: $0.code, game: .visual, title: title($0.mode),
          detail: "Level \($0.level)" + ($0.completed && $0.mode != "solo" ? " · Rank \($0.rank)" : ""),
          date: Date(timeIntervalSince1970: $0.updatedAt / 1000), complete: $0.completed, route: .liveRoom($0.code, solo: $0.mode == "solo"))
      }
    } catch { failed.append("Visual Memory"); items += extraActivities.filter { $0.game == .visual } }
    do {
      let history = try await api.numberHistory()
      items += history.games.map {
        BattleActivity(id: $0.code, game: .number, title: title($0.mode),
          detail: "Level \($0.level)" + ($0.completed && $0.mode != "solo" ? " · Rank \($0.rank)" : ""),
          date: Date(timeIntervalSince1970: $0.updatedAt / 1000), complete: $0.completed, route: .liveRoom($0.code, solo: $0.mode == "solo"))
      }
    } catch { failed.append("Number Memory"); items += extraActivities.filter { $0.game == .number } }
    do {
      let history = try await api.reactionHistory()
      items += history.games.map {
        BattleActivity(id: $0.code, game: .reaction, title: title($0.mode),
          detail: $0.averageMs.map { "\(ReactionTimeText.average($0)) ms average" } ?? "\($0.attempts)/5 attempts",
          date: Date(timeIntervalSince1970: $0.updatedAt / 1000), complete: $0.completed, route: .liveRoom($0.code, solo: $0.mode == "solo"))
      }
    } catch { failed.append("Reaction Time"); items += extraActivities.filter { $0.game == .reaction } }
    do {
      let history = try await api.oddHistory()
      items += history.games.map {
        BattleActivity(id: $0.code, game: .odd, title: title($0.mode) + ($0.roundCount.map { " · \($0) rounds" } ?? ""),
          detail: "Level \($0.level) · \($0.correct) correct · \($0.score.formatted()) points" + ($0.completed && $0.mode != "solo" ? " · Rank \($0.rank)" : ""),
          date: Date(timeIntervalSince1970: $0.updatedAt / 1000), complete: $0.completed, route: .liveRoom($0.code, solo: $0.mode == "solo"))
      }
    } catch { failed.append("Odd One Out"); items += extraActivities.filter { $0.game == .odd } }
    do {
      let history = try await api.quickMathHistory()
      items += history.games.map {
        BattleActivity(id: $0.code, game: .quickMath, title: title($0.mode),
          detail: "\($0.correct) correct · " + QuickMathProgress.accuracy(correct: $0.correct, incorrect: $0.incorrect),
          date: Date(timeIntervalSince1970: $0.updatedAt / 1000), complete: $0.completed, route: .liveRoom($0.code, solo: $0.mode == "solo"))
      }
    } catch { failed.append("Quick Math"); items += extraActivities.filter { $0.game == .quickMath } }
    do {
      let history = try await api.objectMemoryHistory()
      items += history.games.map {
        BattleActivity(id: $0.code, game: .objectMemory, title: title($0.mode),
          detail: "Level \($0.level) · \($0.correct) correct",
          date: Date(timeIntervalSince1970: $0.updatedAt / 1000), complete: $0.completed, route: .liveRoom($0.code, solo: $0.mode == "solo"))
      }
    } catch { failed.append("Object Memory"); items += extraActivities.filter { $0.game == .objectMemory } }
    guard origin == configuration.apiURL, profile?.id == playerID, !deletionPending, !Task.isCancelled else { return }
    extraActivities = items
    if let boxesBest { boxesBestLevel = boxesBest }
    gameActivityIssue = failed.isEmpty ? nil : "Some game history couldn’t be refreshed. Pull down to retry."
  }
}

struct BattleActivityRow: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  let activity: BattleActivity
  var body: some View {
    Button { app.path.append(activity.route) } label: {
      HStack(spacing: 12) {
        if let player = activity.player {
          PlayerAvatar(name: player.name, avatarId: player.avatarId, size: 46)
        } else if activity.title == "Solo practice" {
          PlayerAvatar(name: app.profile?.name ?? "You", avatarId: app.profile?.avatarId, size: 46)
        } else { GameArtwork(game: activity.game, size: 46) }
        VStack(alignment: .leading, spacing: 4) {
          Text(activity.title).font(.system(.subheadline, design: .rounded, weight: .bold))
          Text("\(activity.game.title) · \(activity.detail)")
            .font(.caption).foregroundStyle(theme.muted)
          Text(activity.date, style: .relative).font(.caption2).foregroundStyle(theme.muted)
        }.fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        if !activity.complete { Text(activity.resumable ? "Resume" : "View").font(.caption.bold()) }
        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(theme.muted)
      }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 19))
        .overlay { RoundedRectangle(cornerRadius: 19).strokeBorder(theme.border) }
    }.buttonStyle(.plain).accessibilityIdentifier("activity.\(activity.id)")
  }
}

struct BattleHistoryView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  private func refresh() async {
    async let boxMatches: Void = app.refreshHome()
    async let gameActivity: Void = app.refreshGameActivity()
    _ = await (boxMatches, gameActivity)
  }
  private func bestDetail(_ game: BattleGame) -> String {
    guard game == .boxes, let level = app.boxesBestLevel, level > 0 else { return "Personal best & game history" }
    return "Solo & Friends best · Level \(level)"
  }
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        if app.battleActivities.isEmpty {
          ContentUnavailableView("Your story starts here", systemImage: "trophy",
            description: Text("Finished games will appear here."))
        }
        ForEach(app.battleActivities) { BattleActivityRow(activity: $0) }
        Text("Personal bests").font(.system(.title3, design: .rounded, weight: .bold)).padding(.top)
        ForEach([BattleGame.boxes, .visual, .number, .reaction, .odd, .quickMath, .objectMemory]) { game in
          GameSelectionRow(game: game, detail: bestDetail(game)) {
            switch game {
            case .visual: app.path.append(.visualMemory)
            case .number: app.path.append(.numberMemory)
            case .reaction: app.path.append(.reactionTime)
            case .odd: app.path.append(.oddOneOut)
            case .quickMath: app.path.append(.quickMath)
            case .objectMemory: app.path.append(.objectMemory)
            case .boxes: app.path.append(.gameModes(.boxes))
            case .mixed: break
            }
          }
        }
        if let issue = app.homeHistoryIssue ?? app.gameActivityIssue {
          ErrorNotice(message: issue)
        }
      }.padding(22).frame(maxWidth: 560)
    }.frame(maxWidth: .infinity).background(theme.paper)
      .navigationTitle("Battle History").navigationBarTitleDisplayMode(.inline)
      .task { await refresh() }
      .refreshable { await refresh() }
  }
}
