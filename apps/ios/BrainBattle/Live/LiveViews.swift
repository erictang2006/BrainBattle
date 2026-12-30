import SwiftUI
import UIKit

struct LiveMenuView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @State private var format: String
  @State private var code = ""
  @State private var busy = false
  @State private var error: String?
  @FocusState private var codeFocused: Bool
  @Environment(\.dynamicTypeSize) private var typeSize
  var joinOnly = false
  var gameSelected = false
  @State private var showSwitch = false
  @State private var requestedCreate = false
  init(initialFormat: String = "counting-boxes", gameSelected: Bool = false, joinOnly: Bool = false) {
    _format = State(initialValue: initialFormat)
    self.gameSelected = gameSelected
    self.joinOnly = joinOnly
  }
  private var savedRoomKey: String {
    "liveRoom.\(app.configuration.apiURL.absoluteString).\(app.profile?.id ?? "")"
  }
  var body: some View {
    ScrollView {
      VStack(spacing: 24) {
        if !joinOnly {
          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
              Text("Start a room").font(theme.display())
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
              if typeSize < .xxLarge {
                BattleIllustration(motif: .faceOff).frame(width: 100, height: 84)
              }
            }
            Button("Create Room") {
              SoundEffects.shared.menu()
              codeFocused = false
              launch(create: true)
            }
            .buttonStyle(BattleButtonStyle()).disabled(busy)
            .accessibilityIdentifier("createLiveRoom")
          }
          .foregroundStyle(theme.onHero).padding(16)
          .battleCard(theme.hero, radius: theme.panelRadius)
        }
        VStack(alignment: .leading, spacing: 14) {
          Text(joinOnly ? "Enter your friend’s code" : "Join a room")
            .font(theme.display(.title2)).accessibilityAddTraits(.isHeader)
          TextField("Enter a room code", text: $code)
            .textInputAutocapitalization(.characters).autocorrectionDisabled()
            .keyboardType(.asciiCapable).submitLabel(.join).focused($codeFocused)
            .padding(16).background(theme.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(theme.border) }
            .accessibilityLabel("Six-character room code").accessibilityIdentifier("liveCode")
            .onSubmit { if LiveRoomCode.parse(code) != nil && !busy { launch(create: false) } }
          if !code.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && LiveRoomCode.parse(code) == nil {
            Text("Enter the six-character code from your friend’s room.").font(.caption).foregroundStyle(theme.muted)
              .accessibilityIdentifier("roomCodeHint")
          }
          PasteButton(payloadType: String.self) { values in
            if let value = values.first { code = value }
          }.tint(theme.purple).disabled(busy).accessibilityLabel("Paste room code").accessibilityIdentifier("pasteLiveCode")
          Button("Join Room") { SoundEffects.shared.menu(); launch(create: false) }
            .buttonStyle(BattleButtonStyle(secondary: LiveRoomCode.parse(code) == nil))
            .disabled(busy || LiveRoomCode.parse(code) == nil).accessibilityIdentifier(
              "joinLiveRoom")
        }
        if let room = app.resumableRoom {
          Button("Return to Room \(room.code)") { app.path.append(.liveRoom(room.code)) }
            .font(.subheadline.weight(.semibold)).frame(minHeight: 44)
        }
        if busy { ProgressView("Opening your room…") }
        if let error { ErrorNotice(message: error) }
      }.padding(24).frame(maxWidth: 560)
    }.frame(maxWidth: .infinity).background(theme.paper)
      .navigationTitle(joinOnly ? "Join with Code" : "Play with Friends").navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      .task { await app.refreshActiveRoom(); if joinOnly {codeFocused=true} }
      .confirmationDialog("Switch rooms?",isPresented:$showSwitch,titleVisibility:.visible) {
        Button(requestedCreate ? "Leave and Create Room" : "Leave and Join Room") { SoundEffects.shared.menu(); launch(create:requestedCreate,switchingConfirmed:true) }
        Button("Stay in Current Room",role:.cancel) {}
      } message: {
        Text("You’re in room \(app.resumableRoom?.code ?? ""). Switching leaves your current match.")
      }
  }
  private func launch(create: Bool, switchingConfirmed: Bool = false) {
    guard !busy else { return }
    codeFocused = false
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do {
        let api = APIClient(baseURL: app.configuration.apiURL)
        if let active = app.resumableRoom, create || LiveRoomCode.parse(code) != active.code {
          if !switchingConfirmed { requestedCreate=create;showSwitch=true;return }
          try await api.leaveRoom(active)
          app.resumableRoom=nil
          UserDefaults.standard.removeObject(forKey:savedRoomKey)
        }
        let state: LiveSnapshot
        if create {
          state = try await api.createLiveRoom(
            roundCount: format == "counting-boxes" ? 5 : 1, mode: "party",
            capacity: 8, format: format)
        } else {
          state = try await api.joinLiveRoom(code: code)
        }
        app.rememberRoom(state)
        app.path.append(.liveRoom(state.code))
      } catch { self.error = error.localizedDescription }
    }
  }
}

struct LiveRoomView: View {
  @Environment(\.battleTheme) private var theme
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  @State private var model: LiveRoomModel
  @AppStorage("boxes.inputMethod") private var inputMethod = "Quick Count"
  @State private var boxesBest: Int?
  @State private var connectionAttempt = 0
  @State private var showGamePicker = false
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var confirmContinue = false
  @State private var confirmLeave = false
  @State private var confirmBack = false
  @Environment(\.gameColors) private var gameColors
  private var paletteMatch: String? {
    guard let room = model.displayRoom, room.status != "lobby" else { return nil }
    return "\(room.id).\(room.matchNumber ?? 0)"
  }
  private var protectsNavigation: Bool { model.room?.status == "running" && model.retainedResult == nil }
  @State private var completedReveals: Set<Int> = []
  @State private var showFinalResults = false
  @State private var shownMemoryResultDeadline: Double = 0
  @State private var showGhostIntroduction = false
  @State private var introducedGhostMatch: Int?
  init(code: String, playerID: String, apiURL: URL, solo: Bool = false) {
    _model = State(initialValue: LiveRoomModel(code: code, playerID: playerID, apiURL: apiURL, solo: solo))
  }
  private var showingResults: Bool {
    guard let room = model.displayRoom else { return false }
    if room.mixed != nil { return room.status == "completed" }
    if room.isOddOneOut { return model.oddShowingResults }
    if room.isVisualMemory {
      return room.status == "completed" || (model.memoryPlayer?.phase == "finished" && room.memory?.shared != true)
    }
    if room.isNumberMemory {
      return room.status == "completed" || (model.numberPlayer?.phase == "finished"
        && room.ghostPoints(for: model.playerID) == nil && model.room?.numberMemory?.reveal == nil)
    }
    if room.isReactionTime {
      return room.status == "completed" || model.reactionPlayer?.phase == "finished"
    }
    return room.status == "completed" && (room.round?.reveal == nil || showFinalResults)
  }
  private var resultActionsVisible: Bool {
    model.displayRoom?.status == "completed" && showingResults
  }
  private var memoryResultReadyAt: Double {
    max(model.memoryPlayer?.feedbackUntil ?? 0, model.memoryFeedbackUntil ?? 0)
  }
  var body: some View {
    ScrollViewReader { scroll in
      roomDialogs
        .onChange(of: model.room?.mixed?.phase) { _, phase in
          if phase == "prepare" || phase == "intermission" {
            scroll.scrollTo("roomTop", anchor: .top)
          }
        }
        .onChange(of: model.room?.round?.results != nil) { _, hasResults in
          if hasResults { scroll.scrollTo("roomTop", anchor: .top) }
        }
        .onChange(of: model.room?.numberMemory?.reveal?.level) { _, level in
          if level != nil { scroll.scrollTo("roomTop", anchor: .top) }
        }
        .onChange(of: model.retainedResult != nil) { _, retaining in
          if !retaining {showFinalResults=false;completedReveals=[];scroll.scrollTo("roomTop",anchor:.top)}
        }
        .onChange(of: model.room?.matchNumber) { _, _ in
          if model.retainedResult != nil {showFinalResults=true;return}
          showFinalResults = false
          completedReveals = []
          scroll.scrollTo("roomTop", anchor: .top)
        }
        .onChange(of: model.room?.memory?.reveal?.nextAt) { _, value in
          if value != nil, model.room?.memory?.quickTransitions != true {
            scroll.scrollTo("roomTop", anchor: .top)
          }
        }
        .onChange(of: model.room?.round?.number) { _, _ in scroll.scrollTo("roomTop", anchor: .top)
        }
        .onChange(of: model.room?.status) { _, status in
          if status == "running" { scroll.scrollTo("roomTop", anchor: .top) }
        }
        .onChange(of: model.memoryPlayer?.turnID) { _, _ in
          scroll.scrollTo("roomTop", anchor: .top)
        }
        .onChange(of: model.room?.odd?.round) { _, _ in
          scroll.scrollTo("roomTop", anchor: .top)
        }
        .onChange(of: showingResults) { _, showing in
          if showing, model.displayRoom?.isVisualMemory != true { scroll.scrollTo("roomTop", anchor: .top) }
        }
        .task(id: model.ghostIntroductionMatch) {
          guard let match = model.ghostIntroductionMatch, match == model.room?.matchNumber,
            match != introducedGhostMatch else { return }
          introducedGhostMatch = match
          showGhostIntroduction = true
          try? await Task.sleep(for: .seconds(2))
          showGhostIntroduction = false
        }
        .task(id: "\(resultActionsVisible):\(memoryResultReadyAt)") {
          guard resultActionsVisible, let room = model.displayRoom, room.isVisualMemory else { return }
          let now = model.clock?.milliseconds() ?? room.serverNow
          let deadline = memoryResultReadyAt
          try? await Task.sleep(for: .milliseconds(max(0, deadline - now)))
          guard !Task.isCancelled else { return }
          shownMemoryResultDeadline = deadline
          scroll.scrollTo("roomTop", anchor: .top)
        }
    }
  }

