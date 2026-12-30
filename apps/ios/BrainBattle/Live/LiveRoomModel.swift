import Foundation
import Observation

@MainActor @Observable final class LiveRoomModel {
  let code: String
  let playerID: String
  let api: APIClient
  private let solo: Bool
  var retainedResult: LiveSnapshot?
  private(set) var ghostIntroductionMatch: Int?
  var displayRoom: LiveSnapshot? { retainedResult ?? room }
  var room: LiveSnapshot?
  var connection = "Connecting…"
  var error: String?
  var accessIssue: APIError?
  private(set) var removedRoomCode: String?
  private var removedFromCurrentRoom = false
  var busy = false
  var clock: ServerClock?
  var uncertainty: Double?
  var count = 0 { didSet { saveDraft() } }
  var oddShowingResults = false
  var oddPending: OddCommand?
  var oddSending = false
  private(set) var objectMemoryPending: ObjectMemoryCommand?
  private(set) var quickMathPending: QuickMathCommand?
  private(set) var quickMathFeedback: QuickMathFeedback?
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
  private var memoryTiles: [Int] = []
  private var memorySentCount = 0
  private var memoryBatches: Set<UUID> = []
  private var memoryBatchTask: Task<Void, Never>?
  private var memoryScope = UUID()
  private var memoryReceipt: MemoryUpdate?
  private struct NumberPresentation: Codable {
    let turn: String
    let until: Double
  }
  private var numberPresentation: NumberPresentation?
  private var numberPresentationKey: String { draftPrefix + ".number-display" }
  var memoryPlayer: MemoryPlayer? {
    if retainedResult == nil, let receipt = memoryReceipt { return receipt.player }
    return displayRoom?.memory?.players.first { $0.playerId == playerID }
  }
  private var submissionID = UUID()
  private var pendingAnswer: Int?
  var answerAwaitingConfirmation: Bool { pendingAnswer != nil }
  private let socket = LiveSocket()
  private var socketAuthorized = false
  private var watchIssue: APIError?
  private var provisionalRoom: LiveSnapshot?
  private enum RoomReceipt {
    case memory(MemoryUpdate)
    case objectMemory(ObjectMemoryUpdate)
    case quickMath(QuickMathUpdate)

    var revision: Int {
      switch self {
      case .memory(let update): update.revision
      case .objectMemory(let update): update.revision
      case .quickMath(let update): update.revision
      }
    }
  }
  private var provisionalReceipt: RoomReceipt?
  private var handshake: Task<Void, Never>?
  private var runGeneration = UUID()
  private var connectionGeneration = UUID()
  private let loadCredential: @MainActor () async throws -> String
  private let runSocket: (@MainActor (URL, String) async throws -> Void)?
  private var gameGeneration = UUID()
  private var draftPrefix: String
  private var draftKey: String
  private struct Draft: Codable {
    let count: Int
    let submissionID: UUID
    var pendingAnswer: Int? = nil
  }
  var connected: Bool { connection == "Connected" }

