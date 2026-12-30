import SwiftUI

struct SettingsView: View {
  @Environment(\.battleTheme) private var theme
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
        AppearanceSection()
        GameColorsSection()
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
                      Circle().stroke(avatarId == id ? theme.purple : .clear, lineWidth: 3)
                    }
                    .overlay(alignment: .bottomTrailing) {
                      if avatarId == id {
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(
                          theme.purple
                        ).background(theme.paper, in: Circle())
                      }
                    }
                }.buttonStyle(.plain).accessibilityLabel(id.capitalized)
                  .accessibilityAddTraits(avatarId == id ? .isSelected : [])
                  .accessibilityIdentifier("avatar.\(id)")
              }
            }
          }.padding(.vertical, 12)
          Button("Save Profile") {
            SoundEffects.shared.menu()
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
          .font(.footnote).foregroundStyle(theme.muted)
        }.listRowBackground(theme.formRow)
        }
        Section("Game preferences") {
          Toggle("Sound Effects",isOn:$soundEffectsEnabled).accessibilityIdentifier("soundEffectsToggle")
            .onChange(of:soundEffectsEnabled){_,enabled in if !enabled {SoundEffects.shared.stop()}}
        }.listRowBackground(theme.formRow)
        Section("Privacy, Support and Account") {
          LegalPageButtons()
          if app.profile != nil { NavigationLink("Blocked Players") { BlockedPlayersView() } }
          if app.profile != nil && !app.deletionPending {
            Button("Delete Account", role: .destructive) { confirmDeletion = true }
              .disabled(busy || app.deletingAccount)
              .accessibilityIdentifier("deleteAccount")
            if app.deletingAccount { ProgressView("Deleting your guest account…") }
            if let message = app.deletionMessage { ErrorNotice(message: message) }
          }
        }.listRowBackground(theme.formRow)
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
          }.listRowBackground(theme.formRow)
        #endif
        if let error { Section { ErrorNotice(message: error) }.listRowBackground(theme.formRow) }
      }.scrollContentBackground(.hidden).background(theme.paper).navigationTitle(
        "Edit Profile"
      )
      .modifier(BattleNavigationStyle())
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
        avatarId = AvatarArtwork.presetID(app.profile?.avatarId)
        collection = AvatarArtwork.icons.contains(avatarId) ? "Icons" : "Characters"
        #if DEBUG
          apiOrigin = app.configuration.apiURL.absoluteString
          webOrigin = app.configuration.webURL.absoluteString
        #endif
      }
    }
  }
}

private struct AppearanceSection: View {
  @AppStorage(BattleTheme.preferenceKey) private var selection: BattleTheme = .socialRivalry
  @Environment(\.battleTheme) private var theme
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    Section("Appearance") {
      ForEach(BattleTheme.allCases) { option in
        Button {
          selection = option
        } label: {
          let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(spacing: 12))
          layout {
            preview(option)
            VStack(alignment: .leading, spacing: 4) {
              Text(option.title).font(.headline)
              Text(option.subtitle).font(.subheadline).foregroundStyle(theme.muted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
          }
          .padding(.trailing, 32)
          .frame(minHeight: 44)
          .foregroundStyle(theme.ink)
          .overlay(alignment: .topTrailing) {
            if selection == option {
              Image(systemName: "checkmark.circle.fill")
                .font(.title3).foregroundStyle(theme.navigationTint)
                .accessibilityHidden(true)
            }
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("appearance.\(option.rawValue)")
        .accessibilityAddTraits(selection == option ? .isSelected : [])
      }
    }.listRowBackground(theme.formRow)
  }

  private func preview(_ option: BattleTheme) -> some View {
    let swatches = [option.accent, option.visualGame, option.cubesGame]
    return VStack(spacing: 3) {
      HStack(spacing: 1) {
        Text("Aa")
          .font(option.display(.caption)).lineLimit(1).minimumScaleFactor(0.6)
          .foregroundStyle(option.onHero)
        BattleIllustration(motif: .faceOff)
          .environment(\.battleTheme, option)
          .frame(width: 28, height: 23)
      }
      .frame(maxWidth: .infinity)
      .background(option.hero, in: RoundedRectangle(cornerRadius: 4))
      HStack(spacing: 3) {
        ForEach(swatches.indices, id: \.self) { index in
          RoundedRectangle(cornerRadius: 2).fill(swatches[index])
        }
      }.frame(height: 8)
    }
    .padding(4).frame(width: 68, height: 44)
    .background(option.paper, in: RoundedRectangle(cornerRadius: 6))
    .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(option.border) }
    .accessibilityHidden(true)
  }
}

struct LegalPageButtons: View {
  @Environment(\.openURL) private var openURL
  @State private var linkProblem: String?