  private var roomTitle: String {
    switch model.displayRoom?.status {
    case "lobby": return "Your Room"
    case "completed": return "Match Results"
    default:
      return BattleGame(rawValue: model.room?.activeFormat ?? "counting-boxes")?.title
        ?? "Counting Boxes"
    }
  }

  private var roomNavigation: some View {
    viewport
      .environment(\.gameColors, GameColors.resolved(match: paletteMatch, fallback: gameColors))
      .onChange(of: paletteMatch, initial: true) { _, match in
        if let match { GameColors.keep(match: match, colors: gameColors) }
      }
      .navigationTitle(roomTitle)
      .navigationBarTitleDisplayMode(.inline)
      .navigationBarBackButtonHidden(protectsNavigation)
      .background(LiveBackGestureGuard(isPlaying: protectsNavigation).frame(width: 0, height: 0))
      .toolbar { roomToolbar }
  }

  @ToolbarContentBuilder private var roomToolbar: some ToolbarContent {
    if protectsNavigation {
      ToolbarItem(placement: .topBarLeading) {
        Button { confirmBack = true } label: {
          Label("Back", systemImage: "chevron.left")
        }.accessibilityIdentifier("activeMatchBack")
      }
    }
    if model.displayRoom?.status == "lobby", model.accessIssue == nil {
      ToolbarItem(placement: .topBarTrailing) {
        Button("Leave", role: .destructive) { confirmLeave = true }
          .disabled(model.busy)
          .accessibilityLabel("Leave Room")
          .accessibilityIdentifier("leaveLiveRoom")
      }
    }
  }

  private var connectedRoom: some View {
    roomNavigation
      .task(id: "\(scenePhase)-\(connectionAttempt)") {
        if scenePhase == .active { await model.run() } else { model.stop() }
      }
      .task(id: "\(model.room?.survival?.reviewUntil ?? 0):\(completedReveals.contains(model.room?.round?.number ?? 0))") {
        guard let room = model.room, room.status == "completed",
          room.isUnified || (room.mode == "solo" && (room.experienceVersion ?? 0) >= 4),
          let review = room.survival?.reviewUntil else { return }
        if room.survival?.manualProgression == true && !completedReveals.contains(room.round?.number ?? 0) {return}
        let remaining = max(0, review - (model.clock?.milliseconds() ?? room.serverNow))
        try? await Task.sleep(for: .milliseconds(remaining))
        guard !Task.isCancelled else { return }
        showFinalResults = true
      }
      .sheet(isPresented:$showGamePicker) {
        NavigationStack {
          ScrollView {
            VStack(spacing: 12) {
              GameSelectionGrid(
                games: BattleGame.allCases.filter { $0.available(in: model.room?.experienceVersion) },
                selected: BattleGame(rawValue: model.room?.format ?? "counting-boxes"),
                identifierPrefix: "roomGame"
              ) { game in
                Task {
                  let action = model.room?.status == "completed" ? "rematch" : "select-game"
                  if await model.command(action: action, format: game.rawValue) { showGamePicker = false }
                }
              }.disabled(model.busy || !model.connected || !canChooseRoomGame)
              if let error = model.error { ErrorNotice(message: error) }
            }
            .padding(theme.pageInset).frame(maxWidth: theme.contentWidth)
          }.background(theme.paper).navigationTitle("Choose a Game").navigationBarTitleDisplayMode(.inline)
            .modifier(BattleNavigationStyle())
            .toolbar { ToolbarItem(placement:.cancellationAction) {Button("Cancel"){showGamePicker=false}} }
        }.presentationDetents([.large])
      }
      .onChange(of:model.room?.revision) { _,_ in
        if let room=model.room,room.mode != "solo" {app.rememberRoom(room)}
        if !canChooseRoomGame {showGamePicker=false}
      }
      .onChange(of: model.removedRoomCode) { _, code in
        if let code { app.handleRoomRemoval(code) }
      }
      .onDisappear { model.stop() }
      .onChange(of: protectsNavigation) { _, isPlaying in
        if !isPlaying { confirmBack = false; confirmLeave = false }
      }
  }

  private var roomDialogs: some View {
    connectedRoom
      .confirmationDialog("Return to Home?", isPresented: $confirmBack, titleVisibility: .visible) {
        Button("Keep Playing", role: .cancel) {}
        Button("Return Home") {
          if let room = model.room, room.mode != "solo" { app.rememberRoom(room) }
          app.selectedTab = .home
          app.path = []
        }
      } message: {
        Text(model.room?.mode == "solo"
          ? "You can resume from Home. Any active timers will keep running."
          : "Your game will continue while you’re away.")
      }
      .confirmationDialog(
        protectsNavigation ? (model.room?.mode == "solo" ? "End this Solo game?" : "Leave this match?") : "Leave this room?",
        isPresented: $confirmLeave, titleVisibility: .visible
      ) {
        Button(protectsNavigation && model.room?.mode == "solo" ? "End Solo Game" : "Leave Room", role: .destructive) {
          guard !model.busy else { return }
          Task {
            if await model.leave() { returnHome() }
          }
        }
        Button(protectsNavigation ? "Keep Playing" : "Cancel", role: .cancel) {}
      } message: {
        Text(protectsNavigation ? (model.room?.mode == "solo"
          ? "Ending the game closes this attempt." : "Leaving will end your participation in this match.")
          : model.room?.status == "completed" ? "Your completed scores stay saved." : "You’ll leave the room.")
      }
      .confirmationDialog(
        "Continue without offline players?", isPresented: $confirmContinue,
        titleVisibility: .visible
      ) {
        Button("Continue Match", role: .destructive) {
          Task { _ = await model.command(action: "continue") }
        }
      } message: {
        Text("Players who are still offline will forfeit. Their earlier scores stay saved.")
      }
  }

