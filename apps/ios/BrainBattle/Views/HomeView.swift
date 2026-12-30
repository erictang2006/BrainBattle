import SwiftUI

struct HomeView: View {
  @Environment(\.battleTheme) private var theme
  @State private var totals: ProfileSummary?
  @State private var soloStats: SoloSummary?
  @State private var statsScope: String?
  @State private var statsLoading = false
  @State private var statsIssue: String?
  @State private var statsRequest = UUID()
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.dynamicTypeSize) private var typeSize
  private var tab: BrainBattleTab { app.selectedTab }
  @State private var showInvite = false
  @State private var showSettings = false
  @State private var lastDismissedBattleID: String?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        header
        if let issue = app.invitationIssue {
          ErrorNotice(message: issue)
          HStack(spacing: 16) {
            if app.pendingLiveCode != nil { Button("Retry invitation") { app.retryInvitation() } }
            Button("Dismiss") { app.dismissInvitationIssue() }
          }.font(.subheadline).buttonStyle(.bordered)
        }
        if let message = app.safetyNotice {
          HStack {
            Label(message, systemImage: "checkmark.circle")
            Spacer()
            Button("Dismiss") { app.safetyNotice = nil }
          }.font(.footnote)
        }
        switch tab {
        case .home: socialHome
        case .games:
          GamesBrowseView()
        case .friends: friends
        case .profile: profile
        }
      }.padding(.horizontal, theme.pageInset).padding(.top, 10).padding(.bottom, 22)
        .frame(maxWidth: theme.contentWidth)
    }
    .frame(maxWidth: .infinity).background(theme.paper)
    .toolbar(.hidden, for: .navigationBar)
    .safeAreaInset(edge: .bottom, spacing: 0) { BrainBattleTabBar(selection: Binding(get:{app.selectedTab},set:{app.selectedTab=$0})) }
    .refreshable { await refresh() }
    .task(id: scenePhase) {
      if scenePhase == .active { await refresh() }
    }
    .sheet(isPresented: $showInvite) { InvitationEntryView() }
    .sheet(isPresented: $showSettings) { SettingsView() }
  }

  private func refresh() async {
    async let history: Void = app.refreshHome()
    async let room: Void = app.refreshActiveRoom()
    async let lastOpen: Void = app.refreshLastOpenRoom()
    if tab == .profile { await loadProfileStats() }
    _ = await (history, room, lastOpen)
  }

  private var header: some View {
    HStack(spacing: 10) {
      if tab == .home {
        BattleIllustration(motif: .game(.boxes))
          .frame(width: 36, height: 32)
          .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
      }
      Text(tab == .home ? "Brain Battle" : tab.rawValue)
        .font(theme.display(tab == .home && !theme.isGameNight ? .title3 : .largeTitle))
        .accessibilityAddTraits(.isHeader)
      Spacer(minLength: 4)
      Button { showSettings = true } label: {
        HStack(spacing: 6) {
          if tab == .home, !typeSize.isAccessibilitySize, let name = app.profile?.name {
            Text(name).font(.subheadline.weight(.semibold)).lineLimit(1)
          }
          PlayerAvatar(name: app.profile?.name ?? "You", avatarId: app.profile?.avatarId, size: 32)
        }
        .padding(.horizontal, 6).frame(minWidth: 44, minHeight: 44)
        .background(theme.surface, in: Capsule())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(app.profile.map { "\($0.name), player and settings" } ?? "Player and settings")
      .accessibilityIdentifier("openProfile")
    }
  }

  private var socialHome: some View {
    VStack(alignment: .leading, spacing: 12) {
      friendsHero
      if let room = app.resumableSoloRoom {
        resumeAction(room, title: room.status == "completed" ? "View Solo Result" : "Resume Solo Game", detail: BattleGame(rawValue: room.activeFormat)?.title ?? "Solo practice")
          .accessibilityIdentifier("resumeSoloGame")
      }
      activeRoom
      let layout = typeSize >= .xxLarge
        ? AnyLayout(VStackLayout(spacing: 10))
        : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
      layout {
        secondaryAction("Practice Solo", icon: "person.fill", color: theme.visualGame) {
          SoundEffects.shared.menu()
          app.path.append(.chooseGame(.solo))
        }.accessibilityIdentifier("practiceSolo")
        secondaryAction("Join with Code", icon: "number", color: theme.neutralToken) {
          SoundEffects.shared.menu()
          app.path.append(.joinRoom)
        }.accessibilityIdentifier("homeJoinCode")
      }
    }
  }

  private var friendsHero: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 8) {
        VStack(alignment: .leading, spacing: 8) {
          Text(theme.isGameNight ? "Gather your friends" : "Play with Friends")
            .font(theme.display()).tracking(-0.9)
            .accessibilityAddTraits(.isHeader)
          Text(theme.isGameNight ? "A little friendly competition." : "Get a code and invite your friends.")
            .font(.subheadline).foregroundStyle(theme.onHero.opacity(0.86))
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        if typeSize < .xxLarge {
          BattleIllustration(motif: .faceOff)
            .frame(minWidth: 78, idealWidth: 126, maxWidth: 144, minHeight: 112, maxHeight: 128)
        }
      }
      Button { SoundEffects.shared.menu(); app.path.append(.liveMenu) } label: {
        HStack {
          Text(theme.isGameNight ? "Play with Friends" : "Set up a room")
          Spacer(minLength: 8)
          Image(systemName: "arrow.right").accessibilityHidden(true)
        }
      }
      .buttonStyle(BattleButtonStyle())
      .accessibilityHint("Opens room setup")
      .accessibilityIdentifier("playLive")
    }
    .foregroundStyle(theme.onHero)
    .padding(18)
    .battleCard(theme.hero, radius: theme.panelRadius)
  }

  private func secondaryAction(_ title: String, icon: String, color: Color, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      VStack(alignment: .leading, spacing: 10) {
        HStack {
          Image(systemName: icon).font(.title3.weight(.semibold))
          Spacer(minLength: 8)
          Image(systemName: "arrow.up.right").font(.caption.weight(.bold))
        }.accessibilityHidden(true)
        Text(title)
          .font(theme.label(.subheadline))
          .fixedSize(horizontal: false, vertical: true)
      }
      .padding(14).frame(maxWidth: .infinity, alignment: .leading)
      .foregroundStyle(theme.printInk)
      .battleCard(color, radius: theme.controlRadius)
    }.buttonStyle(.plain)
  }

  @ViewBuilder private var activeRoom: some View {
    if let room = app.resumableRoom {
      resumeAction(room, title: "Return to Room", detail: room.code)
        .accessibilityIdentifier("resumeLiveRoom")
    }
  }

  private func resumeAction(_ room: LiveSnapshot, title: String, detail: String) -> some View {
    Button { app.path.append(.liveRoom(room.code, solo: room.mode == "solo")) } label: {
      HStack(spacing: 10) {
        Image(systemName: "arrow.uturn.forward.circle.fill").font(.title3).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 3) {
          Text(title).font(theme.label(.subheadline))
          Text(detail).font(.system(.caption, design: .monospaced, weight: .semibold))
        }
        Spacer(minLength: 4)
        Image(systemName: "chevron.right").font(.caption.weight(.bold)).accessibilityHidden(true)
      }
      .multilineTextAlignment(.leading)
      .padding(12).frame(minHeight: 48)
      .foregroundStyle(theme.printInk)
      .battleCard(theme.accent, radius: theme.controlRadius)
    }.buttonStyle(.plain)
  }

  private var friends: some View {
    VStack(alignment: .leading, spacing: 20) {
      Text("Better together").font(theme.display())
      Text("Invite friends with a room code and play together.")
        .font(.subheadline).foregroundStyle(theme.muted)
      Button("Play with Friends") { SoundEffects.shared.menu(); app.path.append(.liveMenu) }.buttonStyle(BattleButtonStyle())
      activeRoom

    }
  }

  private var profileScope: String {
    "\(app.configuration.apiURL.absoluteString)/\(app.profile?.id ?? "")"
  }

  private var profile: some View {
    VStack(alignment: .leading, spacing: 18) {
      VStack(spacing: 16) {
        HStack(spacing: 14) {
          PlayerAvatar(name: app.profile?.name ?? "You", avatarId: app.profile?.avatarId, size: 66)
            .accessibilityHidden(false).accessibilityElement(children: .ignore)
            .accessibilityLabel("Avatar: \(AvatarArtwork.presetID(app.profile?.avatarId))")
            .accessibilityIdentifier("profileAvatar")
          VStack(alignment: .leading, spacing: 4) {
            Text(app.profile?.name ?? "You").font(theme.display(.title2))
            if statsScope == profileScope, let totals {
              Text("\(totals.gamesPlayed) games played").font(.subheadline).foregroundStyle(theme.muted)
            }
          }
          Spacer(minLength: 0)
        }
        let actions = typeSize >= .xxLarge ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        actions {
          Button("Edit Profile") { showSettings = true }
            .buttonStyle(BattleButtonStyle()).accessibilityIdentifier("editProfile")
          Button("Match History") { app.path.append(.history) }
            .buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("profileMatchHistory")
        }
      }.padding(16).battleCard(theme.surface, radius: theme.panelRadius)

      if statsScope != profileScope || statsLoading {
        ProgressView("Loading statistics…").frame(maxWidth: .infinity)
      }
      if statsScope == profileScope {
        if let statsIssue {
          VStack(alignment: .leading, spacing: 8) {
            ErrorNotice(message: statsIssue)
            Button("Retry") { Task { await loadProfileStats() } }
              .buttonStyle(BattleButtonStyle(secondary: true)).disabled(statsLoading)
              .accessibilityIdentifier("retryProfileStats")
          }
        }
        if soloStats != nil || totals?.friendsCompleted != nil {
          VStack(alignment: .leading, spacing: 12) {
            if let soloStats {
              modeRow("Solo", "Completed runs", soloStats.totalRuns, "person.fill")
            }
            if let count = totals?.friendsCompleted {
              modeRow("Friends", "Completed matches", count, "person.2.fill")
            }
            if let count = totals?.ghostGames {
              modeRow("Ghost Mode", "Friends matches with ghost turns", count, "moon.stars.fill")
            }
          }.padding(16).battleCard(theme.surface, radius: theme.panelRadius)
        }
        if let soloStats { soloRecords(soloStats) }
      }

      if !app.battleActivities.isEmpty {
        Text("Recent games").font(theme.display(.title3))
        ForEach(app.battleActivities.prefix(3)) { activity in
          BattleActivityRow(activity: activity)
        }
      }
      Text("Your sign-in is stored on this iPhone. Your guest profile and game history are saved online.")
        .font(.footnote).foregroundStyle(theme.muted)
    }.foregroundStyle(theme.ink)
      .task(id: profileScope) { await loadProfileStats() }
  }

  private func modeRow(_ title: String, _ detail: String, _ count: Int, _ symbol: String) -> some View {
    HStack(spacing: 12) {
      Image(systemName: symbol).frame(width: 36, height: 36).foregroundStyle(theme.printInk)
        .background(theme.accent, in: Circle()).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.headline)
        Text(detail).font(.caption).foregroundStyle(theme.muted)
      }
      Spacer(minLength: 0)
      Text(count.formatted()).font(theme.display(.title2)).monospacedDigit()
    }.accessibilityElement(children: .combine)
  }

  private func soloRecords(_ summary: SoloSummary) -> some View {
    let bests = summary.profileBests
    return VStack(alignment: .leading, spacing: 10) {
      Text("Solo personal bests").font(theme.display(.title3)).accessibilityAddTraits(.isHeader)
      if bests.isEmpty {
        Text("Finish a Solo game to see your first record here.")
          .font(.subheadline).foregroundStyle(theme.muted)
      }
      ForEach(summary.games.sorted { ($0.format, $0.roundCount ?? 0) < ($1.format, $1.roundCount ?? 0) },
              id: \.title) { entry in
        if let game = BattleGame(rawValue: entry.format), let score = bests[entry.title] {
          HStack(spacing: 12) {
            GameArtwork(game: game, size: 42).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
              Text(entry.title).font(.subheadline.bold())
              Text(entry.runs == 1 ? "1 run" : "\(entry.runs) runs").font(.caption).foregroundStyle(theme.muted)
              if typeSize >= .xxLarge { Text(score).bold().monospacedDigit() }
            }
            Spacer(minLength: 0)
            if typeSize < .xxLarge { Text(score).bold().monospacedDigit().layoutPriority(1) }
          }.padding(12).battleCard(theme.surface, radius: theme.controlRadius)
            .accessibilityElement(children: .combine)
        }
      }
    }
  }

  private func loadProfileStats() async {
    guard !app.deletionPending, app.profile != nil, let api = app.api as? APIClient else { return }
    let scope = profileScope
    let request = UUID()
    statsRequest = request
    if statsScope != scope { totals = nil; soloStats = nil; statsScope = scope }
    statsLoading = true
    statsIssue = nil
    defer { if request == statsRequest { statsLoading = false } }
    async let played = api.profileSummary()
    async let solo = api.soloSummary()
    let summary = try? await played
    let records = try? await solo
    guard !Task.isCancelled, request == statsRequest, scope == profileScope, !app.deletionPending else { return }
    if let summary { totals = summary }
    if let records { soloStats = records }
    if summary == nil || records == nil {
      statsIssue = summary == nil && records == nil ? "Couldn’t refresh your statistics." :
        (records == nil ? "Couldn’t refresh your Solo records." : "Couldn’t refresh your game totals.")
    }
  }
}
