import SwiftUI

struct HomeView: View {
  @State private var gamesPlayed: Int?
  @State private var profileBests: [String: String] = [:]
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  private var tab: BrainBattleTab { app.selectedTab }
  @State private var showInvite = false
  @State private var showSettings = false
  @State private var lastDismissedBattleID: String?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        header
        switch tab {
        case .home: socialHome
        case .games:
          GamesBrowseView()
        case .friends: friends
        case .profile: profile
        }
      }.padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 24).frame(maxWidth: 560)
    }
    .frame(maxWidth: .infinity).background(BattleTheme.paper)
    .toolbar(.hidden, for: .navigationBar)
    .safeAreaInset(edge: .bottom, spacing: 0) { BrainBattleTabBar(selection: Binding(get:{app.selectedTab},set:{app.selectedTab=$0})) }
    .refreshable { await app.refreshHome(); await app.refreshActiveRoom() }.task { await app.refreshHome(); await app.refreshActiveRoom() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { Task { await app.refreshHome(); await app.refreshActiveRoom() } }
    }
    .sheet(isPresented: $showInvite) { InvitationEntryView() }
    .sheet(isPresented: $showSettings) { SettingsView() }
  }

  private var header: some View {
    HStack(spacing: 10) {
      if tab == .home {
        RivalryCubeIllustration().padding(3).frame(width: 35, height: 35)
          .background(BattleTheme.lavender, in: RoundedRectangle(cornerRadius: 11))
          .accessibilityHidden(true)
      }
      Text(tab == .home ? "Brain Battle" : tab.rawValue)
        .font(.system(.title3, design: .rounded, weight: .bold)).tracking(-0.5)
      Spacer()
      Button { showSettings = true } label: {
        PlayerAvatar(name: app.profile?.name ?? "You", avatarId: app.profile?.avatarId, size: 40)
      }.buttonStyle(.plain).frame(minWidth: 44, minHeight: 44)
        .accessibilityLabel("Player and settings").accessibilityIdentifier("openProfile")
    }.padding(.bottom, 5).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
  }

  private var socialHome: some View {
    VStack(alignment: .leading, spacing: 20) {
      Text("Ready to play?").font(.system(.largeTitle, design: .rounded, weight: .bold))
        .tracking(-1).padding(.vertical, 8).accessibilityAddTraits(.isHeader)
      HomePlayCard(title: "Play with\nFriends", subtitle: "Create a room", color: BattleTheme.lavender) {
        app.path.append(.liveMenu)
      }.accessibilityIdentifier("playLive")
      Button { app.path.append(.joinRoom) } label: {
        Label("Join with Code",systemImage:"number").font(.subheadline.weight(.semibold))
          .frame(maxWidth:.infinity,minHeight:48).padding(.horizontal,16)
          .background(BattleTheme.lavender.opacity(0.65),in:Capsule())
      }.buttonStyle(.plain).foregroundStyle(BattleTheme.ink).accessibilityIdentifier("homeJoinCode")
      Button { app.path.append(.chooseGame(.solo)) } label: {
        HStack(spacing: 16) {
          Image(systemName: "cube").font(.title2)
          Text("Practice Solo").font(.system(.headline, design: .rounded, weight: .bold))
          Spacer()
          Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(BattleTheme.muted)
        }.padding(20).background(BattleTheme.lavender.opacity(0.35), in: RoundedRectangle(cornerRadius: 20))
          .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(BattleTheme.border) }
      }.buttonStyle(.plain).accessibilityIdentifier("practiceSolo")
      activeRoom
    }
  }

  @ViewBuilder private var activeRoom: some View {
    if let room = app.resumableRoom {
      Button("Return to Room \(room.code)") { app.path.append(.liveRoom(room.code)) }
        .buttonStyle(BattleButtonStyle(secondary: true)).accessibilityIdentifier("resumeLiveRoom")
    }
  }

  private var friends: some View {
    VStack(alignment: .leading, spacing: 20) {
      Text("Better together").font(.system(.largeTitle, design: .rounded, weight: .bold))
      Text("Invite friends with a room code and play together.")
        .font(.subheadline).foregroundStyle(BattleTheme.muted)
      Button("Play with Friends") { app.path.append(.liveMenu) }.buttonStyle(BattleButtonStyle())
      activeRoom

    }
  }

  private var profile: some View {
    VStack(spacing: 20) {
      PlayerAvatar(name: app.profile?.name ?? "You", avatarId: app.profile?.avatarId, size: 80)
        .accessibilityHidden(false).accessibilityElement(children: .ignore)
        .accessibilityLabel("Avatar: \(app.profile?.avatarId ?? "fox")").accessibilityIdentifier("profileAvatar")
      Text(app.profile?.name ?? "You").font(.system(.title, design: .rounded, weight: .bold))
      Text(gamesPlayed.map { "\($0) games played" } ?? "Guest player").font(.subheadline).foregroundStyle(BattleTheme.muted)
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
      Text("Your guest profile is saved securely on this iPhone.")
        .font(.footnote).foregroundStyle(BattleTheme.muted).multilineTextAlignment(.center)
    }.padding(24).frame(maxWidth: .infinity)
      .background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 24))
  }

  private func sectionTitle(_ text: String) -> some View {
    Text(text).font(.system(.headline, design: .rounded, weight: .bold)).accessibilityAddTraits(.isHeader)
  }
}

private struct HomePlayCard: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let title: String
  var subtitle: String? = nil
  let color: Color
  var artwork: BattleGame? = nil
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 8) {
        VStack(alignment: .leading, spacing: 9) {
          Text(title).font(.system(.title2, design: .rounded, weight: .bold)).tracking(-0.7)
            .fixedSize(horizontal: false, vertical: true)
          if let subtitle {Text(subtitle).font(.subheadline).foregroundStyle(BattleTheme.muted)}
        }
        Spacer(minLength: 0)
        if !typeSize.isAccessibilitySize {
          if artwork == .boxes {
            RivalryCubeIllustration().frame(width: 92, height: 104)
          } else {
            Image(systemName: "gamecontroller.fill").font(.system(size: 60))
              .foregroundStyle(BattleTheme.purple).rotationEffect(.degrees(-10)).frame(width: 92)
          }
        }
        if !typeSize.isAccessibilitySize {
          Image(systemName: "chevron.right").font(.headline)
        }
      }.padding(.horizontal, 24).padding(.vertical, 22)
        .frame(maxWidth: .infinity, minHeight: 148, alignment: .leading)
        .background(color, in: RoundedRectangle(cornerRadius: 23))
        .contentShape(RoundedRectangle(cornerRadius: 23))
    }.buttonStyle(.plain)
      .accessibilityLabel(title.replacingOccurrences(of: "\n", with: " "))
  }
}