  private var viewport: some View {
    ScrollView {
      roomContent
    }.frame(maxWidth: .infinity).background(theme.paper)
      .safeAreaInset(edge: .top, spacing: 0) { roomHeader }
      .safeAreaInset(edge: .bottom, spacing: 0) { roomFooter }
  }

  @ViewBuilder private var roomHeader: some View {
    if let room = model.room, room.status == "running" {
      VStack(alignment: .leading, spacing: 6) {
        if let mixed = room.mixed {
          Text("Game \(mixed.index) of \(mixed.total) · Mixed Battle").font(.caption.bold())
          ProgressView(value: Double(mixed.games.count), total: Double(mixed.total)).tint(
            theme.purple)
        } else if let round = room.round {
          HStack {
            Text(
              room.survival != nil
                ? "Level \(round.number)" : "Round \(round.number) of \(room.roundCount)"
            ).font(.caption.bold())
            if let points = room.ghostPoints(for: model.playerID) {
              Spacer(minLength: 8)
              GhostBadge(points: points)
            }
          }
          if room.survival == nil {
            ProgressView(
              value: Double(round.results == nil ? round.number - 1 : round.number),
              total: Double(room.roundCount)
            ).tint(theme.purple)
          }
        }
      }.padding(.horizontal, 22).padding(.vertical, 8).background(theme.paper)
    }
    if let room = model.room, room.isVisualMemory, room.status == "running",
      let p = model.memoryPlayer, let clock = model.clock
    {
      VisualMemoryStatusHeader(player: p, clock: clock, endsAt: room.memory?.endsAt,
        ghostPoints: room.ghostPoints(for: model.playerID))
    }
  }

  @ViewBuilder private var roomFooter: some View {
    if resultActionsVisible, let room = model.displayRoom {
      if !room.isVisualMemory || shownMemoryResultDeadline >= memoryResultReadyAt
        || (model.clock?.milliseconds() ?? room.serverNow) >= memoryResultReadyAt
      {
        resultActions(room)
      }
    } else if let room = model.displayRoom, room.status == "lobby" {
      lobbyActions(room)
    } else if let room = model.room, let round = room.round, round.results == nil,
      canAnswerBoxes(room),
      let clock = model.clock
    {
      // Submission only arrives with a new snapshot, so skip the 0.1s timer entirely
      // once this player is locked in; the timer rendered nothing in that state.
      if !round.submitted.contains(model.playerID) {
        TimelineView(.periodic(from: .now, by: 0.1)) { _ in
          if round.phase(at: clock.milliseconds()) == "answer" {
            VStack(spacing: 10) {
              Picker("Answer method", selection: $inputMethod) {
                Text("Quick Count").tag("Quick Count")
                Text("Type Answer").tag("Type Answer")
              }.pickerStyle(.segmented).accessibilityIdentifier("liveInputMethod")
              Button(model.answerAwaitingConfirmation ? "Saving answer…" : "Done") {
                Task { _ = await model.command(action: "submit") }
              }
              .buttonStyle(BattleButtonStyle()).disabled(
                !model.connected || model.busy || model.answerAwaitingConfirmation
              )
              .accessibilityIdentifier("liveSubmit")
            }.padding(.horizontal,22).padding(.vertical,10).background(theme.paper)
          }
        }.fixedSize(horizontal: false, vertical: true)
      }
    } else if let room = model.room, room.status == "running", let gate = room.progressionGate {
      progressionReadiness(room, gate: gate)
        .padding(.horizontal, 22).padding(.vertical, 12).background(theme.paper)
    } else if let room=model.room,room.status != "completed",room.survival?.manualProgression == true,
      let round=room.round,round.results != nil,completedReveals.contains(round.number) {
      countingReadiness(room).padding(.horizontal,22).padding(.vertical,12).background(theme.paper)
    }
  }

  private var roomContent: some View {
    VStack(alignment: .leading, spacing: 20) {
      if !model.connected, model.room != nil, model.accessIssue == nil {
        Label("Reconnecting… Your progress is saved.", systemImage: "wifi.exclamationmark")
          .font(.footnote).foregroundStyle(theme.muted)
      }
      if let room = model.displayRoom {
        if showGhostIntroduction, room.status == "running", room.matchNumber == model.ghostIntroductionMatch,
          room.ghostPoints(for: model.playerID) != nil {
          GhostIntroduction()
        }
        if room.status == "lobby" {
          lobby(room)
        } else if room.mixed != nil, room.status == "completed" {
          results(room)
        } else if let mixed = room.mixed, mixed.phase != "playing" {
          mixedTransition(room, mixed: mixed)
        } else if room.mixed != nil && mixedPlayerFinished {
          VStack(spacing: 14) {
            Image(systemName: "checkmark.circle.fill").font(.largeTitle).foregroundStyle(
              theme.purple)
            Text("You’re done!").font(.title2.bold())
            Text("Your friends are finishing. The next game starts together.").font(
              .subheadline
            ).foregroundStyle(theme.muted)
            if let end = room.memory?.endsAt ?? room.numberMemory?.endsAt
              ?? room.reaction?.endsAt, let clock = model.clock
            {
              TimelineView(.periodic(from: .now, by: 1)) { _ in
                Text(
                  "Up to \(max(0, Int(ceil((end - clock.milliseconds()) / 1000))))s remaining"
                )
                .font(.caption).monospacedDigit().foregroundStyle(theme.muted)
              }
            }
            participants(room)
          }
        } else if room.isObjectMemory, let objects = room.objectMemory {
          ObjectMemoryRoomContent(model: model, room: room, game: objects, active: scenePhase == .active)
        } else if room.isQuickMath, let quickMath = room.quickMath {
          QuickMathRoomContent(model: model, room: room, game: quickMath, active: scenePhase == .active)
        } else if room.isOddOneOut, room.odd != nil {
          OddOneOutRoomContent(model: model, room: room, active: scenePhase == .active)
        } else if room.isReactionTime, room.reaction != nil {
          ReactionTimeRoomContent(model: model, room: room, active: scenePhase == .active)
        } else if room.isNumberMemory, room.numberMemory != nil {
          NumberMemoryRoomContent(model: model, room: room, active: scenePhase == .active,
            safetyAction: { AnyView(safetyAction($0, room: room)) })
        } else if room.isVisualMemory, room.memory != nil {
          VisualMemoryRoomContent(model: model, room: room, active: scenePhase == .active)
        } else if let round = room.round {
          if room.status == "completed", round.reveal == nil || showFinalResults {
            results(room)
          } else if round.results != nil {
            countingRoundResult(room, round: round)
          } else {
            game(room, round: round)
          }
        } else {
          Text("This room has closed.").font(.title2)
        }
        if room.canContinueWithoutOffline == true {
          Button("Continue without offline players") { confirmContinue = true }
            .buttonStyle(BattleButtonStyle(secondary: true)).disabled(
              !model.connected || model.busy
            )
            .accessibilityIdentifier("liveContinueWithoutOffline")
        }
        if room.mixed == nil && room.mode != "solo" && room.status == "running"
          && room.activeFormat == "counting-boxes" && room.round?.results == nil
        {
          participants(room)
        } else if room.mode != "solo", room.status == "running" || room.status == "completed",
          !room.isNumberMemory || room.status == "completed" || room.numberMemory?.reveal != nil {
          roomSafety(room)
        }
      } else {
        if model.error == nil {
          ProgressView("Restoring your room…").frame(maxWidth: .infinity, minHeight: 200)
        }
      }
      if let issue = model.accessIssue {
        Button("Back to Home") {
          if [403, 404, 409, 410].contains(issue.status) && issue.code != "guest_restricted" {
            app.forgetLastOpenRoom(code: model.code)
          }
          if UserDefaults.standard.string(forKey: app.savedFriendsRoomKey) == model.code {
            UserDefaults.standard.removeObject(forKey: app.savedFriendsRoomKey)
            app.resumableRoom = nil
          }
          if issue.code != nil { app.showSessionError(issue) }
          app.selectedTab = .home
          app.path = []
        }.buttonStyle(BattleButtonStyle(secondary: true))
      }
      if let error = model.error {
        ErrorNotice(message: error)
        if !model.connected && model.accessIssue == nil {
          Button("Retry Connection") { connectionAttempt += 1 }
            .buttonStyle(BattleButtonStyle()).accessibilityIdentifier("liveRetryConnection")
        } else if model.answerAwaitingConfirmation {
          Button("Retry Saving Answer") { Task { _ = await model.command(action: "submit") } }
            .buttonStyle(BattleButtonStyle()).disabled(model.busy)
        }
      }
      if !resultActionsVisible, model.accessIssue == nil {
        if model.room == nil || model.room?.status == "closed" {
          Button("Back to Home") {
            if model.room?.status == "closed" { returnHome() }
            else {
              app.selectedTab = .home
              app.path = []
            }
          }.buttonStyle(BattleButtonStyle(secondary: true))
            .accessibilityIdentifier("exitRoomRecovery")
        } else if model.displayRoom?.status != "lobby" {
          Button(model.room?.mode == "solo" ? "End Solo Game" : "Leave Room") {
            confirmLeave = true
          }
          .buttonStyle(BattleButtonStyle(secondary: true)).disabled(model.busy)
          .accessibilityIdentifier("leaveLiveRoom")
        }
      }
    }.padding(22).frame(maxWidth: 560).id("roomTop")
  }