  var body: some View {
    if let origin = LegalPage.configuredOrigin {
      ForEach(LegalPage.allCases) { page in
        Button {
          guard let url = page.url(origin: origin) else { return }
          linkProblem = nil
          openURL(url) { accepted in
            if !accepted { linkProblem = "Check your internet connection and try opening the page again." }
          }
        } label: {
          Label(page.title, systemImage: "arrow.up.right.square")
            .frame(minHeight: 44, alignment: .leading)
        }
        .accessibilityIdentifier("legal.\(page.rawValue)")
        .accessibilityHint("Opens in your browser")
      }
      if let linkProblem { ErrorNotice(message: linkProblem) }
    } else {
      ErrorNotice(message: "Privacy, terms and support links are unavailable in this build.")
    }
  }
}

struct PlayerSafetyButton: View {
  let name: String
  let interaction: SafetyInteraction
  var onKick: (() async throws -> Void)? = nil
  var onBlock: ([String]) -> Void = { _ in }
  @State private var showing = false

  var body: some View {
    Button { showing = true } label: {
      Image(systemName: "ellipsis.circle").font(.title3)
        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.borderless)
      .accessibilityLabel("Safety actions for \(name)")
      .sheet(isPresented: $showing) {
        PlayerSafetySheet(name: name, interaction: interaction, onKick: onKick, onBlock: onBlock)
      }
  }
}

private struct PlayerSafetySheet: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @Environment(\.dismiss) private var dismiss
  let name: String
  let interaction: SafetyInteraction
  let onKick: (() async throws -> Void)?
  let onBlock: ([String]) -> Void
  @State private var pendingKick: (() async throws -> Void)?
  @State private var confirmKick = false
  @State private var category = ""
  @State private var busy = false
  @State private var message: String?
  @State private var confirmBlock = false

  var body: some View {
    NavigationStack {
      Form {
        Section("Report Player") {
          Picker("Reason", selection: $category) {
            Text("Choose a reason").tag("")
            Text("Inappropriate display name").tag("name")
            Text("Harassment or abusive behavior").tag("abuse")
            Text("Cheating or disruptive behavior").tag("disruption")
            Text("Other").tag("other")
          }
          Button("Submit report") { Task { await send(block: false) } }
            .disabled(category.isEmpty || busy)
        }.listRowBackground(theme.formRow)
        Section {
          Button("Block Player", role: .destructive) { confirmBlock = true }.disabled(busy)
        }.listRowBackground(theme.formRow)
        if let onKick {
          Section {
            Button("Kick from Room", role: .destructive) {
              pendingKick = onKick
              confirmKick = true
            }.disabled(busy)
          }.listRowBackground(theme.formRow)
        }
        if busy { ProgressView().listRowBackground(theme.formRow) }
        if let message { Text(message).listRowBackground(theme.formRow) }
      }.navigationTitle(name)
        .scrollContentBackground(theme.isGameNight ? .hidden : .automatic)
        .background(theme.isGameNight ? theme.paper : .clear)
        .modifier(BattleNavigationStyle())
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .alert("Remove \(name)?", isPresented: $confirmKick) {
          Button("Cancel", role: .cancel) { pendingKick = nil }
          Button("Kick Player", role: .destructive) {
            guard let action = pendingKick else { return }
            pendingKick = nil
            Task { await kick(action) }
          }
        } message: {
          Text("They will be removed from this room.")
        }
        .confirmationDialog("Block this player?", isPresented: $confirmBlock, titleVisibility: .visible) {
          Button("Block Player", role: .destructive) { Task { await send(block: true) } }
          Button("Cancel", role: .cancel) {}
        } message: {
          Text("You’ll leave any active rooms with this player. You can unblock them in Settings.")
        }
    }
  }

