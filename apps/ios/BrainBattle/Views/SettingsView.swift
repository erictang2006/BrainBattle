import SwiftUI

struct SettingsView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var avatarId = "fox"
  @State private var collection = "Characters"
  @State private var busy = false
  @State private var error: String?
  @State private var confirmDeletion = false
  @AppStorage("soundEffectsEnabled") private var soundEffectsEnabled = true
  #if DEBUG
    @State private var apiOrigin = ""
    @State private var webOrigin = ""
  #endif
  var body: some View {
    NavigationStack {
      Form {
        if app.profile != nil && !app.deletionPending {
        Section("Your guest profile") {
          TextField("Player name", text: $name).textContentType(.nickname).autocorrectionDisabled()
          VStack(spacing: 16) {
            AvatarArtwork(id: avatarId).frame(width: 100, height: 100)
            Picker("Avatar collection", selection: $collection) {
              Text("Characters").tag("Characters")
              Text("Icons").tag("Icons")
            }.pickerStyle(.segmented)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 64))], spacing: 16) {
              ForEach(
                collection == "Characters" ? AvatarArtwork.characters : AvatarArtwork.icons,
                id: \.self
              ) { id in
                Button {
                  avatarId = id
                } label: {
                  AvatarArtwork(id: id).frame(width: 60, height: 60).padding(5)
                    .overlay {
                      Circle().stroke(avatarId == id ? BattleTheme.purple : .clear, lineWidth: 3)
                    }
                    .overlay(alignment: .bottomTrailing) {
                      if avatarId == id {
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(
                          BattleTheme.purple
                        ).background(BattleTheme.paper, in: Circle())
                      }
                    }
                }.buttonStyle(.plain).accessibilityLabel(id.capitalized)
                  .accessibilityAddTraits(avatarId == id ? .isSelected : [])
                  .accessibilityIdentifier("avatar.\(id)")
              }
            }
          }.padding(.vertical, 12)
          Button("Save Profile") {
            Task {
              busy = true
              defer { busy = false }
              do {
                app.profile = try await APIClient(baseURL: app.configuration.apiURL).updateProfile(
                  name: name, avatarId: avatarId)
                dismiss()
              } catch { self.error = error.localizedDescription }
            }
          }.disabled(busy || name.count < 2 || name.count > 24)
          Text(
            "Your sign-in credential is kept securely on this iPhone. Your guest profile and game history are saved online."
          )
          .font(.footnote).foregroundStyle(BattleTheme.muted)
        }
        }
        Section("Game preferences") {
          Toggle("Sound Effects",isOn:$soundEffectsEnabled).accessibilityIdentifier("soundEffectsToggle")
            .onChange(of:soundEffectsEnabled){_,enabled in if !enabled {SoundEffects.shared.stop()}}
        }
        Section("Privacy, Support and Account") {
          LegalPageButtons()
          if app.profile != nil && !app.deletionPending {
            Button("Delete Account", role: .destructive) { confirmDeletion = true }
              .disabled(busy || app.deletingAccount)
              .accessibilityIdentifier("deleteAccount")
            if app.deletingAccount { ProgressView("Deleting your guest account…") }
            if let message = app.deletionMessage { ErrorNotice(message: message) }
          }
        }
        #if DEBUG
          Section("Development servers") {
            TextField("API origin", text: $apiOrigin).keyboardType(.URL)
              .textInputAutocapitalization(.never).autocorrectionDisabled()
            TextField("Web / invitation origin", text: $webOrigin).keyboardType(.URL)
              .textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Connect to server") {
              Task {
                busy = true
                defer { busy = false }
                if await app.configure(apiOrigin: apiOrigin, webOrigin: webOrigin) {
                  dismiss()
                } else {
                  error = app.error
                }
              }
            }.disabled(busy)
            Text(
              "Simulator: localhost. iPhone: your Mac’s LAN address. Credentials are isolated for each API origin."
            )
            .font(.footnote)
          }
        #endif
        if let error { Section { ErrorNotice(message: error) } }
      }.scrollContentBackground(.hidden).background(BattleTheme.paper).navigationTitle(
        "Edit Profile"
      )
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
      .confirmationDialog("Permanently delete your guest account?", isPresented: $confirmDeletion, titleVisibility: .visible) {
        Button("Permanently Delete Account", role: .destructive) {
          Task { await app.requestAccountDeletion() }
        }.accessibilityIdentifier("confirmAccountDeletion")
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("Your guest profile, solo history and saved answers will be deleted. Shared results may remain under an anonymous label so friends can keep their scores. This cannot be undone.")
      }
      .onChange(of: app.deletionPending) { _, pending in if pending { dismiss() } }
      .onAppear {
        name = app.profile?.name ?? ""
        avatarId = app.profile?.avatarId ?? "fox"
        #if DEBUG
          apiOrigin = app.configuration.apiURL.absoluteString
          webOrigin = app.configuration.webURL.absoluteString
        #endif
      }
    }
  }
}

struct LegalPageButtons: View {
  @Environment(\.openURL) private var openURL
  @State private var linkProblem: String?

  var body: some View {
    ForEach(LegalPage.allCases) { page in
      Button {
        guard let url = page.url(origin: LegalPage.configuredOrigin) else {
          linkProblem = "The Brain Battle support website has not been configured for this build."
          return
        }
        linkProblem = nil
        openURL(url) { accepted in
          if !accepted { linkProblem = "Check your internet connection and try opening the page again." }
        }
      } label: {
        Label(page.title, systemImage: "arrow.up.right.square")
      }
      .accessibilityIdentifier("legal.\(page.rawValue)")
    }
    Text("Opens in your browser. An internet connection is required.")
      .font(.footnote)
      .foregroundStyle(BattleTheme.muted)
    if let linkProblem { ErrorNotice(message: linkProblem) }
  }
}
