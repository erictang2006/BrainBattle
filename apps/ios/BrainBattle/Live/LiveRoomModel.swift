import Foundation
import Observation

@MainActor @Observable final class LiveRoomModel {
  let code: String
  let playerID: String
  let api: APIClient
  var retainedResult: LiveSnapshot?
  var displayRoom: LiveSnapshot? { retainedResult ?? room }
  var room: LiveSnapshot?
  var connection = "Connecting…"
  var error: String?
  var busy = false
  var clock: ServerClock?
  var uncertainty: Double?
  var count = 0 { didSet { saveDraft() } }
  var oddShowingResults = false
  var oddPending: OddCommand?
  var oddSending = false
  private var oddKey: String { draftPrefix + ".odd" }
  var oddPlayer: OddPlayer? { displayRoom?.odd?.players.first { $0.playerId == playerID } }
  var reactionPlayer: ReactionPlayer? { displayRoom?.reaction?.players.first { $0.playerId == playerID } }
  var reactionArmedToken: String?
  var reactionStarting = false
  var reactionSending = false
  var reactionPending: ReactionCommand?
  private var reactionKey: String { draftPrefix + ".reaction" }
  var numberDraft = ""
  var numberSubmitting = false
  var numberPlayer: NumberMemoryPlayer? {
    displayRoom?.numberMemory?.players.first { $0.playerId == playerID }
  }
  var numberAwaitingConfirmation: Bool { pendingNumberCommand != nil }
  private var numberSubmissionID = UUID()
  private var pendingNumberCommand: NumberMemoryCommand?
  var memoryPending: Set<String> = []
  var memoryFeedbackUntil: Double?
  var memoryPlayer: MemoryPlayer? { displayRoom?.memory?.players.first { $0.playerId == playerID } }
  private var submissionID = UUID()
  private var pendingAnswer: Int?
  var answerAwaitingConfirmation: Bool { pendingAnswer != nil }
  private let socket = LiveSocket()
  private var handshake: Task<Void, Never>?
  private var runGeneration = UUID()
  private var draftPrefix: String
  private var draftKey: String
  private struct Draft: Codable {
    let count: Int
    let submissionID: UUID
    var pendingAnswer: Int? = nil
  }
  var connected: Bool { connection == "Connected" }