  private func kick(_ action: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try await action()
      dismiss()
    } catch { message = error.localizedDescription }
  }

  private func send(block: Bool) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    let api = APIClient(baseURL: app.configuration.apiURL)
    do {
      if block {
        let rooms = try await api.blockPlayer(interaction)
        message = "Player blocked."
        if !rooms.isEmpty {
          dismiss()
          onBlock(rooms)
        }
      } else {
        try await api.reportPlayer(interaction, category: category)
        message = "Report received."
      }
    } catch { message = error.localizedDescription }
  }
}

private struct BlockedPlayersView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @State private var players: [BlockedPlayer] = []
  @State private var busy = false
  @State private var message: String?

  var body: some View {
    List {
      if busy { ProgressView("Loading blocked players…").listRowBackground(theme.formRow) }
      if !busy && players.isEmpty && message == nil { Text("No blocked players.").listRowBackground(theme.formRow) }
      if let message {
        ErrorNotice(message: message).listRowBackground(theme.formRow)
        Button("Retry") { Task { await load() } }.listRowBackground(theme.formRow)
      }
      ForEach(players) { player in
        HStack {
          Text(player.name)
          Spacer()
          Button("Unblock") {
            Task { await load(unblocking: player.id) }
          }.disabled(busy)
        }.listRowBackground(theme.formRow)
      }
    }.navigationTitle("Blocked Players")
      .scrollContentBackground(theme.isGameNight ? .hidden : .automatic)
      .background(theme.isGameNight ? theme.paper : .clear)
      .task { await load() }
  }

  private func load(unblocking id: String? = nil) async {
    guard !busy else { return }
    busy = true
    message = nil
    defer { busy = false }
    let api = APIClient(baseURL: app.configuration.apiURL)
    do {
      if let id { try await api.unblockPlayer(id: id) }
      players = try await api.blockedPlayers()
    } catch { message = error.localizedDescription }
  }
}

private struct GameColorsSection: View {
  @AppStorage(VisualBoardColor.key) private var visual = VisualBoardColor.ocean
  @AppStorage(CubeBoardColor.key) private var cubes = CubeBoardColor.terracotta
  @Environment(\.battleTheme) private var theme

  var body: some View {
    Section {
      palettePicker("Visual Memory", selection: $visual, options: VisualBoardColor.allCases,
        title: \.title, colors: \.swatches)
      palettePicker("Counting Boxes", selection: $cubes, options: CubeBoardColor.allCases,
        title: \.title, colors: \.swatches)
      Button("Reset Game Colors") { visual = .ocean; cubes = .terracotta }
        .disabled(visual == .ocean && cubes == .terracotta)
    } header: {
      Text("Game Colors")
    } footer: {
      Text("Saved on this device. New matches use your selected colors.")
    }.listRowBackground(theme.formRow)
  }

  private func palettePicker<P: Identifiable & Hashable>(_ name: String, selection: Binding<P>,
    options: [P], title: KeyPath<P, String>, colors: KeyPath<P, [UInt32]>) -> some View {
    DisclosureGroup {
      ForEach(options) { option in
        Button {
          selection.wrappedValue = option
        } label: {
          HStack(spacing: 10) {
            preview(option[keyPath: colors])
            Text(option[keyPath: title]).frame(maxWidth: .infinity, alignment: .leading)
            if selection.wrappedValue == option {
              Image(systemName: "checkmark").accessibilityHidden(true)
            }
          }.frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
          .accessibilityAddTraits(selection.wrappedValue == option ? .isSelected : [])
      }
    } label: {
      VStack(alignment: .leading, spacing: 5) {
        Text(name)
        HStack {
          preview(selection.wrappedValue[keyPath: colors])
          Text(selection.wrappedValue[keyPath: title]).font(.subheadline).foregroundStyle(theme.muted)
        }
      }
    }.accessibilityIdentifier("gameColors.\(name)")
  }

  private func preview(_ colors: [UInt32]) -> some View {
    HStack(spacing: 3) {
      ForEach(colors, id: \.self) { hex in
        RoundedRectangle(cornerRadius: 3).fill(gameColor(hex)).frame(width: 14, height: 18)
          .overlay { RoundedRectangle(cornerRadius: 3).strokeBorder(.primary.opacity(0.16)) }
      }
    }.accessibilityHidden(true)
  }
}
