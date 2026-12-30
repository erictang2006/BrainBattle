import SwiftUI

@main struct BrainBattleApp: App {
  @State private var app = AppModel()
  @AppStorage(BattleTheme.preferenceKey) private var theme: BattleTheme = .socialRivalry
  @AppStorage(VisualBoardColor.key) private var visualColor = VisualBoardColor.ocean
  @AppStorage(CubeBoardColor.key) private var cubeColor = CubeBoardColor.terracotta
  init() {
    LiveTiming.event("App initialized")
    Task.detached(priority: .background) {
      // Remove the retired disk cache on upgrade without touching guest credentials or preferences.
      let files = FileManager.default
      guard let caches = files.urls(for: .cachesDirectory, in: .userDomainMask).first else { return }
      try? files.removeItem(at: caches.appendingPathComponent("BrainBattle-AvatarCache-v1"))
    }
  }

  var body: some Scene {
    WindowGroup {
      RootView()
        .onAppear { SoundEffects.shared.preload() }
        .environment(app)
        .environment(\.battleTheme, theme)
        .environment(\.gameColors, GameColors(visual: visualColor.rawValue, cubes: cubeColor.rawValue))
        .tint(theme.navigationTint)
    }
  }
}

struct RootView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @State private var showSettings = false
  @State private var confirmFresh = false
  @State private var confirmRestrictedDeletion = false
  var body: some View {
    @Bindable var app = app
    NavigationStack(path: $app.path) {
      Group {
        if app.loading {
          VStack(spacing: 20) {
            Image(systemName: "brain.head.profile").font(.system(size: 60)).foregroundStyle(
              theme.orange)
            ProgressView("Warming up your brain…")
          }.frame(maxWidth: .infinity, maxHeight: .infinity).background(theme.paper)
        } else if app.deletionPending {
          ScrollView {
            VStack(spacing: 20) {
              Text("Delete Account").font(.title.bold()).accessibilityAddTraits(.isHeader)
              if app.deletingAccount {
                ProgressView("Deleting your guest account…")
              } else {
                if let message = app.deletionMessage { ErrorNotice(message: message) }
                Button("Check deletion") { Task { await app.retryAccountDeletion() } }
                  .buttonStyle(BattleButtonStyle())
                  .accessibilityIdentifier("retryAccountDeletion")
              }
            }.padding(24).frame(maxWidth: 560)
          }.frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(theme.paper)
            .task {
              while app.deletionPending {
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
                await app.retryAccountDeletion()
              }
            }
        } else if let issue = app.authIssue {
          ScrollView {
            VStack(alignment: .leading, spacing: 16) {
              Text(issue == "guest_restricted" ? "Guest account restricted" : "Guest session unavailable")
                .font(.title.bold()).accessibilityAddTraits(.isHeader)
              if let error = app.error { ErrorNotice(message: error) }
              Text("Use your original device to retry. Contact support for account access or deletion help.")
              Button("Retry") {
                app.loading = true
                Task { await app.connect() }
              }.buttonStyle(BattleButtonStyle())
              if issue == "guest_terminal" {
                Button("Start Fresh", role: .destructive) { confirmFresh = true }
              } else {
                Button("Delete Account", role: .destructive) { confirmRestrictedDeletion = true }
                  .disabled(app.deletingAccount)
                if let message = app.deletionMessage { ErrorNotice(message: message) }
              }
              LegalPageButtons()
            }.padding(24)
          }.background(theme.paper)
        } else if app.needsOnboarding {
          OnboardingView()
        } else if app.profile == nil {
          ScrollView {
            VStack(alignment: .leading, spacing: 20) {
              Image(systemName: "antenna.radiowaves.left.and.right").font(.largeTitle)
                .accessibilityHidden(true)
              Text("Couldn’t connect").font(.system(.largeTitle, design: theme.displayDesign, weight: .bold))
                .accessibilityAddTraits(.isHeader)
              ErrorNotice(message: app.error ?? "Connect to the internet to play and recover saved games.")
              Button("Try again") {
                app.loading = true
                Task { await app.connect() }
              }.buttonStyle(BattleButtonStyle())
                .accessibilityIdentifier("retryGuestConnection")
              LegalPageButtons()
              #if DEBUG
                Button("Development server settings") { showSettings = true }
              #endif
            }.padding(24).frame(maxWidth: 560)
          }.frame(maxWidth: .infinity).background(theme.paper)
        } else {
          HomeView()
        }
      }
      .modifier(BattleNavigationStyle())
      .navigationDestination(for: AppRoute.self) { route in
        Group {
          switch route {
          case .chooseGame(let mode): GameSelectionView(mode: mode)
          case .gameModes(let game): GameModesView(game:game)
          case .selectedLiveMenu(let format): LiveMenuView(initialFormat:format,gameSelected:true)
          case .history: BattleHistoryView()
          case .quickMath: QuickMathMenuView()
          case .objectMemory: ObjectMemoryMenuView()
          case .oddOneOut: OddOneOutMenuView()
          case .oddSoloSetup: OddOneOutMenuView(soloOnly: true)
          case .mixedLiveMenu: LiveMenuView(initialFormat: "mixed-battle")
          case .oddLiveMenu: LiveMenuView(initialFormat: "odd-one-out",gameSelected:true)
          case .reactionTime: ReactionTimeMenuView()
          case .reactionLiveMenu: LiveMenuView(initialFormat: "reaction-time",gameSelected:true)
          case .numberMemory: NumberMemoryMenuView()
          case .numberLiveMenu: LiveMenuView(initialFormat: "number-memory",gameSelected:true)
          case .visualMemory: VisualMemoryMenuView()
          case .memoryLiveMenu: LiveMenuView(initialFormat: "visual-memory",gameSelected:true)
          case .liveMenu: LiveMenuView()
          case .joinRoom: LiveMenuView(joinOnly:true)
          case .liveRoom(let code, let solo):
            LiveRoomView(code: code, playerID: app.profile?.id ?? "", apiURL: app.configuration.apiURL, solo: solo).id(code)
          case .match(let id): MatchView(id: id, api: app.api).id(id)
          case .invitation(let token): InvitationView(token: token)
          }
        }
        .modifier(BattleNavigationStyle())
      }
    }
    .foregroundStyle(theme.ink)
    .task { await app.connect() }
    .onOpenURL { app.openInvitation($0.absoluteString) }
    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) {
      if let url = $0.webpageURL { app.openInvitation(url.absoluteString) }
    }
    .confirmationDialog("Start fresh?", isPresented: $confirmFresh, titleVisibility: .visible) {
      Button("Start Fresh", role: .destructive) { Task { await app.startFreshAfterSessionLoss() } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("You may permanently lose access to previous guest history. A new profile is created only when you choose to create one.")
    }
    .confirmationDialog("Permanently delete this guest account?", isPresented: $confirmRestrictedDeletion, titleVisibility: .visible) {
      Button("Permanently Delete Account", role: .destructive) { Task { await app.requestAccountDeletion() } }
      Button("Cancel", role: .cancel) {}
    }
    .sheet(isPresented: $showSettings) { SettingsView() }
  }
}