  init(
    code: String, playerID: String, apiURL: URL, solo: Bool = false,
    loadCredential: (@MainActor () async throws -> String)? = nil,
    runSocket: (@MainActor (URL, String) async throws -> Void)? = nil
  ) {
    self.code = code
    self.playerID = playerID
    self.solo = solo
    let api = APIClient(baseURL: apiURL)
    self.api = api
    self.loadCredential = loadCredential ?? { try await api.liveCredential() }
    self.runSocket = runSocket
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
    socket.objectMemoryReceived = { [weak self] in self?.receive(.objectMemory($0)) }
    socket.quickMathReceived = { [weak self] in self?.receive(.quickMath($0)) }
    socket.memoryReceived = { [weak self] in self?.receive(.memory($0)) }
    socket.roomRemoved = { [weak self] removal in self?.handleRoomRemoval(removal.code) }
    socket.stateReceived = { [weak self] snapshot in
      guard let self else { return }
      if socketAuthorized { reconcile(snapshot) }
      else if snapshot.revision >= (provisionalRoom?.revision ?? -1) { provisionalRoom = snapshot }
    }
    socket.connected = { [weak self] in
      guard let self else { return }
      let generation = connectionGeneration
      handshake?.cancel()
      handshake = Task { [weak self] in await self?.subscribe(generation: generation) }
    }
  }
  private func saveDraft() {
    if let data = try? JSONEncoder().encode(
      Draft(count: count, submissionID: submissionID, pendingAnswer: pendingAnswer))
    {
      UserDefaults.standard.set(data, forKey: draftKey)
    }
  }
  private func receive(_ receipt: RoomReceipt) {
    guard socketAuthorized else {
      if receipt.revision > (provisionalReceipt?.revision ?? -1) { provisionalReceipt = receipt }
      return
    }
    switch receipt {
    case .memory(let update): reconcileMemory(update)
    case .objectMemory(let update): reconcileObjectMemory(update)
    case .quickMath(let update): reconcileQuickMath(update)
    }
  }
  private func acceptsMemoryReceipt(_ update: MemoryUpdate, in state: LiveSnapshot) -> Bool {
    guard state.code == update.code, state.status == "running", state.matchNumber == update.matchNumber,
      state.memory?.startsAt == update.startsAt, update.player.playerId == playerID,
      let previous = state.memory?.players.first(where: { $0.playerId == playerID })
    else { return false }
    let ghost = state.ghostPoints(for: playerID) != nil
    let sourceOpen = ["prepare", "display", "recall"].contains(previous.phase)
    let acceptsGhostCompletion = ghost && update.player.phase == "cleared" && state.memory?.reveal == nil
    return previous.turnID == update.player.turnID && (sourceOpen || (ghost && previous.phase == "cleared")) &&
      (update.player.phase == "recall" || acceptsGhostCompletion)
  }
  func reconcileMemory(_ update: MemoryUpdate) {
    guard let state = room, update.revision > max(state.revision, memoryReceipt?.revision ?? -1),
      acceptsMemoryReceipt(update, in: state)
    else { return }
    memoryReceipt = update
    // Keep tile feedback separate from the room snapshot watched by the lobby and results UI.
    for tile in update.player.correct + update.player.wrong {
      memoryPending.remove("\(update.player.turnID).\(tile)")
    }
    if update.player.phase == "cleared" { resetMemoryQueue() }
  }
  private struct SubmittedTurn: Equatable {
    let format: String
    let match: Int?
    let stage: Int?
    let turn: Int
  }
  private var audibleSubmission: SubmittedTurn?
  private var settledSubmission: SubmittedTurn?
  private func expectFeedback(_ format: String, turn: Int) {
    let action = SubmittedTurn(format: format, match: room?.matchNumber, stage: room?.mixed?.index, turn: turn)
    if action != settledSubmission { audibleSubmission = action }
  }
  private func resolveFeedback(_ state: LiveSnapshot) {
    guard let action = audibleSubmission else { return }
    guard state.matchNumber == action.match, state.mixed?.index == action.stage,
          state.activeFormat == action.format else { audibleSubmission = nil; return }
    let incorrect: Bool
    switch action.format {
    case "counting-boxes":
      guard state.round?.number == action.turn,
            let result = state.round?.results?.first(where: { $0.playerId == playerID }) else { return }
      incorrect = !result.correct && !result.timedOut && !result.forfeited
    case "odd-one-out":
      guard state.odd?.round == action.turn,
            let result = state.odd?.reveal?.results.first(where: { $0.playerId == playerID }) else { return }
      incorrect = !result.correct && !result.timedOut && result.tile != nil
    case "number-memory":
      guard let p = state.numberMemory?.players.first(where: { $0.playerId == playerID }),
            p.level == action.turn, p.phase == "finished" || p.phase == "cleared" else { return }
      incorrect = p.finishReason == "incorrect"
    default: return
    }
    settledSubmission = action
    audibleSubmission = nil
    if incorrect { SoundEffects.shared.incorrect() }
  }
  func reconcile(_ state: LiveSnapshot) {
    guard !removedFromCurrentRoom, state.code == code, state.revision >= (room?.revision ?? -1) else { return }
    if let previous = room, state.revision == previous.revision, state.serverNow < previous.serverNow { return }
    resolveFeedback(state)
    if let receipt = memoryReceipt,
      state.revision >= receipt.revision || !acceptsMemoryReceipt(receipt, in: state) { memoryReceipt = nil }
    if let pending = objectMemoryPending {
      let game = state.objectMemory
      if state.status != "running" || game?.phase != "recognition" ||
        state.matchNumber != pending.matchNumber || game?.level != pending.level ||
        (game?.you?.turn?.index ?? 0) > pending.index ||
        (game?.you?.feedback?.index ?? 0) >= pending.index ||
        game?.players.first(where: { $0.playerId == playerID })?.waiting == true {
        objectMemoryPending = nil
      }
    }
    if let pending = quickMathPending {
      let turn = state.quickMath?.you
      if state.status != "running" || state.matchNumber != pending.matchNumber ||
        state.quickMath?.startsAt != room?.quickMath?.startsAt {
        quickMathPending = nil
        quickMathFeedback = nil
      } else if let turn, turn.index > pending.questionIndex {
        if let receipt = turn.receipt, receipt.index == pending.questionIndex,
          let old = room?.quickMath?.you?.question, old.index == pending.questionIndex,
          receipt.selected == pending.option, let clock {
          quickMathFeedback = QuickMathFeedback(question: old, receipt: receipt,
            visibleUntil: receipt.lockedUntil ?? clock.milliseconds() + 90)
        }
        quickMathPending = nil
      }
    }
    let incomingMemory = state.memory?.players.first { $0.playerId == playerID }
    let previousMemory = room?.memory?.players.first { $0.playerId == playerID }
    if room?.matchNumber != state.matchNumber || previousMemory?.turnID != incomingMemory?.turnID {
      resetMemoryQueue()
      memoryFeedbackUntil = nil
    }
    if let incoming = incomingMemory, state.memory?.polished == true {
      let settled = incoming.correct + incoming.wrong
      let acceptedLocalTap = settled.contains { memoryPending.contains("\(incoming.turnID).\($0)") }
      let terminalTurn = ["cleared", "lifeLost", "finished"].contains(incoming.phase)
      if acceptedLocalTap, terminalTurn, previousMemory?.phase != incoming.phase {
        // Leave time for the result face and shake even when the reply arrived late.
        memoryFeedbackUntil = (clock?.milliseconds() ?? state.serverNow) + 690
      }
      if state.memory?.quickTransitions == true {
        for tile in settled { memoryPending.remove("\(incoming.turnID).\(tile)") }
        if terminalTurn { resetMemoryQueue() }
      }
    }
    recordNumberPresentation(state)
    if let previous = room,
      previous.matchNumber != state.matchNumber || previous.mixed?.index != state.mixed?.index
    {
      gameGeneration = UUID()
      busy = false
      error = nil
      oddSending = false
      reactionStarting = false
      reactionSending = false
      numberSubmitting = false
      pendingAnswer = nil
      pendingNumberCommand = nil
      numberDraft = ""
      reactionPending = nil
      reactionArmedToken = nil
      oddPending = nil
      quickMathPending = nil
      quickMathFeedback = nil
      objectMemoryPending = nil
      oddShowingResults = false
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
    if room?.status != "running", state.status == "running" {
      LiveTiming.event("Initial gameplay state applied")
    }
    if let previous = room, previous.id == state.id, previous.matchNumber == state.matchNumber,
      previous.status == "running", state.status == "running", connected,
      previous.ghostPoints(for: playerID) == nil, state.ghostPoints(for: playerID) != nil {
      let memoryPhase = state.memory?.players.first { $0.playerId == playerID }?.phase
      let numberPhase = state.numberMemory?.players.first { $0.playerId == playerID }?.phase
      if state.round?.results != nil || numberPhase == "finished"
        || memoryPhase == "finished" || state.objectMemory?.phase == "recognition" {
        ghostIntroductionMatch = state.matchNumber
      }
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
    if socketAuthorized, let active = reactionPlayer?.active, reactionArmedToken != active.token,
      !reactionStarting, reactionPending == nil
    {
      if active.remoteCue == true, active.greenAt == nil {
        reactionArmedToken = active.token
        return
      }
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
  private struct ClockSample: Sendable {
    let rtt: Double
    let serverNow: Double
    let receivedAt: Double
  }
  private func sampleClock() async throws -> ClockSample? {
    let sentAt = ProcessInfo.processInfo.systemUptime
    let ack = try await socket.ask("clock:sync", [String: String]())
    let receivedAt = ProcessInfo.processInfo.systemUptime
    guard let serverNow = ack.serverNow else { return nil }
    return ClockSample(rtt: (receivedAt - sentAt) * 1000, serverNow: serverNow, receivedAt: receivedAt)
  }
  private func handleRoomRemoval(_ removedCode: String) {
    if removedCode == code {
      removedFromCurrentRoom = true
      stop()
      room = nil
      retainedResult = nil
    }
    removedRoomCode = removedCode
  }
  private func currentConnection(_ generation: UUID) -> Bool {
    !Task.isCancelled && connectionGeneration == generation
  }
  private func subscribe(generation: UUID) async {
    guard currentConnection(generation) else { return }
    do {
      async let watch = socket.ask("room:watch", ["code": code])
      let best = try await withThrowingTaskGroup(of: ClockSample?.self) { group in
        for _ in 0..<3 { group.addTask { try await self.sampleClock() } }
        var best: ClockSample?
        for try await sample in group {
          if let sample, sample.rtt < (best?.rtt ?? .infinity) { best = sample }
        }
        return best
      }
      let ack = try await watch
      guard currentConnection(generation) else { return }
      if let best {
        clock = ServerClock(serverMilliseconds: best.serverNow + best.rtt / 2, uptime: best.receivedAt)
        uncertainty = best.rtt / 2
      }
      guard clock != nil else {
        throw APIError(status: 0, message: "Could not synchronize the clock.")
      }
      guard ack.viewerId == playerID, let snapshot = ack.state else {
        throw APIError(status: 401, message: "Guest identity changed. Return home to sign in.")
      }
      socketAuthorized = true
      reconcile(snapshot)
      if let provisionalRoom { reconcile(provisionalRoom) }
      if let provisionalReceipt { receive(provisionalReceipt) }
      provisionalRoom = nil
      provisionalReceipt = nil
      LiveTiming.event("Initial room state applied")
      connection = "Connected"
      error = nil
      memorySentCount = 0
      scheduleMemoryBatch()
      await flushReaction()
      guard currentConnection(generation) else { return }
      await flushOdd()
      guard currentConnection(generation) else { return }
      await flushQuickMath()
      guard currentConnection(generation) else { return }
      await flushObjectMemory()
      guard currentConnection(generation) else { return }
      if pendingAnswer != nil, room?.round != nil { _ = await command(action: "submit") }
    } catch is CancellationError {
      // The socket closed for a reconnect; the next run resubscribes. Never show the raw error.
    } catch {
      if currentConnection(generation) {
        if let issue = error as? APIError {
          if issue.code == RoomRemoval.errorCode {
            handleRoomRemoval(code)
            return
          }
          if [401, 403, 404, 409, 410].contains(issue.status) { watchIssue = issue }
        }
        self.error = error.localizedDescription
        socket.close()
      }
    }
  }
  func run() async {
    guard !Task.isCancelled, !removedFromCurrentRoom else { return }
    accessIssue = nil
    let generation = UUID()
    runGeneration = generation
    endConnection()
    defer { if runGeneration == generation { stop() } }
    var delay = 1
    var mustRestore = false
    var retriedCredential = false
    var mustRejoin = false
    var retriedJoin = false
    while !Task.isCancelled && runGeneration == generation {
      connection = room == nil ? "Connecting…" : "Reconnecting…"
      do {
        socketAuthorized = false
        watchIssue = nil
        provisionalRoom = nil
        provisionalReceipt = nil
        if mustRestore || mustRejoin {
          let profile = try await api.restoreGuest()
          guard !Task.isCancelled, runGeneration == generation else { return }
          guard profile.id == playerID else {
            throw APIError(status: 401, message: "Guest identity changed. Return home to sign in.")
          }
          mustRestore = false
        }
        if mustRejoin {
          let state = try await api.joinLiveRoom(code: code)
          guard !Task.isCancelled, runGeneration == generation else { return }
          reconcile(state)
          mustRejoin = false
        }
        do {
          LiveTiming.event("Room credential lookup")
          let credential = try await loadCredential()
          guard !Task.isCancelled, runGeneration == generation else { return }
          if let runSocket {
            try await runSocket(api.baseURL, credential)
          } else {
            try await socket.run(baseURL: api.baseURL, credential: credential,
              experienceVersion: solo ? LiveExperience.solo : LiveExperience.current) {
              self.runGeneration == generation
            }
          }
          guard !Task.isCancelled, runGeneration == generation else { return }
          if let watchIssue { throw watchIssue }
        } catch {
          guard !Task.isCancelled, runGeneration == generation else { return }
          let problem = watchIssue ?? (error as? APIError)
          if socketAuthorized {
            delay = 1
            retriedCredential = false
            retriedJoin = false
          }
          endConnection()
          if problem?.code == "room_membership_required", !solo, !retriedJoin {
            retriedJoin = true
            mustRejoin = true
            continue
          }
          if problem?.status == 401, !retriedCredential {
            retriedCredential = true
            mustRestore = true
            continue
          }
          if let problem { throw problem }
          throw error
        }
      } catch let problem as APIError where [401, 403, 404, 409, 410].contains(problem.status) {
        guard !Task.isCancelled, runGeneration == generation else { return }
        if problem.code == RoomRemoval.errorCode {
          handleRoomRemoval(code)
          return
        }
        self.error = problem.message
        accessIssue = problem
        break
      } catch {
        guard !Task.isCancelled, runGeneration == generation else { return }
        self.error = "Connection interrupted. Trying to reconnect…"
      }
      guard runGeneration == generation else { return }
      connection = "Reconnecting…"
      interruptReaction()
      if socketAuthorized {
        delay = 1
        retriedCredential = false
        retriedJoin = false
      }
      endConnection()
      guard !Task.isCancelled else { break }
      try? await Task.sleep(for: .seconds(delay))
      delay = min(delay * 2, 8)
    }
  }
  func stop() {
    runGeneration = UUID()
    endConnection()
    interruptReaction()
    connection = "Offline"
  }
  private func endConnection() {
    connectionGeneration = UUID()
    socketAuthorized = false
    handshake?.cancel()
    handshake = nil
    socket.close()
  }
  func reconcileObjectMemory(_ update: ObjectMemoryUpdate) {
    guard var state = room, state.code == update.code, state.isObjectMemory,
      state.status == "running", state.matchNumber == update.matchNumber,
      state.objectMemory?.stageStartedAt == update.objectMemory.stageStartedAt,
      state.objectMemory?.level == update.objectMemory.level
    else { return }
    state.revision = update.revision
    state.serverNow = update.serverNow
    state.objectMemory = update.objectMemory
    reconcile(state)
  }

  func selectObjectMemory(seen: Bool, level: Int, index: Int) {
    guard objectMemoryPending == nil, connected, let room, room.status == "running",
      let game = room.objectMemory, game.phase == "recognition", game.level == level,
      let match = room.matchNumber, let turn = game.you?.turn, turn.index == index,
      let clock, clock.milliseconds() < turn.deadline
    else { return }
    objectMemoryPending = ObjectMemoryCommand(matchNumber: match, level: level, index: index, seen: seen)
    Task { await flushObjectMemory() }
  }

  private func flushObjectMemory() async {
    guard connected, let command = objectMemoryPending else { return }
    let connection = connectionGeneration
    struct Envelope: Encodable {
      let code: String
      let command: ObjectMemoryCommand
    }
    do {
      let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
      guard currentConnection(connection) else { return }
      if let update = ack.objectMemoryUpdate { reconcileObjectMemory(update) }
      if let state = ack.state { reconcile(state) }
    } catch {
      guard currentConnection(connection), objectMemoryPending == command else { return }
      if let issue = error as? APIError, [400, 403, 409, 429].contains(issue.status) {
        let state = try? await api.liveRoom(code: code, solo: solo)
        guard currentConnection(connection) else { return }
        if let state { reconcile(state) }
        if objectMemoryPending == command { objectMemoryPending = nil }
      } else {
        socket.close()
      }
    }
  }

  func reconcileQuickMath(_ update: QuickMathUpdate) {
    guard var state = room, state.isQuickMath, state.status == "running",
      state.matchNumber == update.matchNumber, state.quickMath?.startsAt == update.quickMath.startsAt
    else { return }
    guard state.code == update.code else { return }
    state.revision = update.revision
    state.serverNow = update.serverNow
    state.quickMath = update.quickMath
    reconcile(state)
  }

  func selectQuickMath(_ option: Int, questionIndex: Int) {
    guard quickMathPending == nil, connected, let room, let clock, let game = room.quickMath,
      let match = room.matchNumber, let turn = game.you, turn.question?.index == questionIndex,
      turn.index == questionIndex, (0..<4).contains(option), room.status == "running",
      clock.milliseconds() < game.endsAt, clock.milliseconds() >= game.startsAt
    else { return }
    quickMathPending = QuickMathCommand(matchNumber: match, questionIndex: questionIndex, option: option)
    Task { await flushQuickMath() }
  }

  private func flushQuickMath() async {
    guard connected, let command = quickMathPending else { return }
    let connection = connectionGeneration
    struct Envelope: Encodable {
      let code: String
      let command: QuickMathCommand
    }
    do {
      let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
      guard currentConnection(connection) else { return }
      if let update = ack.quickMathUpdate { reconcileQuickMath(update) }
      if let state = ack.state { reconcile(state) }
    } catch {
      guard currentConnection(connection), quickMathPending == command else { return }
      if let issue = error as? APIError, [400, 403, 409, 429].contains(issue.status) {
        quickMathPending = nil
        if let state = try? await api.liveRoom(code: code, solo: solo), currentConnection(connection) { reconcile(state) }
      } else {
        // Retry the same index after the existing room watch restores the authoritative turn.
        socket.close()
      }
    }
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
    expectFeedback("odd-one-out", turn: game.round)
    oddPending = OddCommand(matchNumber: room?.matchNumber, round: game.round, tile: tile, submissionId: UUID().uuidString)
    if let data = try? JSONEncoder().encode(oddPending) {
      UserDefaults.standard.set(data, forKey: oddKey)
    }
    Task { await flushOdd() }
  }
  func flushOdd() async {
    guard let command = oddPending, !oddSending else { return }
    let generation = gameGeneration
    let connection = connectionGeneration
    oddSending = true
    defer { if generation == gameGeneration { oddSending = false } }
    do {
      let state = try await api.oddCommand(code: code, command: command, solo: solo)
      guard generation == gameGeneration, currentConnection(connection) else { return }
      reconcile(state)
      error = nil
    } catch {
      if generation == gameGeneration, currentConnection(connection) {
        self.error = "Answer locked on this device. Reconnect or tap Retry Saving."
      }
    }
  }
  func beginReaction() async {
    guard connected, !reactionStarting, !reactionSending, reactionPending == nil,
      room?.status == "running", let p = reactionPlayer,
      p.active == nil, p.completedAttempts < 5, let clock,
      clock.milliseconds() >= (p.nextAt ?? 0)
    else { return }
    let generation = gameGeneration
    let connection = connectionGeneration
    reactionStarting = true
    defer { if generation == gameGeneration { reactionStarting = false } }
    do {
      let state = try await api.reactionCommand(
        code: code,
        command: ReactionCommand(matchNumber: room?.matchNumber, action: "reaction-start", attempt: p.completedAttempts + 1),
        solo: solo)
      guard generation == gameGeneration, currentConnection(connection) else { return }
      if connected, reactionPending == nil {
        reactionArmedToken =
          state.reaction?.players.first { $0.playerId == playerID }?.active?.token
      }
      reconcile(state)
      if !connected { interruptReaction() }
      error = nil
    } catch {
      guard generation == gameGeneration, currentConnection(connection) else { return }
      self.error = error.localizedDescription
      // A lost start acknowledgement is resolved from its persisted authorization.
      let state = try? await api.joinLiveRoom(code: code)
      guard generation == gameGeneration, currentConnection(connection) else { return }
      if let state { reconcile(state) }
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
    if outcome == "early" { SoundEffects.shared.incorrect() }
  }
  func interruptReaction() {
    reactionArmedToken = nil
    if reactionPlayer?.active != nil, reactionPending == nil {
      submitReaction(outcome: "interrupted", milliseconds: nil)
    }
  }
  func flushReaction() async {
    guard let command = reactionPending, !reactionSending else { return }
    let generation = gameGeneration
    let connection = connectionGeneration
    reactionSending = true
    defer { if generation == gameGeneration { reactionSending = false } }
    do {
      let state = try await api.reactionCommand(code: code, command: command, solo: solo)
      guard generation == gameGeneration, currentConnection(connection) else { return }
      reconcile(state)
      error = nil
    } catch {
      if generation == gameGeneration, currentConnection(connection) {
        self.error = "Your result is saved on this device. Reconnect or tap Retry Saving."
      }
    }
  }
  func submitNumber() async {
    guard !numberSubmitting, connected, let p = numberPlayer, let clock,
      p.canSubmit(at: clock.milliseconds(), endsAt: room?.numberMemory?.endsAt,
        visibleUntil: numberVisibleUntil(p)),
      !numberDraft.isEmpty
    else { return }
    let generation = gameGeneration
    let connection = connectionGeneration
    numberSubmitting = true
    defer { if generation == gameGeneration { numberSubmitting = false } }
    // An uncertain response retries the exact same command, including its answer and UUID.
    let command =
      pendingNumberCommand
      ?? NumberMemoryCommand(
        matchNumber: room?.matchNumber, level: p.level, answer: numberDraft, submissionId: numberSubmissionID.uuidString)
    if pendingNumberCommand == nil { expectFeedback("number-memory", turn: p.level) }
    pendingNumberCommand = command
    struct Envelope: Encodable {
      let code: String
      let command: NumberMemoryCommand
    }
    do {
      let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
      guard generation == gameGeneration, currentConnection(connection) else { return }
      if let state = ack.state { reconcile(state) }
      if numberPlayer?.phase == "cleared" || numberPlayer?.phase == "finished" {
        pendingNumberCommand = nil
      }
      error = nil
    } catch is CancellationError {
      // Reconnecting; the pending command is kept and flushed after resubscribing.
    } catch {
      guard generation == gameGeneration, currentConnection(connection) else { return }
      self.error = error.localizedDescription
      if let problem = error as? APIError, problem.status == 401 { socket.close() }
    }
  }

  private func numberTurnKey(_ p: NumberMemoryPlayer, match: Int?) -> String {
    "\(match ?? 0):\(p.level):\(p.startsAt)"
  }

  private func recordNumberPresentation(_ state: LiveSnapshot) {
    guard let clock, let p = state.numberMemory?.players.first(where: { $0.playerId == playerID }),
      p.deliveryAllowanceMs != nil, p.phase == "display", p.number != nil
    else { return }
    let turn = numberTurnKey(p, match: state.matchNumber)
    guard numberPresentation?.turn != turn else { return }
    if let data = UserDefaults.standard.data(forKey: numberPresentationKey),
      let saved = try? JSONDecoder().decode(NumberPresentation.self, from: data), saved.turn == turn
    {
      numberPresentation = saved
      return
    }
    let presentation = NumberPresentation(turn: turn, until: p.presentationDeadline(receivedAt: clock.milliseconds()))
    numberPresentation = presentation
    if let data = try? JSONEncoder().encode(presentation) {
      UserDefaults.standard.set(data, forKey: numberPresentationKey)
    }
  }

  func numberVisibleUntil(_ p: NumberMemoryPlayer) -> Double {
    guard let allowance = p.deliveryAllowanceMs else { return p.displayUntil }
    if let presentation = numberPresentation,
      presentation.turn == numberTurnKey(p, match: room?.matchNumber)
    {
      return presentation.until
    }
    return p.displayUntil - allowance
  }

  func memoryTilePending(_ tile: Int) -> Bool {
    guard let p = memoryPlayer else { return false }
    return memoryPending.contains("\(p.turnID).\(tile)")
  }
  func memorySelection(tile: Int) {
    guard connected, let p = memoryPlayer, let clock else { return }
    let now = clock.milliseconds()
    guard p.canSelect(tile, at: now, ghost: room?.ghostPoints(for: playerID) != nil),
      room?.memory?.endsAt.map({ now < $0 }) ?? true,
      room?.memory?.deadline.map({ now < $0 }) ?? true
    else { return }

    let key = "\(p.turnID).\(tile)"
    guard memoryPending.insert(key).inserted else { return }
    LiveTiming.event("Visual Memory tap queued")
    if room?.memory?.quickTransitions == true {
      memoryTiles.append(tile)
      scheduleMemoryBatch()
    } else {
      let command = MemoryCommand(matchNumber: room?.matchNumber, action: "memory-tap",
        level: p.level, attempt: p.attempt, tile: tile)
      let scope = memoryScope
      Task {
        await sendMemory(command, scope: scope)
        if scope == memoryScope { memoryPending.remove(key) }
      }
    }
  }

  private func resetMemoryQueue() {
    memoryBatchTask?.cancel()
    memoryBatchTask = nil
    memoryScope = UUID()
    memoryBatches.removeAll()
    memoryTiles.removeAll()
    memorySentCount = 0
    memoryPending.removeAll()
  }

  private func scheduleMemoryBatch() {
    guard memoryBatchTask == nil, connected, memoryBatches.count < 4,
      memorySentCount < memoryTiles.count else { return }
    let scope = memoryScope
    memoryBatchTask = Task {
      // Coalesce taps during the same short burst, without waiting for an ACK.
      let measuredRTT = (uncertainty ?? 0) * 2
      // Coalesce more on slower links so a rapid burst can stay within the four outstanding requests.
      let wait = (room?.experienceVersion ?? 0) >= LiveExperience.progression
        ? min(30, max(8, ceil(measuredRTT / 6))) : 35
      do { try await Task.sleep(for: .milliseconds(wait)) } catch { return }
      guard scope == memoryScope else { return }
      memoryBatchTask = nil
      guard connected, let p = memoryPlayer else { return }
      LiveTiming.event("Visual Memory batch ready")
      let batch = UUID()
      memoryBatches.insert(batch)
      memorySentCount = memoryTiles.count
      let command = MemoryCommand(matchNumber: room?.matchNumber, action: "memory-taps",
        level: p.level, attempt: p.attempt, tiles: memoryTiles)
      await sendMemory(command, scope: scope)
      if scope == memoryScope {
        memoryBatches.remove(batch)
        scheduleMemoryBatch()
      }
    }
  }

  private func sendMemory(_ command: MemoryCommand, scope: UUID) async {
    let connection = connectionGeneration
    struct Envelope: Encodable {
      let code: String
      let command: MemoryCommand
    }
    do {
      let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
      guard scope == memoryScope, currentConnection(connection) else { return }
      if let update = ack.memoryUpdate { reconcileMemory(update) }
      if let state = ack.state {
        reconcile(state)
        // The estimated device clock can reach recall slightly before the server.
        if scope == memoryScope, command.tiles != nil,
          let player = state.memory?.players.first(where: { $0.playerId == playerID }),
          ["prepare", "display"].contains(player.phase)
        {
          memorySentCount = 0
        }
      }
      LiveTiming.event("Visual Memory receipt applied")
    } catch {
      guard scope == memoryScope, currentConnection(connection), !(error is CancellationError) else { return }
      self.error = error.localizedDescription
      if let problem = error as? APIError, [400, 403, 409].contains(problem.status) {
        resetMemoryQueue()
      } else {
        // Reconnect and retry the same prefix. Committed tiles are idempotent.
        socket.close()
      }
    }
  }
  func kickPlayer(_ targetId: String, matchNumber: Int) async throws {
    guard connected, !busy, let room, room.status == "lobby", room.canKickPlayers == true,
      room.hostId == playerID, playerID != targetId, room.matchNumber == matchNumber
    else { throw APIError(status: 409, message: "You can only remove players from your current lobby.") }
    guard await command(action: "kick-player", targetId: targetId, expectedMatchNumber: matchNumber) else {
      throw APIError(status: 409, message: error ?? "The player couldn’t be removed. Try again.")
    }
  }
  func command(
    action: String, ready: Bool? = nil, format: String? = nil, level: Int? = nil,
    roundCount: Int? = nil, mode: String? = nil, turn: String? = nil,
    targetId: String? = nil, expectedMatchNumber: Int? = nil
  ) async -> Bool {
    guard !busy, connected else { return false }
    let generation = gameGeneration
    let connection = connectionGeneration
    busy = true
    defer { if generation == gameGeneration { busy = false } }
    struct Command: Encodable {
      let action: String
      var matchNumber: Int?
      var format: String?
      var mode: String?
      var turn: String?
      var targetId: String?
      var level: Int?
      var ready: Bool?
      var round: Int?
      var roundCount: Int?
      var answer: Int?
      var submissionId: String?
    }
    struct Envelope: Encodable {
      let code: String
      let command: Command
    }
    var command = Command(action: action, matchNumber: expectedMatchNumber ?? room?.matchNumber,
      format: format, mode: mode, turn: turn, targetId: targetId, level: level, ready: ready, roundCount: roundCount)
    if action == "submit" {
      command.round = room?.round?.number
      if pendingAnswer == nil {
        if let turn = command.round { expectFeedback("counting-boxes", turn: turn) }
        pendingAnswer = count
      }
      command.answer = pendingAnswer
      command.submissionId = submissionID.uuidString
      saveDraft()
    }
    do {
      let ack = try await socket.ask("room:command", Envelope(code: code, command: command))
      guard generation == gameGeneration, currentConnection(connection) else { return false }
      if let state = ack.state { reconcile(state) }
      if generation == gameGeneration { error = nil }
      return true
    } catch is CancellationError {
      // Reconnecting; the draft answer and submission UUID are kept for the resubscribe flush.
      return false
    } catch {
      guard generation == gameGeneration, currentConnection(connection) else { return false }
      self.error = error.localizedDescription
      if let problem = error as? APIError {
        if problem.code == RoomRemoval.errorCode { handleRoomRemoval(code) }
        // Refresh through the existing HTTP session endpoint; keep the same guest and submission UUID.
        if problem.status == 401 { socket.close() }
      }
      return false
    }
  }
}

@MainActor extension LiveRoomModel {
  var canShowReplayAction: Bool {
    guard let room else { return false }
    if room.archived == true { return room.rematchCode != nil }
    if room.isUnified {
      return room.hostId == playerID && room.players.contains {
        $0.id == playerID && (!$0.forfeited || (room.experienceVersion ?? 0) >= 6) && $0.departed != true
      }
    }
    return true
  }
  var replayTitle: String {
    if retainedResult != nil { return "Return to Room" }
    guard let room else { return "Rematch" }
    if room.archived == true { return "Return to Room" }
    if room.isUnified && room.archived != true {
      return room.hostId == playerID ? "Play Again" : "Waiting for host…"
    }
    return room.mode == "solo" ? "Play Again" : "Rematch"
  }
  var canReplay: Bool {
    if retainedResult != nil { return connected && !busy }
    return connected && !busy && canShowReplayAction
  }
  func replay(app: AppModel) async {
    if retainedResult != nil { retainedResult=nil; oddShowingResults=false; return }
    guard await command(action: "rematch") else { return }
    if room?.status == "lobby" { return }
    guard let code = room?.rematchCode else { return }
    if room?.mode == "solo" {
      app.path = [.liveRoom(code, solo: true)]
      return
    }
    let connection = connectionGeneration
    do {
      _ = try await api.joinLiveRoom(code: code)
      guard currentConnection(connection) else { return }
      app.path = [.liveRoom(code)]
    } catch {
      if currentConnection(connection) { self.error = error.localizedDescription }
    }
  }

  func leave() async -> Bool {
    guard !busy, let room else { return false }
    let generation = runGeneration
    busy = true
    defer { busy = false }
    do {
      do {
        try await api.leaveRoom(room)
      } catch let issue as APIError where issue.status == 409 {
        // The host may have started the next match while Leave was being confirmed.
        let current = try await api.liveRoom(code: code, solo: solo)
        try await api.leaveRoom(current)
      }
      return true
    } catch {
      if !Task.isCancelled, runGeneration == generation { self.error = error.localizedDescription }
      return false
    }
  }
}
