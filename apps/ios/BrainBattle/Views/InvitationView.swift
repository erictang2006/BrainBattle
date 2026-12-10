import SwiftUI

struct InvitationEntryView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @Environment(\.dismiss) private var dismiss
  @State private var link = ""
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 22) {
          Text("Join a Challenge").font(theme.display())
          Text(
            "Paste the challenge code your friend sent. You’ll see who invited you before accepting."
          )
          .foregroundStyle(theme.muted)
          TextField("Paste challenge code", text: $link, axis: .vertical)
            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.asciiCapable)
            .padding(18).background(theme.surface, in: RoundedRectangle(cornerRadius: 16))
            .accessibilityIdentifier("invitationLink")
          if let error = app.error { ErrorNotice(message: error) }
          Button {
            app.error = nil
            app.openInvitation(link)
            if app.error == nil { dismiss() }
          } label: {
            Label("Preview challenge", systemImage: "arrow.right")
          }
          .buttonStyle(BattleButtonStyle()).disabled(link.isEmpty)
          .accessibilityIdentifier("previewInvitation")
        }.padding(24)
      }.background(theme.paper).scrollDismissesKeyboard(.interactively)
        .modifier(BattleNavigationStyle())
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
    }.presentationDetents([.large])
  }
}

struct InvitationView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  let token: String
  @State private var invitation: Invitation?
  @State private var busy = false
  @State private var error: String?
  @ScaledMetric(relativeTo: .largeTitle) private var titleSize = 36.0
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        BattleCubeIllustration()
          .frame(height: 150).accessibilityHidden(true)
        Text(
          invitation.map { "Play against \($0.hostName)" } ?? "A friend challenged you"
        )
        .font(.system(size: titleSize, weight: .heavy, design: theme.displayDesign)).tracking(-1.5)
        .accessibilityAddTraits(.isHeader)
        Text(
          "\(invitation?.rounds ?? 5) rounds. Play whenever you’re ready."
        )
        .foregroundStyle(theme.muted).lineSpacing(4)
        Label("1 vs. 1 · Counting Boxes", systemImage: "cube").font(.subheadline.weight(.semibold))
        if let error { ErrorNotice(message: error) }
        if let invitation {
          if invitation.expired && !invitation.claimed {
            ErrorNotice(message: "This challenge has expired. Ask your friend for a rematch.")
          } else {
            Button {
              Task { await claim() }
            } label: {
              Label(
                busy ? "Opening…" : invitation.claimed ? "Open challenge" : "Start Challenge",
                systemImage: "arrow.right")
            }.buttonStyle(BattleButtonStyle()).disabled(busy).accessibilityIdentifier(
              "acceptInvitation")
            Text(
              invitation.claimed
                ? "Only the two existing players can reopen this challenge."
                : "One code. One challenger. One good rivalry."
            )
            .font(.caption).foregroundStyle(theme.muted)
          }
        } else {
          Button("Load invitation") { Task { await load() } }.buttonStyle(BattleButtonStyle())
            .disabled(busy)
        }
      }.padding(24)
    }.background(theme.paper).navigationTitle("Challenge").navigationBarTitleDisplayMode(
      .inline
    )
    .task { await load() }
  }
  private func load() async {
    busy = true
    defer { busy = false }
    do {
      invitation = try await app.api.invitation(token: token)
      error = nil
    } catch { self.error = error.localizedDescription }
  }
  private func claim() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let match = try await app.api.claim(token: token)
      app.path = [.match(match.id)]
    } catch { self.error = error.localizedDescription }
  }
}