  init(code: String, playerID: String, apiURL: URL) {
    self.code = code
    self.playerID = playerID
    self.api = APIClient(baseURL: apiURL)
    let prefix = "liveDraft.\(apiURL.absoluteString).\(playerID).\(code)"
    draftPrefix = prefix
    draftKey = prefix + ".1"
    if let data = UserDefaults.standard.data(forKey: draftKey),
      let draft = try? JSONDecoder().decode(Draft.self, from: data)
    {
      count = draft.count
      submissionID = draft.submissionID
      pendingAnswer = draft.pendingAnswer
    }
    if let data = UserDefaults.standard.data(forKey: reactionKey) {
      reactionPending = try? JSONDecoder().decode(ReactionCommand.self, from: data)
    }
    if let data = UserDefaults.standard.data(forKey: oddKey) {
      oddPending = try? JSONDecoder().decode(OddCommand.self, from: data)
    }
    socket.stateReceived = { [weak self] in self?.reconcile($0) }
    socket.connected = { [weak self] in
      self?.handshake?.cancel()
      self?.handshake = Task { await self?.subscribe() }
    }
  }
  private func saveDraft() {
    if let data = try? JSONEncoder().encode(
      Draft(count: count, submissionID: submissionID, pendingAnswer: pendingAnswer))
    {
      UserDefaults.standard.set(data, forKey: draftKey)
    }
  }
  func reconcile(_ state: LiveSnapshot) {
    guard state.code == code, state.revision >= (room?.revision ?? -1) else { return }
    if state.memory?.polished == true,let incoming=state.memory?.players.first(where:{$0.playerId == playerID}) {
      let previous=room?.memory?.players.first(where:{$0.playerId == playerID})
      if previous?.turnID != incoming.turnID {memoryFeedbackUntil=nil}
      if !memoryPending.isEmpty, let previous, previous.turnID == incoming.turnID,
        incoming.correct.count+incoming.wrong.count > previous.correct.count+previous.wrong.count,
        ["cleared","lifeLost","finished"].contains(incoming.phase) {
        // A delayed acknowledgement still gives this locally tapped tile time to settle.
        memoryFeedbackUntil=(clock?.milliseconds() ?? state.serverNow)+950
      }
    } else {memoryFeedbackUntil=nil}
    if let previous = room?.matchNumber, previous != state.matchNumber {
      pendingAnswer = nil
      pendingNumberCommand = nil
      numberDraft = ""
      reactionPending = nil
      reactionArmedToken = nil
      oddPending = nil
      oddShowingResults = false
      memoryPending = []
      UserDefaults.standard.removeObject(forKey: reactionKey)
      UserDefaults.standard.removeObject(forKey: oddKey)
    }
    let turnKey = draftPrefix + (state.matchNumber.map { ".match\($0)" } ?? "") + ".\(state.round?.number ?? 1)"
    if state.round != nil, draftKey != turnKey {
      draftKey = turnKey
      if let data = UserDefaults.standard.data(forKey: draftKey),
        let draft = try? JSONDecoder().decode(Draft.self, from: data)
      {
        submissionID = draft.submissionID
        pendingAnswer = draft.pendingAnswer
        count = draft.count
      } else {
        submissionID = UUID()
        pendingAnswer = nil
        count = 0
      }
    }
    if let p = state.numberMemory?.players.first(where: { $0.playerId == playerID }),
      p.level != numberPlayer?.level
    {
      numberDraft = ""
      numberSubmissionID = UUID()
      pendingNumberCommand = nil
    }
    if room == nil, state.isOddOneOut, state.status == "completed" { oddShowingResults = true }
    if state.round?.submitted.contains(playerID) == true {
      pendingAnswer = nil
      saveDraft()
    }
    if state.activeFormat != "reaction-time", reactionPending != nil {
      reactionPending = nil
      UserDefaults.standard.removeObject(forKey: reactionKey)
    }
    if state.activeFormat != "odd-one-out", oddPending != nil {
      oddPending = nil
      UserDefaults.standard.removeObject(forKey: oddKey)
    }
    if let pending = reactionPending, pending.matchNumber != state.matchNumber {
      reactionPending = nil
      UserDefaults.standard.removeObject(forKey: reactionKey)
    }
    if let pending = oddPending, pending.matchNumber != state.matchNumber {
      oddPending = nil
      UserDefaults.standard.removeObject(forKey: oddKey)
    }
    if retainedResult == nil, let previous=room, previous.status == "completed",
      previous.hostId != playerID, previous.isUnified, previous.matchNumber != state.matchNumber {
      retainedResult=previous
      if previous.isOddOneOut {oddShowingResults=true}
    }
    room = state
    if let pending = oddPending, let game = state.odd,
      game.round > pending.round || game.submitted.contains(playerID) || state.status == "completed"
    {
      oddPending = nil
      UserDefaults.standard.removeObject(forKey: oddKey)
    }
    if let pending = reactionPending,
      (reactionPlayer?.completedAttempts ?? 0) >= pending.attempt
    {
      reactionPending = nil
      UserDefaults.standard.removeObject(forKey: reactionKey)
    }
    if let active = reactionPlayer?.active, reactionArmedToken != active.token,
      !reactionStarting, reactionPending == nil
    {
      if let green = active.greenAt, let clock, clock.milliseconds() < green - 200, (uncertainty ?? 0) < 100 {
        reactionArmedToken = active.token
        return
      }
      // A recovered authorization cannot be replayed with a fresh random wait.
      saveReaction(
        ReactionCommand(
          matchNumber: state.matchNumber,          action: "reaction-submit", attempt: active.attempt,
          token: active.token, submissionId: UUID().uuidString, outcome: "interrupted"))
      Task { await flushReaction() }
    }
  }
  private func subscribe() async {
    do {
      var bestRTT = Double.infinity
      for _ in 0..<3 {
        let start = ProcessInfo.processInfo.systemUptime
        let ack = try await socket.ask("clock:sync", [String: String]())
        let end = ProcessInfo.processInfo.systemUptime
        guard let serverNow = ack.serverNow else { continue }
        let rtt = (end - start) * 1000
        if rtt < bestRTT {
          bestRTT = rtt
          clock = ServerClock(serverMilliseconds: serverNow + rtt / 2, uptime: end)
          uncertainty = rtt / 2
        }
      }
      guard clock != nil else {
        throw APIError(status: 0, message: "Could not synchronize the clock.")
      }
      let ack = try await socket.ask("room:watch", ["code": code])
      if let state = ack.state { reconcile(state) }
      connection = "Connected"
      error = nil
      await flushReaction()
      await flushOdd()
      if pendingAnswer != nil, room?.round != nil { _ = await command(action: "submit") }
    } catch {
      if !Task.isCancelled {
        self.error = error.localizedDescription
        socket.close()
      }
    }
  }
  func run() async {
    let generation = UUID()
    runGeneration = generation
    var delay = 1
    while !Task.isCancelled && runGeneration == generation {
      connection = room == nil ? "Connecting…" : "Reconnecting…"
      do {
        let profile = try await api.session()
        guard !Task.isCancelled, runGeneration == generation else { return }
        guard profile.id == playerID else {
          throw APIError(status: 401, message: "Guest identity changed. Return home to sign in.")
        }
        let snapshot = try await api.joinLiveRoom(code: code)
        guard !Task.isCancelled, runGeneration == generation else { return }
        reconcile(snapshot)
        try await socket.run(baseURL: api.baseURL, credential: api.liveCredential())
      } catch let problem as APIError where [401, 403, 404, 409, 410].contains(problem.status) {
        guard runGeneration == generation else { return }
        self.error = problem.message
        break
      } catch {
        if Task.isCancelled { break }
        self.error = "Connection interrupted. Your deadline and attempt are preserved."
      }
      guard runGeneration == generation else { return }
      connection = "Reconnecting…"
      interruptReaction()
      handshake?.cancel()
      guard !Task.isCancelled else { break }
      try? await Task.sleep(for: .seconds(delay))
      delay = min(delay * 2, 8)
    }
    if runGeneration == generation { stop() }
  }
  func stop() {
    runGeneration = UUID()
    interruptReaction()
    handshake?.cancel()
    socket.close()
    connection = "Offline"
  }
  private func saveReaction(_ command: ReactionCommand) {
    reactionPending = command
    if let data = try? JSONEncoder().encode(command) {
      UserDefaults.standard.set(data, forKey: reactionKey)
    }
  }
  func selectOdd(_ tile: Int) {
    guard connected, oddPending == nil, let game = room?.odd, let clock,
      room?.status == "running", game.canAnswer(playerID: playerID, at: clock.milliseconds()),
      let puzzle = game.puzzle, puzzle.tiles.indices.contains(tile)
    else { return }
    oddPending = OddCommand(matchNumber: room?.matchNumber, round: game.round, tile: tile, submissionId: UUID().uuidString)
    if let data = try? JSONEncoder().encode(oddPending) {
      UserDefaults.standard.set(data, forKey: oddKey)
    }
    Task { await flushOdd() }
  }
  func flushOdd() async {
    guard let command = oddPending, !oddSending else { return }
    oddSending = true
    defer { oddSending = false }
    do {
      reconcile(try await api.oddCommand(code: code, command: command))
      error = nil
    } catch { self.error = "Answer locked on this device. Reconnect or tap Retry Saving." }
  }
  func beginReaction() async {
    guard connected, !reactionStarting, !reactionSending, reactionPending == nil,
      room?.status == "running", let p = reactionPlayer,
      p.active == nil, p.completedAttempts < 5, let clock,
      clock.milliseconds() >= (p.nextAt ?? 0)
    else { return }
    reactionStarting = true
    defer { reactionStarting = false }
    do {
      let state = try await api.reactionCommand(
        code: code,
        command: ReactionCommand(matchNumber: room?.matchNumber, action: "reaction-start", attempt: p.completedAttempts + 1))
      if connected, reactionPending == nil {
        reactionArmedToken =
          state.reaction?.players.first { $0.playerId == playerID }?.active?.token
      }
      reconcile(state)
      if !connected { interruptReaction() }
      error = nil
    } catch {
      self.error = error.localizedDescription
      // A lost start acknowledgement is resolved from its persisted authorization.
      if let state = try? await api.joinLiveRoom(code: code) { reconcile(state) }
      interruptReaction()
    }
  }
  func submitReaction(outcome: String, milliseconds: Int?) {
    guard let active = reactionPlayer?.active, reactionPending == nil else { return }
    saveReaction(
      ReactionCommand(
        matchNumber: room?.matchNumber, action: "reaction-submit", attempt: active.attempt,
        token: active.token, submissionId: UUID().uuidString,
        outcome: outcome, reactionMs: milliseconds))
    Task { await flushReaction() }
  }
  func interruptReaction() {
    reactionArmedToken = nil
    if reactionPlayer?.active != nil, reactionPending == nil {
      submitReaction(outcome: "interrupted", milliseconds: nil)
    }
  }
  func flushReaction() async {
    guard let command = reactionPending, !reactionSending else { return }
    reactionSending = true
    defer { reactionSending = false }
    do {
      let state = try await api.reactionCommand(code: code, command: command)
      reconcile(state)
      error = nil
    } catch { self.error = "Your result is saved on this device. Reconnect or tap Retry Saving." }
  }
  func submitNumber() async {
    guard !numberSubmitting, connected, let p = numberPlayer, let clock,
      p.canSubmit(at: clock.milliseconds(), endsAt: room?.numberMemory?.endsAt),
      !numberDraft.isEmpty
    else { return }
    numberSubmitting = true
    defer { numberSubmitting = false }
    // An uncertain response retries the exact same command, including its answer and UUID.
    let command =
      pendingNumberCommand
      ?? NumberMemoryCommand(
        matchNumber: room?.matchNumber, level: p.level, answer: numberDraft, submissionId: numberSubmissionID.uuidString)
    pendingNumberCommand = command
    struct Envelope: Encodable {
      let code: String
      let command: NumberMemoryCommand
    }
    do {
      let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
      if let state = ack.state { reconcile(state) }
      error = nil
    } catch {
      self.error = error.localizedDescription
      if let problem = error as? APIError, problem.status == 401 { socket.close() }
    }
  }
  func memoryTilePending(_ tile: Int) -> Bool {
    guard let p = memoryPlayer else { return false }
    return memoryPending.contains("\(p.turnID).\(tile)")
  }
  func memorySelection(tile: Int) async {
    guard connected, let p = memoryPlayer, let clock,
      p.phase(at: clock.milliseconds()) == "recall",
      room?.memory?.endsAt.map({ clock.milliseconds() < $0 }) ?? true
    else { return }
    guard p.canSelect(tile, at: clock.milliseconds()) else { return }
    let key = "\(p.turnID).\(tile)"
    guard memoryPending.insert(key).inserted else { return }
    defer { memoryPending.remove(key) }
    struct Envelope: Encodable {
      let code: String
      let command: MemoryCommand
    }
    do {
      let ack = try await socket.ask(
        "room:command",
        Envelope(
          code: code,
          command: MemoryCommand(
            matchNumber: room?.matchNumber, action: "memory-tap",
            level: p.level, attempt: p.attempt, tile: tile)))
      if let state = ack.state { reconcile(state) }
      error = nil
    } catch {
      self.error = error.localizedDescription
      if let problem = error as? APIError, problem.status == 401 { socket.close() }
    }
  }
  func command(action: String, ready: Bool? = nil, format: String? = nil, level: Int? = nil) async -> Bool {
    guard !busy, connected else { return false }
    busy = true
    defer { busy = false }
    struct Command: Encodable {
      let action: String
      var matchNumber: Int?
      var format: String?
      var level: Int?
      var ready: Bool?
      var round: Int?
      var answer: Int?
      var submissionId: String?
    }
    struct Envelope: Encodable {
      let code: String
      let command: Command
    }
    var command = Command(action: action, matchNumber: room?.matchNumber, format: format, level: level, ready: ready)
    if action == "submit" {
      command.round = room?.round?.number
      if pendingAnswer == nil { pendingAnswer = count }
      command.answer = pendingAnswer
      command.submissionId = submissionID.uuidString
      saveDraft()
    }
    do {
      let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
      if let state = ack.state { reconcile(state) }
      error = nil
      return true
    } catch {
      self.error = error.localizedDescription
      // Refresh through the existing HTTP session endpoint; keep the same guest and submission UUID.
      if let problem = error as? APIError, problem.status == 401 { socket.close() }
      return false
    }
  }
}

@MainActor extension LiveRoomModel {
  var replayTitle: String {
    if retainedResult != nil { return "Return to Room" }
    guard let room else { return "Rematch" }
    if room.isUnified && room.archived != true {
      return room.hostId == playerID ? "Play Again" : "Waiting for host…"
    }
    return room.mode == "solo" ? "Play Again" : "Rematch"
  }
  var canReplay: Bool {
    if retainedResult != nil { return connected && !busy }
    return connected && !busy && (room?.isUnified != true || room?.archived == true || room?.hostId == playerID)
  }
  func replay(app: AppModel) async {
    if retainedResult != nil { retainedResult=nil; oddShowingResults=false; return }
    guard await command(action: "rematch") else { return }
    if room?.status == "lobby" { return }
    guard let code = room?.rematchCode else { return }
    do {
      _ = try await api.joinLiveRoom(code: code)
      app.path = [.liveRoom(code)]
    } catch { self.error = error.localizedDescription }
  }
}