  private var mixedPlayerFinished: Bool {
    (model.memoryPlayer?.phase == "finished" && model.room?.memory?.reveal == nil && model.room?.memory?.shared != true) || (model.numberPlayer?.phase == "finished" && model.room?.numberMemory?.reveal == nil)
      || model.reactionPlayer?.phase == "finished"
  }
  private func mixedTransition(_ room: LiveSnapshot, mixed: MixedBattle) -> some View {
    VStack(spacing: 20) {
      let game = BattleGame(rawValue: mixed.game) ?? .mixed
      GameArtwork(game: game, size: 88)
      Text(mixed.phase == "intermission" ? "Game \(mixed.index) complete" : game.title)
        .font(.system(.title, design: .rounded, weight: .bold))
      Text(mixed.phase == "intermission" ? "Leaderboard updated" : game.hint)
        .foregroundStyle(theme.muted)
      if let end = mixed.nextAt, let clock = model.clock {
        TimelineView(.periodic(from: .now, by: 0.2)) { _ in
          Text(
            "\(mixed.phase == "intermission" ? "Next game" : "Starting") in \(max(0, Int(ceil((end - clock.milliseconds()) / 1000))))"
          )
          .font(.headline).monospacedDigit().accessibilityIdentifier("mixedCountdown")
        }
      }
      if mixed.phase == "intermission", let reveal = room.round?.reveal {
        CubeAnswerRevealView(
          reveal: AnswerReveal(
            puzzle: reveal.puzzle, correctAnswer: reveal.correctAnswer,
            submittedAnswer: room.round?.results?.first { $0.playerId == model.playerID }?
              .submittedAnswer),
          animationDurationLimit: (room.experienceVersion ?? 0) >= 4 ? 3.5 : 2
        ) {}
      }
      standings(room)
    }.padding(22).background(
      theme.surface, in: RoundedRectangle(cornerRadius: 24))
  }
  /// Seconds the answer reveal may animate. Kept out of the view builder with explicit
  /// types so the type checker does not have to solve the whole expression inline.
  private func revealAnimationLimit(_ room: LiveSnapshot, now: Double) -> Double {
    guard let revealMs: Double = room.survival?.revealDurationMs else {
      let nextAt: Double = room.nextAt ?? (now + 3100)
      let untilNext: Double = (nextAt - now) / 1000 - 0.1
      return min(3, max(0, untilNext))
    }
    let reveal: Double = revealMs / 1000
    let fullLength: Bool =
      room.survival?.manualProgression == true || room.progressionMode == "automatic"
    if fullLength { return reveal }
    let reviewUntil: Double = room.survival?.reviewUntil ?? now
    let lead: Double = room.mode == "solo" ? 2000 : 5000
    let untilReviewEnds: Double = (reviewUntil - now - lead) / 1000
    return min(reveal, max(0, untilReviewEnds))
  }
  @ViewBuilder private func countingRoundResult(_ room: LiveSnapshot, round: LiveRound) -> some View {
    VStack(alignment: .leading, spacing: 16) {
      let mine = round.results?.first { $0.playerId == model.playerID }
      Text(room.survival == nil ? "Round \(round.number) complete"
        : mine?.correct == true ? "Level \(round.number) complete"
        : "Level \(round.number) results")
        .font(.title2.weight(.semibold))
      if let reveal = round.reveal {
        let revealNow = model.clock?.milliseconds() ?? room.serverNow
        CubeAnswerRevealView(
          reveal: AnswerReveal(
            puzzle: reveal.puzzle, correctAnswer: reveal.correctAnswer,
            submittedAnswer: round.results?.first { $0.playerId == model.playerID }?
              .submittedAnswer),
          animationDurationLimit: revealAnimationLimit(room, now: revealNow),
          allowsSkipping: room.survival?.manualProgression != true
        ) { completedReveals.insert(round.number) }
        .id(round.number)
      }
      if round.reveal == nil || completedReveals.contains(round.number) {
        if room.survival == nil, let mine {
          Text("+\(mine.score) points").font(.subheadline)
        }
        ForEach(room.mode == "solo" ? [] : (round.results ?? []).filter { $0.playerId != model.playerID }) { result in
          HStack {
            PlayerAvatar(name: room.players.first { $0.id == result.playerId }?.name ?? "Player",
              avatarId: room.players.first { $0.id == result.playerId }?.avatarId, size: 32)
            VStack(alignment: .leading, spacing: 3) {
              Text(room.players.first { $0.id == result.playerId }?.name ?? "Player").font(.headline)
              if let progress = room.survival?.players.first(where: { $0.playerId == result.playerId }) {
                Text("\(progress.completedLevel) levels completed").font(.caption).foregroundStyle(theme.muted)
              }
            }
            Spacer()
            if room.ghostPoints(for: result.playerId) != nil {
              Text("\(result.submittedAnswer.map(String.init) ?? "—") · \(result.correct ? "Correct" : "Incorrect")")
                .font(.subheadline.bold())
            } else {
              Text(
                room.survival != nil
                  ? "\(result.submittedAnswer.map(String.init) ?? "—") · \(result.forfeited ? "Forfeited" : result.correct ? "Advances" : "Eliminated")"
                  : "\(result.score)"
              ).bold()
            }
            if room.mode == "party" && room.survival == nil {
              Text("+\(result.points ?? 0) pts").font(.caption.bold())
            }
            if round.winners?.contains(result.playerId) == true {
              Image(systemName: room.survival != nil ? "checkmark.circle.fill" : "crown.fill")
            }
          }
        }
        if room.status != "completed" {
          if room.survival?.manualProgression != true, let nextAt=room.nextAt,let clock=model.clock {
            SharedReviewCountdown(nextAt:nextAt,clock:clock)
          }
        } else {
          TimelineView(.periodic(from: .now, by: 0.2)) { _ in
            Button("View results") { showFinalResults = true }
              .buttonStyle(BattleButtonStyle())
              .disabled((model.clock?.milliseconds() ?? room.serverNow) < (room.survival?.reviewUntil ?? 0))
              .accessibilityIdentifier("liveViewResults")
          }
        }
      }
    }
    if room.survival == nil { standings(room) }
    if room.hasGhosts { participants(room) }
  }

