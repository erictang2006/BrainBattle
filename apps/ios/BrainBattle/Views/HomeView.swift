import SwiftUI

struct HomeView: View {
  @Environment(\.battleTheme) private var theme
  @State private var gamesPlayed: Int?
  @State private var profileBests: [String: String] = [:]
  @State private var statsPlayerID: String?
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
          app.path.append(.chooseGame(.solo))
        }.accessibilityIdentifier("practiceSolo")
        secondaryAction("Join with Code", icon: "number", color: theme.neutralToken) {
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
      Button { app.path.append(.liveMenu) } label: {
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
      Button("Play with Friends") { app.path.append(.liveMenu) }.buttonStyle(BattleButtonStyle())
      activeRoom

    }
  }

  private var profile: some View {
    VStack(spacing: 20) {
      PlayerAvatar(name: app.profile?.name ?? "You", avatarId: app.profile?.avatarId, size: 80)
        .accessibilityHidden(false).accessibilityElement(children: .ignore)
        .accessibilityLabel("Avatar: \(AvatarArtwork.presetID(app.profile?.avatarId))").accessibilityIdentifier("profileAvatar")
      Text(app.profile?.name ?? "You").font(.system(.title, design: .rounded, weight: .bold))
      Text(gamesPlayed.map { "\($0) games played" } ?? "Guest player").font(.subheadline).foregroundStyle(theme.muted)
      Button { showSettings = true } label: {
        Label("Edit Profile", systemImage: "pencil")
      }.buttonStyle(BattleButtonStyle()).accessibilityIdentifier("editProfile")
      Button { app.path.append(.history) } label: {
        Label("Match History", systemImage: "clock.arrow.circlepath")
      }.buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("profileMatchHistory")
      ForEach(profileBests.keys.sorted(), id: \.self) { game in
        HStack { Text(game); Spacer(); Text(profileBests[game] ?? "").bold() }.font(.subheadline)
      }
      ForEach(app.battleActivities.prefix(3)) { activity in
        Button { app.path.append(activity.route) } label: {
          HStack { Text(activity.game.title); Spacer(); Text(activity.date, style: .date) }.font(.subheadline)
        }.frame(minHeight: 44)
      }
      Text("Your sign-in is stored on this iPhone. Your guest profile and game history are saved online.")
        .font(.footnote).foregroundStyle(theme.muted).multilineTextAlignment(.center)
    }.padding(24).frame(maxWidth: .infinity)
      .background(theme.surface, in: RoundedRectangle(cornerRadius: 24))
      .task(id: app.profile?.id) { await loadProfileStats() }
  }

  /// Best-effort: a failed request keeps the last values and never surfaces an error.
  private func loadProfileStats() async {
    guard !app.deletionPending, let playerID = app.profile?.id, let api = app.api as? APIClient else { return }
    // Another guest's numbers must never show while this guest's load is in flight.
    if statsPlayerID != playerID { gamesPlayed = nil; profileBests = [:]; statsPlayerID = playerID }
    async let played = api.profileSummary()
    async let solo = api.soloSummary()
    let summary = try? await played
    let soloSummary = try? await solo
    guard app.profile?.id == playerID, !Task.isCancelled else { return }
    if let summary { gamesPlayed = summary.gamesPlayed }
    if let soloSummary { profileBests = soloSummary.profileBests }
  }

}
