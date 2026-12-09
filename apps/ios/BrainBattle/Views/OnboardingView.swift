import SwiftUI

struct OnboardingView: View {
  @Environment(AppModel.self) private var app
  @State private var name = ""
  @State private var showSettings = false
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        Label("Brain Battle", systemImage: "cube.fill")
          .font(.system(.title2, design: .rounded, weight: .heavy))
          .foregroundStyle(BattleTheme.ink).padding(.top, 12)
        if app.deletionFinished {
          Label("Your guest account was deleted.", systemImage: "checkmark.circle")
            .accessibilityIdentifier("accountDeletionComplete")
        }
        RivalryCubeIllustration()
          .frame(height: 160).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 12) {
          Eyebrow(text: "A little friendly brain power")
          Text("Great minds.\nFriendly rivals.")
            .font(.system(size: 44, weight: .heavy, design: .rounded)).tracking(-2)
          Text("Play with friends or practice at your own pace. Pick a name your friends will recognize.")
            .font(.subheadline).foregroundStyle(BattleTheme.muted).lineSpacing(4)
        }
        VStack(alignment: .leading, spacing: 9) {
          Eyebrow(text: "Your player name")
          TextField("Cube Captain", text: $name)
            .textContentType(.nickname).autocorrectionDisabled().submitLabel(.go)
            .padding(18).background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 16))
            .accessibilityIdentifier("onboardingName")
            .onSubmit { Task { await app.onboard(name: name) } }
          Text("2–24 characters · letters, numbers, spaces, _ or -")
            .font(.caption).foregroundStyle(BattleTheme.muted)
        }
        if let error = app.error { ErrorNotice(message: error) }
        Button {
          Task { await app.onboard(name: name) }
        } label: {
          HStack {
            Text(app.busy ? "Setting up your profile…" : app.profile == nil ? "Create Guest Profile" : "Let’s play")
            Image(systemName: "arrow.right")
          }
        }
        .buttonStyle(BattleButtonStyle()).disabled(
          app.busy || name.trimmingCharacters(in: .whitespacesAndNewlines).count < 2
            || name.count > 24
        )
        .accessibilityIdentifier("onboardingContinue")
        Label("Brain Battle saves your guest profile and game history online. You can delete your account in Settings.", systemImage: "lock.shield")
          .font(.caption).foregroundStyle(BattleTheme.muted).frame(maxWidth: .infinity)
        VStack(alignment: .leading, spacing: 12) { LegalPageButtons() }
        if app.profile != nil {
          Button("Settings") { showSettings = true }
        }
        #if DEBUG
          if app.profile == nil { Button("Development server settings") { showSettings = true } }
        #endif
      }.padding(24)
    }.background(BattleTheme.paper).scrollDismissesKeyboard(.interactively)
      .sheet(isPresented: $showSettings) { SettingsView() }
  }
}