  private func progressionReadiness(_ room: LiveSnapshot, gate: LiveProgressionGate) -> some View {
    let next = room.isOddOneOut ? "round" : room.isReactionTime ? "attempt" : "level"
    let eligible = room.players.filter { gate.eligible.contains($0.id) }
    let ready = gate.ready.contains(model.playerID)
    // Solo has no one to wait for, so it gets a plain advance button like countingReadiness.
    // One typed value keeps the Button below cheap for the type checker.
    let advanceTitle: LocalizedStringKey
    if ready { advanceTitle = "Ready ✓" }
    else if room.mode == "solo" { advanceTitle = room.isOddOneOut ? "Next Round" : room.isReactionTime ? "Next Attempt" : "Next Level" }
    else { advanceTitle = room.isOddOneOut ? "Ready for Next Round" : room.isReactionTime ? "Ready for Next Attempt" : "Ready for Next Level" }
    return VStack(alignment: .leading, spacing: 8) {
      if let end = gate.countdownAt, let clock = model.clock {
        SharedReviewCountdown(nextAt: end, clock: clock, destination: "Next " + next)
      } else {
        if room.mode != "solo" {
          Text("\(gate.ready.count) of \(eligible.count) ready").font(.headline)
            .accessibilityIdentifier("progressionReadyCount")
          TimelineView(.periodic(from: .now, by: 1)) { _ in
            let now = model.clock?.milliseconds() ?? room.serverNow
            let gameEnd = room.memory?.endsAt ?? room.numberMemory?.endsAt ?? room.reaction?.endsAt ?? .infinity
            let seconds = max(0, Int(ceil((min(gate.deadline, gameEnd) - now) / 1000)))
            Text(gameEnd <= gate.deadline
              ? "Match time ends in \(seconds)s."
              : "Countdown starts in \(seconds)s if anyone is still waiting.")
              .font(.caption).foregroundStyle(theme.muted).monospacedDigit()
          }
          ScrollView(.horizontal) {
            HStack(spacing: 10) {
              ForEach(eligible) { player in
                let isReady = gate.ready.contains(player.id)
                Label(player.name, systemImage: isReady ? "checkmark.circle.fill" : "circle")
                  .font(.caption).accessibilityLabel(player.name + (isReady ? ", ready" : player.connected ? ", waiting" : ", offline"))
              }
            }
          }.scrollIndicators(.hidden)
        }
        if gate.eligible.contains(model.playerID) {
          Button(advanceTitle) {
            Task { _ = await model.command(action: "progression-ready", turn: gate.turn) }
          }.buttonStyle(BattleButtonStyle())
            .disabled(ready || model.busy || !model.connected)
            .accessibilityIdentifier("progressionReady")
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func countingReadiness(_ room: LiveSnapshot) -> some View {
    let survivors = room.survival?.players.filter{!$0.eliminated && !$0.left} ?? []
    let ready = room.survival?.ready ?? []
    let mine = survivors.contains{$0.playerId == model.playerID}
    return TimelineView(.periodic(from:.now,by:0.2)) { _ in
      let now=model.clock?.milliseconds() ?? room.serverNow
      VStack(alignment:.leading,spacing:12) {
        if let next=room.nextAt,let clock=model.clock {
          SharedReviewCountdown(nextAt:next,clock:clock,destination:"Next level")
        } else {
          if room.mode != "solo" {
            Text("\(survivors.filter{ready.contains($0.playerId)}.count) of \(survivors.count) players ready")
              .font(.headline).accessibilityIdentifier("countingReadyCount")
            ScrollView(.horizontal) {
              HStack(spacing: 10) {
                ForEach(room.players.filter { player in survivors.contains { $0.playerId == player.id } }) { player in
                  let isReady = ready.contains(player.id)
                  Label(player.name, systemImage: isReady ? "checkmark.circle.fill" : "circle")
                    .font(.caption).accessibilityLabel(player.name + (isReady ? ", ready" : player.connected ? ", waiting" : ", offline"))
                }
              }
            }.scrollIndicators(.hidden)
            if mine, let deadline=room.survival?.readyDeadline {
              Text("Ready within \(max(0,Int(ceil((deadline-now)/1000))))s to stay in the match.")
                .font(.caption).foregroundStyle(theme.muted)
            }
          }
          if mine {
            Button(ready.contains(model.playerID) ? "Ready ✓" : room.mode == "solo" ? "Next Level" : "Ready for Next Level") {
              Task {_ = await model.command(action:"next-ready",level:room.round?.number)}
            }.buttonStyle(BattleButtonStyle())
              .disabled(!model.connected || model.busy || ready.contains(model.playerID) || now < (room.survival?.reviewUntil ?? 0))
              .accessibilityIdentifier("liveNextReady")
          } else {
            Text(room.ghostPoints(for: model.playerID) == nil
              ? "Watching the survivors ready up." : "Your next puzzle starts when the survivors are ready.")
              .font(.subheadline).foregroundStyle(theme.muted)
          }
        }
      }
    }
  }
  private func lobby(_ room: LiveSnapshot) -> some View {
    let game = BattleGame(rawValue: room.format ?? "counting-boxes") ?? .boxes
    return VStack(alignment: .leading, spacing: 16) {
      Text("Invite Friends").font(theme.display())
        .foregroundStyle(theme.isGameNight ? theme.purple : theme.ink)
        .tracking(-0.8).accessibilityAddTraits(.isHeader)
      RoomCodeCard(code: room.code)
      if room.isUnified && room.hostId == model.playerID {
        GameSelectionRow(game: game, detail: "Change game", identifier: "chooseRoomGame") {
          showGamePicker = true
        }.disabled(model.busy || !model.connected)
      } else {
        HStack(spacing: 12) {
          GameArtwork(game: game, size: 52)
          VStack(alignment: .leading, spacing: 3) {
            Text("Selected game").font(.subheadline).foregroundStyle(theme.muted)
            Text(game.title).font(theme.display(.headline))
          }
          Spacer(minLength: 0)
        }
        .padding(10)
        .battleCard(theme.surface, radius: theme.controlRadius)
      }
      if game == .odd || room.progressionMode != nil {
        VStack(alignment: .leading, spacing: 10) {
          Text("Game Settings").font(theme.display(.headline)).accessibilityAddTraits(.isHeader)
          if game == .odd {
            if (room.experienceVersion ?? 0) >= LiveExperience.polish && room.hostId == model.playerID {
              OddRoundPicker(rounds: Binding(get: { room.roundCount }, set: { count in
                Task { _ = await model.command(action: "odd-round-count", roundCount: count) }
              })).disabled(model.busy || !model.connected)
            } else {
              Text("\(room.roundCount) rounds").font(.subheadline).foregroundStyle(theme.muted)
                .accessibilityIdentifier("oddLobbyRounds")
            }
          }
          if let mode = room.progressionMode {
            Text("Progression").font(.subheadline.weight(.semibold))
            if room.hostId == model.playerID {
              Picker("Progression", selection: Binding(get: { mode }, set: { newMode in
                Task { _ = await model.command(action: "set-progression", mode: newMode) }
              })) {
                Text("Automatic").tag("automatic")
                Text("Everyone Ready").tag("ready")
              }.pickerStyle(.segmented).disabled(model.busy || !model.connected)
                .accessibilityIdentifier("lobbyProgression")
            } else {
              Text(mode == "ready" ? "Everyone Ready" : "Automatic")
                .font(.subheadline).foregroundStyle(theme.muted)
            }
          }
        }.padding(12).battleCard(theme.surface, radius: theme.controlRadius)
      }
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text("Players").font(theme.display(.title2)).accessibilityAddTraits(.isHeader)
          Spacer()
          Text("\(room.players.count)/\(room.capacity)")
            .font(.system(.subheadline, design: .monospaced, weight: .bold))
            .accessibilityLabel("\(room.players.count) of \(room.capacity) players")
        }
        ForEach(room.players) { player in
          lobbyPlayer(player, room: room)
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func lobbyPlayer(_ player: LivePlayer, room: LiveSnapshot) -> some View {
    let ready = player.ready && player.connected && !player.forfeited && player.departed != true
    let status = player.departed == true ? "Left room" : playerStatus(player, room: room)
    return HStack(spacing: 10) {
      PlayerAvatar(name: player.name, avatarId: player.avatarId, size: 46)
        .overlay {
          if theme.isGameNight {
            Circle().strokeBorder(theme.border, lineWidth: 2).allowsHitTesting(false)
          }
        }
      VStack(alignment: .leading, spacing: 4) {
        Text(player.name + (player.id == model.playerID ? " · You" : ""))
          .font(theme.label(.headline)).fixedSize(horizontal: false, vertical: true)
        if player.id == room.hostId {
          Text("Host").font(.subheadline.weight(.semibold))
        }
        if ready {
          Label(status, systemImage: "checkmark").font(.footnote.weight(.bold))
            .padding(.horizontal, 8).padding(.vertical, 4)
            .foregroundStyle(theme.printInk).background(theme.accent, in: Capsule())
        } else {
          Text(status).font(.footnote).foregroundStyle(theme.muted)
        }
      }
      Spacer(minLength: 0)
      safetyAction(player, room: room)
    }
    .padding(.horizontal, 10).padding(.vertical, 7)
    .frame(maxWidth: .infinity, alignment: .leading)
    .battleCard(theme.surface, radius: theme.controlRadius)
  }

  private func lobbyActions(_ room: LiveSnapshot) -> some View {
    let ready = room.players.first { $0.id == model.playerID }?.ready ?? false
    let hostCanSeeStart = room.hostId == model.playerID && ready
    let layout = typeSize >= .xxLarge ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: 8))
    return VStack(spacing: 8) {
      Text(room.startHint)
        .font(.footnote).foregroundStyle(theme.muted).multilineTextAlignment(.center)
        .accessibilityIdentifier("liveStartHint")
      layout {
        Button(ready ? "Undo Ready" : "Ready") {
          if !ready { SoundEffects.shared.menu() }
          Task { _ = await model.command(action: "ready", ready: !ready) }
        }
        .buttonStyle(BattleButtonStyle(secondary: ready))
        .disabled(!model.connected || model.busy)
        .accessibilityIdentifier("liveReady")
        if hostCanSeeStart {
          Button("Start Game") { SoundEffects.shared.menu(); Task { _ = await model.command(action: "start") } }
            .buttonStyle(BattleButtonStyle())
            .disabled(!model.connected || model.busy || !room.canStart)
            .accessibilityIdentifier("liveStart")
        }
      }
    }
    .padding(.horizontal, theme.pageInset).padding(.vertical, 10)
    .frame(maxWidth: theme.contentWidth)
    .frame(maxWidth: .infinity).background(theme.paper)
    .overlay(alignment: .top) { Rectangle().fill(theme.border).frame(height: 1) }
  }
  @ViewBuilder private func game(_ room: LiveSnapshot, round: LiveRound) -> some View {
    if let clock = model.clock {
      LiveGameView(
        progressive: room.survival != nil,
        spectating: !canAnswerBoxes(room), round: round, clock: clock, playerID: model.playerID,
        count: $model.count,
        active: scenePhase == .active,
        enabled: model.connected && !model.busy && !model.answerAwaitingConfirmation
          && canAnswerBoxes(room)
      ) { Task { _ = await model.command(action: "submit") } }
    } else {
      ProgressView("Synchronizing clocks…")
    }
  }
  private func canAnswerBoxes(_ room: LiveSnapshot) -> Bool {
    if let player = room.players.first(where: { $0.id == model.playerID }), player.forfeited { return false }
    return room.survival?.players.first(where: { $0.playerId == model.playerID })?.eliminated != true
      || room.ghostPoints(for: model.playerID) != nil
  }
  private func results(_ room: LiveSnapshot) -> some View {
    let winners = room.standings.filter { standing in
      standing.rank == 1 && room.players.first(where:{$0.id == standing.playerId})?.forfeited != true
    }.map(\.playerId)
    let winningName = room.players.first { winners.contains($0.id) }?.name ?? "Your Friend"
    return VStack(alignment: .leading, spacing: 18) {
      ResultHero(
        title: room.mode == "solo"
          ? "Run complete"
          : winners.isEmpty
            ? "Match Complete"
            : winners.count > 1
              ? (winners.contains(model.playerID) ? "It’s a Draw!" : "\(winners.count) players tied for first")
              : winners.contains(model.playerID) ? "You Won!" : "\(winningName) Won!"
      )
      Text(
        room.survival != nil
          ? "Counting Boxes · Survival"
          : room.mixed != nil
            ? "Mixed Battle · \(room.mixed?.total ?? 5) games" : "Counting Boxes · \(room.roundCount) rounds"
      ).font(.subheadline).foregroundStyle(theme.muted)
      if room.isHeadToHead && !room.hasGhosts {
        LiveResultComparison(room: room, playerID: model.playerID)
      } else if room.mode != "solo" {
        FinalRankings(room: room) { standing, player in
          HStack(spacing: 4) {
            RankedResultRow(
              standing: standing,
              player: player,
              score: room.survival != nil ? "\(standing.totalScore) levels" : "\(standing.totalScore.formatted()) pts"
            )
            if let player { safetyAction(player, room: room) }
          }
        }
      }
      if room.survival != nil {
        Text(
          "Highest completed level · \(room.standings.first{$0.playerId == model.playerID}?.totalScore ?? 0)"
        ).font(.headline)
        if let boxesBest { Text("Solo & Friends best · Level \(boxesBest)").font(.subheadline) }
      }
      if room.survival != nil,let reveal=room.round?.reveal {
        DisclosureGroup("Review the count") {
          CubeAnswerRevealView(reveal:AnswerReveal(puzzle:reveal.puzzle,correctAnswer:reveal.correctAnswer,submittedAnswer:room.round?.results?.first{$0.playerId == model.playerID}?.submittedAnswer),animationDurationLimit:0)
        }.font(.subheadline)
      }
      if let mixed = room.mixed {
        DisclosureGroup("Your games") {
          ForEach(Array(mixed.games.enumerated()), id: \.offset) { _, game in
            HStack {
              Text(BattleGame(rawValue: game.game)?.title ?? game.game)
              Spacer()
              Text("\(game.results.first { $0.playerId == model.playerID }?.points ?? 0) pts")
                .bold()
            }.padding(.vertical, 6)
          }
        }.font(.subheadline).padding(18).background(
          theme.surface, in: RoundedRectangle(cornerRadius: 18))
      }
      if room.mixed != nil, let objects = room.objectMemory {
        DisclosureGroup("Object Memory scores") {
          ObjectMemoryRankings(room: room, game: objects)
        }.font(.subheadline)
      }
      if room.mixed != nil, let quickMath = room.quickMath {
        DisclosureGroup("Quick Math scores") {
          ForEach(quickMath.players.sorted { $0.rank < $1.rank }, id: \.playerId) { score in
            let player = room.players.first { $0.id == score.playerId }
            RankedResultRow(
              standing: LiveStanding(playerId: score.playerId, points: 0, roundWins: 0,
                totalScore: score.correct, rank: score.rank),
              player: player, score: "\(score.correct) correct", detail: "\(score.accuracy) accuracy"
            )
          }
        }.font(.subheadline)
      }
      ShareLink(
        item: "Brain Battle · \(room.mixed != nil ? "Mixed Battle" : "Counting Boxes")\n"
          + room.standings.map { standing in
            "\(room.players.first { $0.id == standing.playerId }?.name ?? "Player"): \(standing.totalScore) \(room.survival != nil ? "levels completed" : "total points")"
          }.joined(separator: "\n")
      ) { Label("Share Results", systemImage: "square.and.arrow.up") }.buttonStyle(
        BattleButtonStyle(secondary: true))
    }.frame(maxWidth: .infinity).task {
      if room.survival != nil { boxesBest = try? await model.api.boxesHistory().bestLevel }
    }
  }
  private var canChooseRoomGame: Bool {
    guard let room = model.room, room.isUnified, room.archived != true,
      room.hostId == model.playerID, model.retainedResult == nil,
      room.players.contains(where: {
        $0.id == model.playerID && (!$0.forfeited || (room.experienceVersion ?? 0) >= 6) && $0.departed != true
      })
    else { return false }
    return room.status == "lobby" || room.status == "completed"
  }

  private func resultActions(_ room: LiveSnapshot) -> some View {
    VStack(spacing: 6) {
      if model.retainedResult != nil || model.canShowReplayAction {
        Button(model.replayTitle) { if model.retainedResult == nil { SoundEffects.shared.menu() }; Task { await model.replay(app: app) } }
          .buttonStyle(BattleButtonStyle()).disabled(!model.canReplay)
          .accessibilityIdentifier(replayIdentifier(room))
      } else if room.isUnified, room.archived != true {
        Text("Waiting for the host to choose the next game.")
          .font(.subheadline).multilineTextAlignment(.center).foregroundStyle(theme.muted)
      }
      let layout = typeSize >= .xxLarge ? AnyLayout(VStackLayout(spacing: 4))
        : AnyLayout(HStackLayout(spacing: 14))
      layout {
        if room.mode == "solo" {
          Button("Choose Another Game") {
            SoundEffects.shared.menu()
            app.path = [.chooseGame(.solo)]
          }.frame(minHeight: 44)
          Button("Back to Home") { returnHome() }.frame(minHeight: 44)
        } else {
          if canChooseRoomGame {
            Button("Choose Another Game") { SoundEffects.shared.menu(); showGamePicker = true }
              .frame(minHeight: 44).disabled(model.busy || !model.connected)
              .accessibilityIdentifier("chooseNextRoomGame")
          }
          Button("Leave Room", role: .destructive) {
            if room.archived == true || room.players.first(where: { $0.id == model.playerID })?.departed == true {
              returnHome()
            } else {
              confirmLeave = true
            }
          }.frame(minHeight: 44).disabled(model.busy)
            .accessibilityIdentifier("leaveLiveRoom")
        }
      }.font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
    }.padding(.horizontal, theme.pageInset).padding(.vertical, 8)
      .frame(maxWidth: theme.contentWidth)
      .frame(maxWidth: .infinity).background(theme.paper)
      .overlay(alignment: .top) { Rectangle().fill(theme.border).frame(height: 1) }
  }

  private func replayIdentifier(_ room: LiveSnapshot) -> String {
    if room.mixed != nil { return "liveRematch" }
    switch room.activeFormat {
    case "visual-memory": return "memoryPlayAgain"
    case "number-memory": return "numberPlayAgain"
    case "reaction-time": return "reactionPlayAgain"
    case "odd-one-out": return "oddPlayAgain"
    case "quick-math": return "quickMathPlayAgain"
    case "object-memory": return "objectMemoryPlayAgain"
    default: return "liveRematch"
    }
  }

  private func returnHome() {
    app.forgetLastOpenRoom(code: model.code)
    if UserDefaults.standard.string(forKey: app.savedFriendsRoomKey) == model.code {
      UserDefaults.standard.removeObject(forKey: app.savedFriendsRoomKey)
      app.resumableRoom = nil
    }
    app.selectedTab = .home
    app.path = []
  }

  private func standings(_ room: LiveSnapshot) -> some View {
    VStack(spacing: 14) {
      Text(room.status == "completed" ? "Rankings" : "Scores").font(.headline).frame(
        maxWidth: .infinity, alignment: .leading)
      ForEach(
        room.standings.sorted { $0.rank == $1.rank ? $0.playerId < $1.playerId : $0.rank < $1.rank }
      ) { standing in
        HStack {
          PlayerAvatar(
            name: room.players.first { $0.id == standing.playerId }?.name ?? "Player",
            avatarId: room.players.first { $0.id == standing.playerId }?.avatarId, size: 32)
          Text("\(standing.rank)").font(.title2.bold()).frame(width: 30)
            .foregroundStyle(standing.rank == 1 ? theme.orange : theme.ink)
          VStack(alignment: .leading) {
            Text(room.players.first { $0.id == standing.playerId }?.name ?? "Player").font(
              .headline)
            if let mixed=room.mixed,mixed.phase == "intermission",let result=mixed.games.last?.results.first(where:{$0.playerId == standing.playerId}) {
              Text("+\(result.points) this game").font(.caption).foregroundStyle(theme.muted)
            }
            if room.players.first(where: { $0.id == standing.playerId })?.forfeited == true {
              Text("Forfeited").font(.caption)
            }
          }
          Spacer()
          if let player = room.players.first(where: { $0.id == standing.playerId }) {
            safetyAction(player, room: room)
          }
          Text(
            room.survival != nil
              ? "\(standing.totalScore) levels" : "\(standing.totalScore.formatted()) pts"
          ).bold()
        }
      }
    }.padding(20).background(theme.surface, in: RoundedRectangle(cornerRadius: 24))
  }
  @ViewBuilder private func roomSafety(_ room: LiveSnapshot) -> some View {
    let peers = room.players.filter { $0.id != model.playerID && $0.matchAlias != true }
    if !peers.isEmpty {
      DisclosureGroup("Player Safety") {
        ForEach(peers) { player in
          HStack {
            Text(player.name).font(.subheadline)
            Spacer()
            safetyAction(player, room: room)
          }
        }
      }.font(.subheadline)
    }
  }

  @ViewBuilder private func safetyAction(_ player: LivePlayer, room: LiveSnapshot) -> some View {
    if player.id != model.playerID, player.matchAlias != true {
      PlayerSafetyButton(name: player.name,
        interaction: SafetyInteraction(targetId: player.id, contextId: room.id, contextKind: "room"),
        onKick: kickAction(for: player, in: room)) { rooms in
        guard rooms.contains(room.code) else { return }
        model.stop()
        app.safetyNotice = "Player blocked. You left the room."
        if UserDefaults.standard.string(forKey: app.savedFriendsRoomKey) == room.code {
          UserDefaults.standard.removeObject(forKey: app.savedFriendsRoomKey)
          app.resumableRoom = nil
        }
        app.path = []
      }
    }
  }
  private func kickAction(for player: LivePlayer, in room: LiveSnapshot) -> (() async throws -> Void)? {
    guard room.status == "lobby", room.canKickPlayers == true, room.hostId == model.playerID,
      player.departed != true, let matchNumber = room.matchNumber
    else { return nil }
    return { try await model.kickPlayer(player.id, matchNumber: matchNumber) }
  }
  private func playerStatus(_ player: LivePlayer, room: LiveSnapshot) -> String {
    if let survival = room.survival,
      let p = survival.players.first(where: { $0.playerId == player.id })
    {
      let progress = "\(p.completedLevel) levels"
      if p.left { return progress + " · Left" }
      if p.eliminated { return progress + " · Eliminated · Spectating" }
      if room.round?.results == nil && room.round?.submitted.contains(player.id) == true {
        return progress + " · Answer locked"
      }
      return progress + (player.connected ? " · Active" : " · Offline")
    }
    if player.forfeited { return "Forfeited" }
    if room.status == "completed" { return "Finished" }
    if let odd = room.odd {
      return odd.submitted.contains(player.id)
        ? "Answer locked" : player.connected ? "Searching…" : "Offline · Timer continues"
    }
    if let p = room.reaction?.players.first(where: { $0.playerId == player.id }) {
      return
        "\(p.completedAttempts)/5 attempts · \(p.phase == "finished" ? "Finished" : player.connected ? "Playing" : "Offline")"
    }
    if let p = room.memory?.players.first(where: { $0.playerId == player.id }) {
      if p.phase == "finished" { return "Finished · Level \(p.level) · \(p.score) points" }
      return "\(player.connected ? "Playing" : "Offline") · Level \(p.level) · \(p.lives) hearts"
    }
    if let p = room.numberMemory?.players.first(where: { $0.playerId == player.id }) {
      return p.phase == "finished"
        ? "Finished · \(p.completedLevel) levels"
        : player.connected ? "Level \(p.level)" : "Reconnecting…"
    }
    if !player.connected { return "Offline · Rejoin anytime" }
    if room.status == "running" {
      return room.round?.submitted.contains(player.id) == true ? "Answer locked" : "In the round"
    }
    return player.ready ? "Ready" : "In the lobby"
  }
  private func participants(_ room: LiveSnapshot) -> some View {
    VStack(spacing: 16) {
      if room.hasGhosts {
        LiveRankingRows(room: room) { standing, player in
          HStack(spacing: 4) {
            RankedResultRow(standing: standing, player: player, score: "\(standing.roundWins) levels")
            if let player { safetyAction(player, room: room) }
          }
        }
      } else {
        ForEach(room.players) { player in
          HStack(spacing: 12) {
            PlayerAvatar(
              name: player.name, color: theme.lavender, avatarId: player.avatarId, size: 44)
            VStack(alignment: .leading, spacing: 3) {
              Text(player.name + (player.id == model.playerID ? " · You" : "")).font(.headline)
              Text(playerStatus(player, room: room))
                .font(.caption).foregroundStyle(theme.muted)
            }
            Spacer()
            if player.id == room.hostId { Text("Host").font(.caption.bold()) }
            safetyAction(player, room: room)
          }
        }
      }
    }.padding(20).background(theme.surface, in: RoundedRectangle(cornerRadius: 24))
  }
}

private struct LiveGameView: View {
  @Environment(\.battleTheme) private var theme
  let progressive: Bool
  let spectating: Bool
  let round: LiveRound
  let clock: ServerClock
  let playerID: String
  @Binding var count: Int
  let active: Bool
  let enabled: Bool
  let submit: () -> Void
  @AppStorage("boxes.inputMethod") private var inputMethod = "Quick Count"
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// Tick only while the phase or countdown can change with time. Once the round is
  /// time-terminal (waiting, result, untimed answer) a new snapshot re-renders this view.
  private var clockTicking: Bool {
    active && round.isClockDriven(at: clock.milliseconds())
  }
  var body: some View {
    TimelineView(.animation(minimumInterval: 0.1, paused: !clockTicking)) { _ in
      let now = clock.milliseconds()
      let phase = round.phase(at: now)
      let submitted = round.submitted.contains(playerID)
      VStack(spacing: 16) {
        if !progressive {
          Text("Round \(round.number) · Counting Boxes").font(
            .system(.title, design: .rounded, weight: .bold))
        }
        HStack {
          Text(
            phase == "prepare"
              ? "Get ready" : phase == "display" ? "Look closely" : "How many cubes?"
          ).font(.headline)
          Spacer()
          if phase == "prepare" || phase == "display" || phase == "answer" && round.deadline != nil
          {
            let end =
              phase == "prepare"
              ? round.startsAt : phase == "display" ? round.displayUntil : round.deadline ?? now
            Text("\(max(0, Int(ceil((end - now) / 1000))))s")
              .monospacedDigit().font(.headline).accessibilityIdentifier("liveCountdown")
          }
        }
        ZStack {
          RoundedRectangle(cornerRadius: 22).fill(theme.surface)
          if phase == "answer" && !submitted && !spectating && active {
            VStack(spacing: 20) {
              if inputMethod == "Type Answer" {
                TextField("0", text: Binding(
                  get: { count == 0 ? "" : String(count) },
                  set: { text in
                    if text.isEmpty { count = 0 }
                    else if text.allSatisfy(\.isNumber), let n = Int(text), n <= 1000 { count = n }
                  }))
                  .keyboardType(.numberPad).multilineTextAlignment(.center)
                  .font(.system(size: 64, weight: .bold, design: .rounded)).monospacedDigit()
                  .frame(maxWidth: 220, minHeight: 90)
                  .background(theme.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 22))
                  .accessibilityLabel("Cube count").accessibilityIdentifier("liveTypedAnswer")
                  .disabled(!enabled)
              } else {
                HStack(spacing: 8) {
                  Button { count = max(0, count - 1) } label: {
                    Image(systemName: "minus").font(.title2.bold()).frame(width: 56, height: 64)
                  }.accessibilityLabel("Decrease count").accessibilityIdentifier("liveMinus")
                  Text("\(count)").font(.system(.largeTitle, design: .rounded, weight: .bold))
                    .lineLimit(1).minimumScaleFactor(0.6).monospacedDigit().frame(minWidth: 86).accessibilityIdentifier("liveCount")
                  Button { count = min(1000, count + 1) } label: {
                    Image(systemName: "plus").font(.title2.bold()).frame(width: 56, height: 64)
                  }.accessibilityLabel("Increase count").accessibilityIdentifier("livePlus")
                }.buttonStyle(.bordered).disabled(!enabled)
              }
              Button("Clear") { count = 0 }.frame(minHeight: 44).disabled(!enabled)
            }.padding(18)
          } else if phase == "display", active, let puzzle = round.puzzle {
            CubeSceneView(puzzle: puzzle)
          } else {
            VStack(spacing: 12) {
              Image(systemName: submitted ? "checkmark.circle" : "cube").font(.largeTitle)
              Text(spectating ? "Eliminated · Spectating" : submitted ? "Answer locked in" : "Get ready")
                .font(.headline)
              if submitted || phase == "waiting" {
                Text("Everyone reveals together.").font(.subheadline)
              }
            }.padding()
          }
        }.frame(height: min(390, max(220, UIScreen.main.bounds.height * 0.36)))
      }.animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: phase)
        .sensoryFeedback(.selection, trigger: phase)
        .sensoryFeedback(.selection, trigger: count)
    }
  }
}

// SwiftUI hides the standard Back button. UIKit owns both interactive pop gestures.
private struct LiveBackGestureGuard: UIViewControllerRepresentable {
  let isPlaying: Bool

  func makeUIViewController(context: Context) -> Controller { Controller() }
  func updateUIViewController(_ controller: Controller, context: Context) {
    controller.isPlaying = isPlaying
    controller.syncGestures()
  }
  static func dismantleUIViewController(_ controller: Controller, coordinator: ()) {
    controller.restoreGestures()
  }

  final class Controller: UIViewController {
    var isPlaying = false
    private var disabled: [(UIGestureRecognizer, Bool)] = []

    override func didMove(toParent parent: UIViewController?) {
      super.didMove(toParent: parent)
      if parent == nil { restoreGestures() } else { syncGestures() }
    }

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      syncGestures()
    }

    override func viewWillDisappear(_ animated: Bool) {
      super.viewWillDisappear(animated)
      restoreGestures()
    }

    func syncGestures() {
      guard isPlaying else { restoreGestures(); return }
      guard let navigationController else { return }
      lock(navigationController.interactivePopGestureRecognizer)
      #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
          lock(navigationController.interactiveContentPopGestureRecognizer)
        }
      #endif
    }

    private func lock(_ recognizer: UIGestureRecognizer?) {
      guard let recognizer else { return }
      if !disabled.contains(where: { $0.0 === recognizer }) {
        disabled.append((recognizer, recognizer.isEnabled))
      }
      recognizer.isEnabled = false
    }

    func restoreGestures() {
      for (recognizer, enabled) in disabled { recognizer.isEnabled = enabled }
      disabled.removeAll()
    }
  }
}
