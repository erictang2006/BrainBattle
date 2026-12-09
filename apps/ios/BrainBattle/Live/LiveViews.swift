import SwiftUI

struct LiveMenuView: View {
  @Environment(AppModel.self) private var app
  @State private var format: String
  @State private var code = ""
  @State private var busy = false
  @State private var error: String?
  @FocusState private var codeFocused: Bool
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
        Image(systemName: "person.2.fill").font(.system(size: 48))
          .foregroundStyle(BattleTheme.purple).rotationEffect(.degrees(-8))
          .frame(maxWidth: .infinity, minHeight: 88)
          .background(BattleTheme.lavender.opacity(0.5), in: RoundedRectangle(cornerRadius: 50))
          .accessibilityHidden(true)
        Button("Create Room") {
          codeFocused = false
          launch(create: true)
        }
        .buttonStyle(BattleButtonStyle(secondary: LiveRoomCode.parse(code) != nil)).disabled(busy)
        .accessibilityIdentifier("createLiveRoom")
        HStack(spacing: 12) {
          Rectangle().fill(BattleTheme.border).frame(height: 1)
          Text("or").font(.subheadline).foregroundStyle(BattleTheme.muted)
          Rectangle().fill(BattleTheme.border).frame(height: 1)
        }
        }
        VStack(alignment: .leading, spacing: 14) {
          Text("Have a room code?").font(.system(.headline, design: .rounded, weight: .bold))
          TextField("Enter a room code", text: $code)
            .textInputAutocapitalization(.characters).autocorrectionDisabled()
            .keyboardType(.asciiCapable).submitLabel(.join).focused($codeFocused)
            .padding(16).background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(BattleTheme.border) }
            .accessibilityLabel("Six-character room code").accessibilityIdentifier("liveCode")
            .onSubmit { if LiveRoomCode.parse(code) != nil && !busy { launch(create: false) } }
          if !code.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && LiveRoomCode.parse(code) == nil {
            Text("Enter the six-character code from your friend’s room.").font(.caption).foregroundStyle(BattleTheme.muted)
              .accessibilityIdentifier("roomCodeHint")
          }
          PasteButton(payloadType: String.self) { values in
            if let value = values.first { code = value }
          }.tint(BattleTheme.purple).disabled(busy).accessibilityLabel("Paste room code").accessibilityIdentifier("pasteLiveCode")
          Button("Join Room") { launch(create: false) }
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
    }.frame(maxWidth: .infinity).background(BattleTheme.paper)
      .navigationTitle(joinOnly ? "Join with Code" : "Play with Friends").navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      .task { await app.refreshActiveRoom(); if joinOnly {codeFocused=true} }
      .confirmationDialog("Switch rooms?",isPresented:$showSwitch,titleVisibility:.visible) {
        Button(requestedCreate ? "Leave and Create Room" : "Leave and Join Room") { launch(create:requestedCreate,switchingConfirmed:true) }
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
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  @State private var model: LiveRoomModel
  @AppStorage("boxes.inputMethod") private var inputMethod = "Quick Count"
  @State private var boxesBest: Int?
  @State private var connectionAttempt = 0
  @State private var showGamePicker = false
  @State private var confirmContinue = false
  @State private var confirmLeave = false
  @State private var completedReveals: Set<Int> = []
  @State private var showFinalResults = false
  init(code: String, playerID: String, apiURL: URL) {
    _model = State(initialValue: LiveRoomModel(code: code, playerID: playerID, apiURL: apiURL))
  }
  private var showingResults: Bool {
    guard let room = model.displayRoom else { return false }
    if room.mixed != nil { return room.status == "completed" }
    if room.isOddOneOut { return model.oddShowingResults }
    if room.isVisualMemory {
      return room.status == "completed" || (model.memoryPlayer?.phase == "finished" && room.memory?.shared != true)
    }
    if room.isNumberMemory {
      return room.status == "completed" || (model.numberPlayer?.phase == "finished" && model.room?.numberMemory?.reveal == nil)
    }
    if room.isReactionTime {
      return room.status == "completed" || model.reactionPlayer?.phase == "finished"
    }
    return room.status == "completed" && (room.round?.reveal == nil || showFinalResults)
  }
  var body: some View {
    ScrollViewReader { scroll in
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          if !model.connected, model.room != nil {
            Label("Reconnecting… Your progress is saved.", systemImage: "wifi.exclamationmark")
              .font(.footnote).foregroundStyle(BattleTheme.muted)
          }
          if model.retainedResult != nil {
            Text("The next match is ready. Return to the room when you’re done reviewing.")
              .font(.subheadline).foregroundStyle(BattleTheme.muted)
          }
          if let room = model.displayRoom {
            if room.status == "lobby" {
              lobby(room)
            } else if room.mixed != nil, room.status == "completed" {
              results(room)
            } else if let mixed = room.mixed, mixed.phase != "playing" {
              mixedTransition(room, mixed: mixed)
            } else if room.mixed != nil && mixedPlayerFinished {
              VStack(spacing: 14) {
                Image(systemName: "checkmark.circle.fill").font(.largeTitle).foregroundStyle(
                  BattleTheme.purple)
                Text("You’re done!").font(.title2.bold())
                Text("Your friends are finishing. The next game starts together.").font(
                  .subheadline
                ).foregroundStyle(BattleTheme.muted)
                if let end = room.memory?.endsAt ?? room.numberMemory?.endsAt
                  ?? room.reaction?.endsAt, let clock = model.clock
                {
                  TimelineView(.periodic(from: .now, by: 1)) { _ in
                    Text(
                      "Up to \(max(0, Int(ceil((end - clock.milliseconds()) / 1000))))s remaining"
                    )
                    .font(.caption).monospacedDigit().foregroundStyle(BattleTheme.muted)
                  }
                }
                participants(room)
              }
            } else if room.isOddOneOut, room.odd != nil {
              OddOneOutRoomContent(model: model, room: room, active: scenePhase == .active)
            } else if room.isReactionTime, room.reaction != nil {
              ReactionTimeRoomContent(model: model, room: room, active: scenePhase == .active)
            } else if room.isNumberMemory, room.numberMemory != nil {
              NumberMemoryRoomContent(model: model, room: room, active: scenePhase == .active)
            } else if room.isVisualMemory, room.memory != nil {
              VisualMemoryRoomContent(model: model, room: room, active: scenePhase == .active)
            } else if let round = room.round {
              if room.status == "completed", round.reveal == nil || showFinalResults {
                results(room)
              } else if round.results != nil {
                VStack(alignment: .leading, spacing: 16) {
                  Text(
                    room.survival != nil
                      ? "Level \(round.number) complete" : "Round \(round.number) complete"
                  ).font(
                    .system(.title, design: .rounded, weight: .bold))
                  if let reveal = round.reveal {
                    let revealNow = model.clock?.milliseconds() ?? room.serverNow
                    CubeAnswerRevealView(
                      reveal: AnswerReveal(
                        puzzle: reveal.puzzle, correctAnswer: reveal.correctAnswer,
                        submittedAnswer: round.results?.first { $0.playerId == model.playerID }?
                          .submittedAnswer),
                      animationDurationLimit: room.survival?.revealDurationMs.map {
                        room.survival?.manualProgression == true ? $0/1000 : min($0/1000,max(0,((room.survival?.reviewUntil ?? revealNow)-revealNow-(room.mode == "solo" ? 2000 : 5000))/1000))
                      } ?? min(3,max(0,((room.nextAt ?? (revealNow+3100))-revealNow)/1000-0.1)),
                      allowsSkipping: room.survival?.manualProgression != true,
                      missingAnswerText: "No submitted answer is available for this round."
                    ) { completedReveals.insert(round.number) }
                    .id(round.number)
                  }
                  if round.reveal == nil || completedReveals.contains(round.number) {
                    if let mine = round.results?.first(where: { $0.playerId == model.playerID }) {
                      Text(
                        mine.correct
                          ? "Spot on!" : mine.timedOut ? "Time’s up." : "A tricky little stack."
                      )
                      .font(.title2.bold())
                      Text(
                        room.survival != nil
                          ? (mine.correct ? "Level completed" : "Eliminated")
                          : "+\(mine.score) points"
                      ).font(.headline)
                    }
                    ForEach(round.results ?? []) { result in
                      HStack {
                        PlayerAvatar(name: room.players.first { $0.id == result.playerId }?.name ?? "Player",
                          avatarId: room.players.first { $0.id == result.playerId }?.avatarId, size: 32)
                        VStack(alignment: .leading, spacing: 3) {
                          Text(room.players.first { $0.id == result.playerId }?.name ?? "Player").font(.headline)
                          if let progress = room.survival?.players.first(where: { $0.playerId == result.playerId }) {
                            Text("\(progress.completedLevel) levels completed").font(.caption).foregroundStyle(BattleTheme.muted)
                          }
                        }
                        Spacer()
                        Text(
                          room.survival != nil
                            ? "\(result.submittedAnswer.map(String.init) ?? "—") · \(result.correct ? "Advances" : "Eliminated")"
                            : "\(result.score)"
                        ).bold()
                        if room.mode == "party" && room.survival == nil {
                          Text("+\(result.points ?? 0) pts").font(.caption.bold())
                        }
                        if round.winners?.contains(result.playerId) == true {
                          Image(systemName: room.survival != nil ? "checkmark.circle.fill" : "crown.fill")
                        }
                      }
                    }
                    if room.status != "completed" {
                      if room.survival?.manualProgression == true {
                        Text("Review the count, then continue when you’re ready.").font(.caption).foregroundStyle(BattleTheme.muted)
                      } else if let nextAt=room.nextAt,let clock=model.clock {
                        SharedReviewCountdown(nextAt:nextAt,clock:clock)
                      } else {Text("Next level shortly…").font(.caption).foregroundStyle(BattleTheme.muted)}
                    } else {
                      TimelineView(.periodic(from: .now, by: 0.2)) { _ in
                        Button("View results") { showFinalResults = true }
                          .buttonStyle(BattleButtonStyle())
                          .disabled((model.clock?.milliseconds() ?? room.serverNow) < (room.survival?.reviewUntil ?? 0))
                          .accessibilityIdentifier("liveViewResults")
                      }
                    }
                  }
                }.padding(22).background(BattleTheme.mint, in: RoundedRectangle(cornerRadius: 24))
                if room.survival == nil { standings(room) }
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
            }
          } else {
            if model.error == nil {
              ProgressView("Restoring your room…").frame(maxWidth: .infinity, minHeight: 200)
            }
          }
          if let error = model.error {
            ErrorNotice(message: error)
            if !model.connected {
              Button("Retry Connection") { connectionAttempt += 1 }
                .buttonStyle(BattleButtonStyle()).accessibilityIdentifier("liveRetryConnection")
            } else if model.answerAwaitingConfirmation {
              Button("Retry Saving Answer") { Task { _ = await model.command(action: "submit") } }
                .buttonStyle(BattleButtonStyle()).disabled(model.busy)
            }
          }
          Button(
            model.room?.status == "completed"
              ? "Back to Home" : model.room?.mode == "solo" ? "End Solo Game" : "Leave Room"
          ) {
            if model.room?.status == "completed" {
              app.selectedTab = .home
              app.path = []
              return
            }
            confirmLeave = true
          }
          .buttonStyle(BattleButtonStyle(secondary: true)).disabled(model.busy)
          .accessibilityIdentifier("leaveLiveRoom")
        }.padding(22).frame(maxWidth: 560).id("roomTop")
      }.frame(maxWidth: .infinity).background(BattleTheme.paper)
        .safeAreaInset(edge: .top, spacing: 0) {
          if let room = model.room, room.status == "running" {
            VStack(alignment: .leading, spacing: 6) {
              if let mixed = room.mixed {
                Text("Game \(mixed.index) of \(mixed.total) · Mixed Battle").font(.caption.bold())
                ProgressView(value: Double(mixed.games.count), total: Double(mixed.total)).tint(
                  BattleTheme.purple)
              } else if let round = room.round {
                Text(
                  room.survival != nil
                    ? "Level \(round.number)" : "Round \(round.number) of \(room.roundCount)"
                ).font(.caption.bold())
                if room.survival == nil {
                  ProgressView(
                    value: Double(round.results == nil ? round.number - 1 : round.number),
                    total: Double(room.roundCount)
                  ).tint(BattleTheme.purple)
                }
              }
            }.padding(.horizontal, 22).padding(.vertical, 8).background(BattleTheme.paper)
          }
          if let room = model.room, room.isVisualMemory, room.status == "running",
            let p = model.memoryPlayer, p.phase != "finished", let clock = model.clock
          {
            VisualMemoryStatusHeader(player: p, clock: clock, endsAt: room.memory?.endsAt)
          }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
          if let room = model.room, let round = room.round, round.results == nil,
            room.survival?.players.first(where: { $0.playerId == model.playerID })?.eliminated
              != true,
            let clock = model.clock
          {
            TimelineView(.periodic(from: .now, by: 0.1)) { _ in
              if round.phase(at: clock.milliseconds()) == "answer"
                && !round.submitted.contains(model.playerID)
              {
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
                }.padding(.horizontal,22).padding(.vertical,10).background(BattleTheme.paper)
              }
            }.fixedSize(horizontal: false, vertical: true)
          } else if let room=model.room,room.status != "completed",room.survival?.manualProgression == true,
            let round=room.round,round.results != nil,completedReveals.contains(round.number) {
            countingReadiness(room).padding(.horizontal,22).padding(.vertical,12).background(BattleTheme.paper)
          }
        }
        .navigationTitle(
          model.displayRoom?.status == "lobby"
            ? "Your Room"
            : model.displayRoom?.status == "completed"
              ? "Match Results"
              : (BattleGame(rawValue: model.room?.activeFormat ?? "counting-boxes")?.title
                ?? "Counting Boxes")
        )
        .navigationBarTitleDisplayMode(.inline)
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
              VStack(spacing:14) {
                ForEach(BattleGame.allCases) { game in
                  GameSelectionRow(game:game,detail:game.hint,selected:model.room?.format == game.rawValue) {
                    Task {
                      if await model.command(action:"select-game",format:game.rawValue) {showGamePicker=false}
                    }
                  }.accessibilityIdentifier("roomGame.\(game.rawValue)")
                    .disabled(model.busy || !model.connected || model.room?.status != "lobby" || model.room?.hostId != model.playerID)
                }
                if let error=model.error {ErrorNotice(message:error)}
              }.padding(22)
            }.background(BattleTheme.paper).navigationTitle("Choose a Game").navigationBarTitleDisplayMode(.inline)
              .toolbar { ToolbarItem(placement:.cancellationAction) {Button("Cancel"){showGamePicker=false}} }
          }.presentationDetents([.large])
        }
        .onChange(of:model.room?.revision) { _,_ in
          if let room=model.room,room.mode != "solo" {app.rememberRoom(room)}
          if model.room?.status != "lobby" || model.room?.hostId != model.playerID {showGamePicker=false}
        }
        .onDisappear { model.stop() }
        .confirmationDialog(
          "Leave this room?", isPresented: $confirmLeave, titleVisibility: .visible
        ) {
          Button("Leave Room", role: .destructive) {
            Task {
              if await model.command(action: "leave") {
                UserDefaults.standard.removeObject(
                  forKey: "liveRoom.\(app.configuration.apiURL.absoluteString).\(model.playerID)")
                app.path = []
              }
            }
          }
        } message: {
          Text(
            model.room?.isReactionTime == true
              ? "Leaving ends your game. An interrupted attempt counts as 1,000 ms."
              : "Leaving ends your run. Your completed scores stay saved. To resume later, use the back button instead."
          )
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
          if value != nil { scroll.scrollTo("roomTop", anchor: .top) }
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
          if showing { scroll.scrollTo("roomTop", anchor: .top) }
        }
    }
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
        .foregroundStyle(BattleTheme.muted)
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
      BattleTheme.lavender.opacity(0.4), in: RoundedRectangle(cornerRadius: 24))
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
            if let deadline=room.survival?.readyDeadline {
              Text("Ready within \(max(0,Int(ceil((deadline-now)/1000))))s to stay in the match. Inactive players leave automatically.")
                .font(.caption).foregroundStyle(BattleTheme.muted)
            }
          }
          if mine {
            Button(ready.contains(model.playerID) ? "Ready ✓" : room.mode == "solo" ? "Next Level" : "Ready for Next Level") {
              Task {_ = await model.command(action:"next-ready",level:room.round?.number)}
            }.buttonStyle(BattleButtonStyle())
              .disabled(!model.connected || model.busy || ready.contains(model.playerID) || now < (room.survival?.reviewUntil ?? 0))
              .accessibilityIdentifier("liveNextReady")
          } else {Text("Watching the survivors ready up.").font(.subheadline).foregroundStyle(BattleTheme.muted)}
        }
      }
    }
  }
  private func lobby(_ room: LiveSnapshot) -> some View {
    VStack(spacing: 22) {
      Text("Invite Friends").font(.system(.largeTitle, design: .rounded, weight: .bold))
        .tracking(-0.8).frame(maxWidth: .infinity, alignment: .leading)
      Text("Share your code to bring everyone together.")
        .font(.subheadline).foregroundStyle(BattleTheme.muted)
        .frame(maxWidth: .infinity, alignment: .leading)
      RoomCodeCard(code: room.code)
      ShareLink(item: LiveRoomCode.shareText(room.code)) {
        Label("Share Invite", systemImage: "square.and.arrow.up")
      }.buttonStyle(BattleButtonStyle(secondary: true)).accessibilityLabel("Share invite").accessibilityIdentifier("shareRoomInvite")
      if room.isUnified && room.hostId == model.playerID {
        GameSelectionRow(game:BattleGame(rawValue:room.format ?? "counting-boxes") ?? .boxes,
          detail:"Tap to choose a game") { showGamePicker=true }
          .disabled(model.busy || !model.connected).accessibilityIdentifier("chooseRoomGame")
      } else {
        HStack(spacing:12) {
          GameArtwork(game:BattleGame(rawValue:room.format ?? "counting-boxes") ?? .boxes,size:48)
          Text(BattleGame(rawValue:room.format ?? "counting-boxes")?.title ?? "Counting Boxes").font(.headline)
          Spacer()
        }.padding(16).background(BattleTheme.surface,in:RoundedRectangle(cornerRadius:20))
      }
      VStack(alignment: .leading, spacing: 12) {
        Text("Players · \(room.players.count)/\(room.capacity)")
          .font(.system(.headline, design: .rounded, weight: .bold))
        participants(room)
      }.frame(maxWidth: .infinity, alignment: .leading)
      let ready = room.players.first { $0.id == model.playerID }?.ready ?? false
      Button(ready ? "Ready ✓ · Tap to undo" : "Ready") {
        Task { _ = await model.command(action: "ready", ready: !ready) }
      }.buttonStyle(BattleButtonStyle(secondary: ready)).disabled(!model.connected || model.busy)
        .accessibilityIdentifier("liveReady")
      if room.hostId == model.playerID && ready {
        Button("Start Game") { Task { _ = await model.command(action: "start") } }
          .buttonStyle(BattleButtonStyle())
          .disabled(!model.connected || model.busy || !room.canStart)
          .accessibilityIdentifier("liveStart")
      }
      Text(room.startHint)
        .font(.footnote).foregroundStyle(BattleTheme.muted).multilineTextAlignment(.center)
        .accessibilityIdentifier("liveStartHint")
    }
  }
  @ViewBuilder private func game(_ room: LiveSnapshot, round: LiveRound) -> some View {
    if let clock = model.clock {
      LiveGameView(
        progressive: room.survival != nil,
        spectating: room.survival?.players.first(where: { $0.playerId == model.playerID })?
          .eliminated == true, round: round, clock: clock, playerID: model.playerID,
        count: $model.count,
        active: scenePhase == .active,
        enabled: model.connected && !model.busy && !model.answerAwaitingConfirmation
          && room.survival?.players.first(where: { $0.playerId == model.playerID })?.eliminated
            != true
      ) { Task { _ = await model.command(action: "submit") } }
    } else {
      ProgressView("Synchronizing clocks…")
    }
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
            ? "Mixed Battle · 5 games" : "Counting Boxes · \(room.roundCount) rounds"
      ).font(.subheadline).foregroundStyle(BattleTheme.muted)
      if room.isHeadToHead {
        LiveResultComparison(room: room, playerID: model.playerID)
      } else {
        standings(room)
      }
      if room.survival != nil {
        Text(
          "Highest completed level · \(room.standings.first{$0.playerId == model.playerID}?.totalScore ?? 0)"
        ).font(.headline)
        if let boxesBest { Text("Personal best · Level \(boxesBest)").font(.subheadline) }
      }
      if room.survival != nil,let reveal=room.round?.reveal {
        DisclosureGroup("Review the count") {
          CubeAnswerRevealView(reveal:AnswerReveal(puzzle:reveal.puzzle,correctAnswer:reveal.correctAnswer,submittedAnswer:room.round?.results?.first{$0.playerId == model.playerID}?.submittedAnswer),animationDurationLimit:0)
        }.font(.subheadline)
      }
      if let mixed = room.mixed {
        DisclosureGroup("Your five games") {
          ForEach(Array(mixed.games.enumerated()), id: \.offset) { _, game in
            HStack {
              Text(BattleGame(rawValue: game.game)?.title ?? game.game)
              Spacer()
              Text("\(game.results.first { $0.playerId == model.playerID }?.points ?? 0) pts")
                .bold()
            }.padding(.vertical, 6)
          }
        }.font(.subheadline).padding(18).background(
          BattleTheme.surface, in: RoundedRectangle(cornerRadius: 18))
      }
      Button(model.replayTitle) { Task { await model.replay(app: app) } }
        .buttonStyle(BattleButtonStyle()).disabled(!model.canReplay)
        .accessibilityIdentifier("liveRematch")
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
            .foregroundStyle(standing.rank == 1 ? BattleTheme.orange : BattleTheme.ink)
          VStack(alignment: .leading) {
            Text(room.players.first { $0.id == standing.playerId }?.name ?? "Player").font(
              .headline)
            if let mixed=room.mixed,mixed.phase == "intermission",let result=mixed.games.last?.results.first(where:{$0.playerId == standing.playerId}) {
              Text("+\(result.points) this game").font(.caption).foregroundStyle(BattleTheme.muted)
            }
            if room.players.first(where: { $0.id == standing.playerId })?.forfeited == true {
              Text("Forfeited").font(.caption)
            }
          }
          Spacer()
          Text(
            room.survival != nil
              ? "\(standing.totalScore) levels" : "\(standing.totalScore.formatted()) pts"
          ).bold()
        }
      }
    }.padding(20).background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 24))
  }
  private func playerStatus(_ player: LivePlayer, room: LiveSnapshot) -> String {
    if let survival = room.survival,
      let p = survival.players.first(where: { $0.playerId == player.id })
    {
      return
        "\(p.completedLevel) levels · \(p.left ? "Left" : p.eliminated ? "Eliminated · Spectating" : "Active")"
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
      ForEach(room.players) { player in
        HStack(spacing: 12) {
          PlayerAvatar(
            name: player.name, color: BattleTheme.lavender, avatarId: player.avatarId, size: 44)
          VStack(alignment: .leading, spacing: 3) {
            Text(player.name + (player.id == model.playerID ? " · You" : "")).font(.headline)
            Text(playerStatus(player, room: room))
              .font(.caption).foregroundStyle(BattleTheme.muted)
          }
          Spacer()
          if player.id == room.hostId { Text("Host").font(.caption.bold()) }
        }
      }
    }.padding(20).background(BattleTheme.surface, in: RoundedRectangle(cornerRadius: 24))
  }
}

private struct LiveGameView: View {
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
  var body: some View {
    TimelineView(.animation(minimumInterval: 0.1)) { _ in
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
          RoundedRectangle(cornerRadius: 26).fill(BattleTheme.lavender)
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
                  .background(BattleTheme.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 22))
                  .accessibilityLabel("Cube count").accessibilityIdentifier("liveTypedAnswer")
                  .disabled(!enabled)
              } else {
                HStack(spacing: 16) {
                  Button { count = max(0, count - 1) } label: {
                    Image(systemName: "minus").font(.title2.bold()).frame(width: 56, height: 64)
                  }.accessibilityLabel("Decrease count").accessibilityIdentifier("liveMinus")
                  Text("\(count)").font(.system(size: 58, weight: .bold, design: .rounded))
                    .monospacedDigit().frame(minWidth: 86).accessibilityIdentifier("liveCount")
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
