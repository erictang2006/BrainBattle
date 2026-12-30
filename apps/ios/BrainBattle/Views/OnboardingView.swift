import SwiftUI

struct OnboardingView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @ScaledMetric(relativeTo: .largeTitle) private var titleSize = 44.0
  @State private var name = ""
  @State private var showSettings = false
  var body: some View {
    let nameLength = name.trimmingCharacters(in: .whitespacesAndNewlines).count
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        Label("Brain Battle", systemImage: "cube.fill")
          .font(theme.display(.title2))
          .foregroundStyle(theme.ink).padding(.top, 12)
        if app.deletionFinished {
          Label("Your guest account was deleted.", systemImage: "checkmark.circle")
            .accessibilityIdentifier("accountDeletionComplete")
        }
        BattleCubeIllustration()
          .frame(height: 160).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 12) {
          Eyebrow(text: "A little friendly brain power")
          Text("Great minds.\nFriendly rivals.")
            .font(.system(size: titleSize, weight: .heavy, design: theme.displayDesign)).tracking(-1)
            .accessibilityAddTraits(.isHeader)
          Text("Play with friends or practice at your own pace. Pick a name your friends will recognize.")
            .font(.subheadline).foregroundStyle(theme.muted).lineSpacing(4)
        }
        VStack(alignment: .leading, spacing: 9) {
          Eyebrow(text: "Your player name")
          TextField("Cube Captain", text: $name)
            .textContentType(.nickname).autocorrectionDisabled().submitLabel(.go)
            .padding(18).battleCard(theme.surface, radius: theme.controlRadius)
            .accessibilityLabel("Player name").accessibilityIdentifier("onboardingName")
            .onSubmit { Task { await app.onboard(name: name) } }
          Text("2–24 characters · letters, numbers, spaces, _ or -")
            .font(.caption).foregroundStyle(theme.muted)
        }
        if let error = app.error { ErrorNotice(message: error) }
        Button {
          SoundEffects.shared.menu()
          Task { await app.onboard(name: name) }
        } label: {
          HStack {
            Text(app.busy ? "Setting up your profile…" : app.profile == nil ? "Create Guest Profile" : "Let’s play")
            Image(systemName: "arrow.right")
          }
        }
        .buttonStyle(BattleButtonStyle()).disabled(
          app.busy || !(2...24).contains(nameLength)
        )
        .accessibilityIdentifier("onboardingContinue")
        Label("Brain Battle saves your guest profile and game history online. You can delete your account in Settings.", systemImage: "lock.shield")
          .font(.caption).foregroundStyle(theme.muted).frame(maxWidth: .infinity)
        VStack(alignment: .leading, spacing: 12) { LegalPageButtons() }
        if app.profile != nil {
          Button("Settings") { showSettings = true }
        }
        #if DEBUG
          if app.profile == nil { Button("Development server settings") { showSettings = true } }
        #endif
      }.padding(24)
    }.background(theme.paper).scrollDismissesKeyboard(.interactively)
      .sheet(isPresented: $showSettings) { SettingsView() }
  }
}
