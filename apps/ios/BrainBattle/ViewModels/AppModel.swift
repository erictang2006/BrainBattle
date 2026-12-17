import Foundation
import Observation

enum AppRoute: Hashable {
  case gameModes(BattleGame)
  case selectedLiveMenu(String)
  case chooseGame(PlayIntent)
  case history
  case quickMath
  case objectMemory
  case oddOneOut
  case oddSoloSetup
  case mixedLiveMenu
  case oddLiveMenu
  case reactionTime
  case reactionLiveMenu
  case numberMemory
  case numberLiveMenu
  case visualMemory
  case memoryLiveMenu
  case joinRoom
  case liveMenu
  case liveRoom(String, solo: Bool = false)
  case match(String)
  case invitation(String)
}

@MainActor @Observable final class AppModel {
  private(set) var api: any BrainAPI
  private var deletionAPI: any GuestDeletionAPI
  private(set) var configuration: AppConfiguration
  var profile: PlayerProfile? {
    didSet { loadDismissedBattles() }
  }
  private let dismissalPreferences: UserDefaults
  private(set) var dismissedBattleIDs: Set<String> = []
  var resumableRoom: LiveSnapshot?
  private(set) var resumableSoloRoom: LiveSnapshot?
  var selectedTab: BrainBattleTab = .home
  var extraActivities: [BattleActivity] = []
  var boxesBestLevel: Int?
  var gameActivityIssue: String?
  var recent: [RecentMatch] = []
  var homeHistory = HomeHistory.empty
  var homeRefreshing = false
  var homeHistoryIssue: String?
  var loading = true
  private var connecting = false
  var busy = false
  var needsOnboarding = true
  var safetyNotice: String?
  var invitationIssue: String?
  private(set) var authIssue: String?
  private(set) var deletionPending = false
  private(set) var deletingAccount = false
  private(set) var deletionFinished = false
  private(set) var deletionMessage: String?
  var error: String?
  var pendingInvitation: String?
  var pendingLiveCode: String?
  var path: [AppRoute] = [] {
    didSet {
      if case .liveRoom(let code, _) = path.last {
        UserDefaults.standard.set(code, forKey: activeLiveKey)
        resumableSoloRoom = nil
      }
      if case .match(let id) = path.last {
        UserDefaults.standard.set(id, forKey: lastMatchKey)
      } else {
        UserDefaults.standard.removeObject(forKey: lastMatchKey)
      }
    }
  }
  private var activeLiveKey: String {
    "activeLive.\(configuration.apiURL.absoluteString).\(profile?.id ?? "")"
  }
  func forgetLastOpenRoom(code: String) {
    guard UserDefaults.standard.string(forKey: activeLiveKey) == code else { return }
    UserDefaults.standard.removeObject(forKey: activeLiveKey)
    resumableSoloRoom = nil
  }
  var savedFriendsRoomKey: String {
    "liveRoom.\(configuration.apiURL.absoluteString).\(profile?.id ?? "")"
  }
  func handleRoomRemoval(_ code: String) {
    forgetLastOpenRoom(code: code)
    if UserDefaults.standard.string(forKey: savedFriendsRoomKey) == code {
      UserDefaults.standard.removeObject(forKey: savedFriendsRoomKey)
    }
    if resumableRoom?.code == code { resumableRoom = nil }
    if pendingLiveCode == code { dismissInvitationIssue() }
    safetyNotice = RoomRemoval.message
    if path.isEmpty || path.contains(.liveRoom(code)) || path.contains(.liveRoom(code, solo: true)) {
      selectedTab = .home
      path = []
    }
  }
  func rememberRoom(_ room: LiveSnapshot) {
    guard room.archived != true, room.mode != "solo",
      room.players.contains(where: { $0.id == profile?.id && $0.departed != true }) else { return }
    UserDefaults.standard.set(room.code,forKey:savedFriendsRoomKey)
    let canReturn = ["lobby","running"].contains(room.status)
      || ((room.experienceVersion ?? 0) >= 6 && room.status == "completed")
    resumableRoom = canReturn
      && room.players.contains(where:{$0.id == profile?.id && !$0.forfeited}) ? room : nil
  }
  func refreshActiveRoom() async {
    guard !deletionPending, let playerID = profile?.id else { return }
    let origin = configuration.apiURL
    let key = savedFriendsRoomKey
    guard let code = UserDefaults.standard.string(forKey: key), LiveRoomCode.parse(code) != nil else {
      resumableRoom = nil
      return
    }
    do {
      let room = try await APIClient(baseURL: origin).liveRoom(code: code)
      if origin == configuration.apiURL, profile?.id == playerID, !deletionPending, authIssue == nil,
        UserDefaults.standard.string(forKey: key) == code {
        rememberRoom(room)
      }
    } catch let issue as APIError where [403, 404, 409, 410].contains(issue.status) {
      guard origin == configuration.apiURL, profile?.id == playerID, !deletionPending,
        UserDefaults.standard.string(forKey: key) == code else { return }
      if issue.code == RoomRemoval.errorCode {
        handleRoomRemoval(code)
        return
      }
      resumableRoom = nil
      UserDefaults.standard.removeObject(forKey: key)
    } catch {
      // Leave the saved room available for another refresh after a network interruption.
    }
  }
  private var lastMatchKey: String { "lastMatch.\(configuration.apiURL.absoluteString)" }
  private var onboardingKey: String { "onboarded.\(configuration.apiURL.absoluteString)" }

  init(
    configuration: AppConfiguration = .current, api: (any BrainAPI)? = nil,
    dismissalPreferences: UserDefaults = .standard,
    deletionAPI: (any GuestDeletionAPI)? = nil
  ) {
    self.configuration = configuration
    let client = APIClient(baseURL: configuration.apiURL)
    self.api = api ?? client
    self.deletionAPI = deletionAPI ?? client
    self.dismissalPreferences = dismissalPreferences
  }
  var visibleOpenBattles: [HomeBattle] {
    (homeHistory.otherPlayable + homeHistory.waiting).filter { !dismissedBattleIDs.contains($0.id) }
  }
  var visiblePendingBattles: [HomeBattle] {
    homeHistory.pending.filter { !dismissedBattleIDs.contains($0.id) }
  }
  private var dismissalKey: String? {
    profile.map { "dismissedBattles.\(configuration.apiURL.absoluteString).\($0.id)" }
  }
  private func loadDismissedBattles() {
    dismissedBattleIDs = Set(
      dismissalKey.flatMap { dismissalPreferences.stringArray(forKey: $0) } ?? [])
  }
  func dismissBattle(id: String) {
    guard let key = dismissalKey,
      homeHistory.battles.contains(where: { $0.id == id && !$0.complete })
    else { return }
    dismissedBattleIDs.insert(id)
    dismissalPreferences.set(dismissedBattleIDs.sorted(), forKey: key)
  }
  func restoreBattle(id: String) {
    guard let key = dismissalKey else { return }
    dismissedBattleIDs.remove(id)
    dismissalPreferences.set(dismissedBattleIDs.sorted(), forKey: key)
  }
  func connect() async {
    guard loading, !connecting else { return }
    connecting = true
    LiveTiming.event("App guest restoration started")
    needsOnboarding = false
    defer {
      connecting = false
      loading = false
    }
    do {
      if let pending = try await deletionAPI.pendingDeletion() {
        deletionPending = true
        await finishDeletion(pending)
        return
      }
      guard try await deletionAPI.hasGuestSession() else {
        if UserDefaults.standard.bool(forKey: onboardingKey) {
          authIssue = "guest_terminal"
          error = "This device no longer has your guest credential."
        } else {
          needsOnboarding = true
          authIssue = nil
          error = nil
        }
        return
      }
      LiveTiming.event("App credential checked")
      let restored = try await api.restoreGuest()
      LiveTiming.event("App verified guest loaded")
      guard !Task.isCancelled else { return }
      profile = restored
      UserDefaults.standard.set(true, forKey: onboardingKey)
      authIssue = nil
      error = nil
      loading = false
      // Open Home as soon as the guest is verified. History loads from Home.
      if let code = pendingLiveCode {
        acceptLiveInvitation(code)
      } else if let token = pendingInvitation {
        path = [.invitation(token)]
        pendingInvitation = nil
      }
    } catch {
      if !Task.isCancelled { showSessionError(error) }
    }
  }

  func refreshLastOpenRoom() async {
    guard !deletionPending, authIssue == nil, let playerID = profile?.id, path.isEmpty else { return }
    let origin = configuration.apiURL
    let key = activeLiveKey
    guard let client = api as? APIClient else { return }
    let saved = UserDefaults.standard.string(forKey: key)
    func stillCurrent() -> Bool {
      !Task.isCancelled && !deletionPending && authIssue == nil && origin == configuration.apiURL &&
        profile?.id == playerID && path.isEmpty && pendingLiveCode == nil && pendingInvitation == nil &&
        UserDefaults.standard.string(forKey: key) == saved
    }
    // Keep the local resume path (including older APIs and saved results). A
    // Friends code is validated independently and must not hide an active Solo.
    let local = saved.flatMap(LiveRoomCode.parse)
    if let code = local, code != UserDefaults.standard.string(forKey: savedFriendsRoomKey) {
      do {
        let state = try await client.liveRoom(code: code)
        guard stillCurrent() else { return }
        if state.code == code, state.archived != true,
          state.players.contains(where: { $0.id == playerID && !$0.forfeited && $0.departed != true })
        {
          if state.mode != "solo" {
            rememberRoom(state)
          } else if state.status == "running" ||
            ((state.isQuickMath || state.isObjectMemory) && state.status == "completed") {
            resumableSoloRoom = state
            return
          }
        }
      } catch let issue as APIError where [403, 404, 409, 410].contains(issue.status) {
        guard stillCurrent() else { return }
        if issue.code == RoomRemoval.errorCode { handleRoomRemoval(code); return }
      } catch { return }
      resumableSoloRoom = nil
    }
    do {
      let candidate = try await client.activeSolo().room
      guard stillCurrent() else { return }
      guard let candidate, let code = LiveRoomCode.parse(candidate.code), candidate.code == code else {
        resumableSoloRoom = nil
        if local != UserDefaults.standard.string(forKey: savedFriendsRoomKey) {
          UserDefaults.standard.removeObject(forKey: key)
        }
        return
      }
      // A summary is just a hint. The snapshot authorizes membership and
      // advances any deadlines that elapsed while the device was away.
      let room = try await client.liveRoom(code: code, solo: true)
      guard stillCurrent() else { return }
      guard room.code == code, room.mode == "solo", room.hostId == playerID,
        room.status == "running", room.archived != true, room.activeFormat == candidate.format,
        room.players.contains(where: { $0.id == playerID && !$0.forfeited && $0.departed != true })
      else { resumableSoloRoom = nil; return }
      resumableSoloRoom = room
    } catch let issue as APIError where [403, 404, 409, 410].contains(issue.status) {
      if stillCurrent() { resumableSoloRoom = nil }
    } catch {
      // A temporary interruption leaves the last validated snapshot available.
    }
  }

  func onboard(name: String) async {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !busy, !deletionPending, (2...24).contains(trimmed.count) else { return }
    busy = true
    defer { busy = false }
    do {
      if profile == nil { profile = try await api.createGuest(name: trimmed) }
      else { profile = try await api.rename(trimmed) }
      UserDefaults.standard.set(true, forKey: onboardingKey)
      needsOnboarding = false
      deletionFinished = false
      error = nil
      if let code = pendingLiveCode {
        acceptLiveInvitation(code)
      } else if let token = pendingInvitation {
        path = [.invitation(token)]
        pendingInvitation = nil
      }
    } catch { showSessionError(error) }
  }
  func requestAccountDeletion() async {
    guard !deletingAccount, !deletionPending else { return }
    deletingAccount = true
    deletionMessage = nil
    defer { deletingAccount = false }
    do {
      let id: String
      if let existing = profile?.id { id = existing }
      else if authIssue == "guest_restricted" {
        id = try await APIClient(baseURL: configuration.apiURL).accountIdentity()
      } else { return }
      let pending = PendingGuestDeletion(receipt: UUID(), playerID: id)
      // If the app closes after this write, launch resumes only the deletion.
      try await deletionAPI.recordDeletion(pending)
      deletionPending = true
      path = []
      await resolveDeletion(pending)
    } catch { deletionMessage = error.localizedDescription }
  }

  func retryAccountDeletion() async {
    guard deletionPending, !deletingAccount else { return }
    do {
      guard let pending = try await deletionAPI.pendingDeletion() else {
        deletionMessage = "The deletion reference could not be read. Please try again."
        return
      }
      await finishDeletion(pending)
    } catch { deletionMessage = error.localizedDescription }
  }

  private func finishDeletion(_ pending: PendingGuestDeletion) async {
    guard !deletingAccount else { return }
    deletingAccount = true
    defer { deletingAccount = false }
    await resolveDeletion(pending)
  }

  private func resolveDeletion(_ pending: PendingGuestDeletion) async {
    deletionMessage = nil
    do {
      guard try await deletionAPI.deleteAccount(receipt: pending.receipt) == .deleted else {
        deletionMessage = "Your account is locked while deletion finishes. Check again in a minute."
        return
      }
      try await deletionAPI.clearGuestSession()
      clearGuestData(playerID: pending.playerID)
      try await deletionAPI.clearDeletionRecord()
      deletionPending = false
      deletionFinished = true
      authIssue = nil
    } catch { deletionMessage = error.localizedDescription }
  }

  private func clearGuestData(playerID: String) {
    let origin = configuration.apiURL.absoluteString
    let scope = "\(origin).\(playerID)"
    let defaults = UserDefaults.standard
    for key in defaults.dictionaryRepresentation().keys where
      key.hasPrefix("countDraft.\(scope).") || key.hasPrefix("liveDraft.\(scope).")
    {
      defaults.removeObject(forKey: key)
    }
    for key in [onboardingKey, lastMatchKey, "pendingAllocation.\(configuration.apiURL.absoluteString)", "activeLive.\(scope)", "liveRoom.\(scope)"] {
      defaults.removeObject(forKey: key)
    }
    dismissalPreferences.removeObject(forKey: "dismissedBattles.\(scope)")
    path = []
    profile = nil
    safetyNotice = nil
    invitationIssue = nil
    pendingInvitation = nil
    pendingLiveCode = nil
    resumableRoom = nil
    resumableSoloRoom = nil
    homeHistory = .empty
    recent = []
    extraActivities = []
    boxesBestLevel = nil
    homeHistoryIssue = nil
    gameActivityIssue = nil
    error = nil
    selectedTab = .home
    needsOnboarding = true
  }
  func showSessionError(_ problem: Error) {
    if let networkError = problem as? URLError {
      error = switch networkError.code {
      case .notConnectedToInternet: "You’re offline. Connect to Wi-Fi or cellular data and try again."
      case .timedOut: "The game server is taking longer than expected. Try again in a moment."
      case .cannotFindHost, .cannotConnectToHost, .networkConnectionLost:
        "The game server couldn’t be reached. Check your connection and try again."
      default: networkError.localizedDescription
      }
    } else {
      error = problem.localizedDescription
    }
    if let apiError = problem as? APIError,
       ["guest_terminal", "guest_restricted"].contains(apiError.code ?? "") {
      authIssue = apiError.code
      path = []
    } else if let keychain = problem as? KeychainError, keychain.isCorrupted {
      authIssue = "guest_terminal"
    }
  }

  func startFreshAfterSessionLoss() async {
    guard authIssue == "guest_terminal", !deletionPending, !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try await deletionAPI.clearGuestSession()
      let origin = configuration.apiURL.absoluteString
      if let id = profile?.id { clearGuestData(playerID: id) }
      else {
        // The old identity might be unavailable. Remove account caches scoped to this API origin.
        let defaults = UserDefaults.standard
        for key in defaults.dictionaryRepresentation().keys where
          ["activeLive.", "liveRoom.", "countDraft.", "liveDraft.", "dismissedBattles."].contains(where: {
            key.hasPrefix("\($0)\(origin).")
          }) {
          defaults.removeObject(forKey: key)
        }
        clearGuestData(playerID: "")
      }
      authIssue = nil
    } catch { self.error = error.localizedDescription }
  }

  func create(mode: MatchMode, roundCount: Int = 5) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let match = try await api.createMatch(mode: mode, roundCount: roundCount)
      error = nil
      path.append(.match(match.id))
    } catch { self.error = error.localizedDescription }
  }
  func refreshHome() async {
    guard !homeRefreshing, !deletionPending, let playerID = profile?.id else { return }
    homeRefreshing = true
    LiveTiming.event("Home match history requested")
    defer {
      homeRefreshing = false
      LiveTiming.event("Home match history finished")
    }
    let currentAPI = api
    let origin = configuration.apiURL
    do {
      let summaries = try await currentAPI.recentMatches()
      var details: [String: HomeBattle] = [:]
      // Keep session refresh/rotation ordered rather than racing eight bearer requests.
      for summary in summaries {
        guard !Task.isCancelled else { return }
        if let match = try? await currentAPI.match(id: summary.id) {
          details[match.id] = HomeBattle(match)
        }
      }
      guard origin == configuration.apiURL, profile?.id == playerID, !deletionPending, !Task.isCancelled else { return }
      recent = summaries
      homeHistory = HomeHistory(battles: summaries.compactMap { details[$0.id] })
      homeHistoryIssue =
        details.count == summaries.count
        ? nil
        : "Some battles couldn’t be loaded. Pull down to try again."
      error = nil
    } catch {
      guard origin == configuration.apiURL, profile?.id == playerID, !deletionPending, !Task.isCancelled else { return }
      if let issue = error as? APIError, ["guest_terminal", "guest_restricted"].contains(issue.code ?? "") {
        showSessionError(issue)
      } else {
        homeHistoryIssue = "Match history couldn’t be refreshed. Pull down to try again."
      }
      return
    }
  }
  func rematch(id: String) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let match = try await api.rematch(id: id)
      error = nil
      path.append(.match(match.id))
    } catch { self.error = error.localizedDescription }
  }
  private func acceptLiveInvitation(_ code: String) {
    guard !deletionPending, let playerID = profile?.id else { return }
    let origin = configuration.apiURL
    Task {
      do {
        let client = APIClient(baseURL: origin)
        let room = try await client.joinLiveRoom(code: code)
        guard !deletionPending, authIssue == nil, profile?.id == playerID, origin == configuration.apiURL,
          pendingLiveCode == code else { return }
        pendingLiveCode = nil
        UserDefaults.standard.set(
          room.code, forKey: "liveRoom.\(configuration.apiURL.absoluteString).\(profile?.id ?? "")")
        invitationIssue = nil
        path = [.liveRoom(room.code)]
      } catch {
        guard !deletionPending, profile?.id == playerID, origin == configuration.apiURL,
          pendingLiveCode == code else { return }
        if let issue = error as? APIError, issue.code == RoomRemoval.errorCode {
          handleRoomRemoval(code)
        } else if let issue = error as? APIError, ["guest_terminal", "guest_restricted"].contains(issue.code ?? "") {
          showSessionError(issue)
        } else {
          invitationIssue = error.localizedDescription
        }
      }
    }
  }
  func retryInvitation() {
    if let code = pendingLiveCode { acceptLiveInvitation(code) }
  }
  func dismissInvitationIssue() {
    invitationIssue = nil
    pendingLiveCode = nil
  }
  func openInvitation(_ input: String) {
    guard !deletionPending else { return }
    if let code = LiveRoomCode.parse(input) {
      pendingInvitation = nil
      invitationIssue = nil
      pendingLiveCode = code
      if profile != nil && !needsOnboarding { acceptLiveInvitation(code) }
      return
    }
    guard let token = InvitationLink.token(from: input, webOrigin: configuration.webURL) else {
      let message = "This invitation isn’t valid. Check the room code or ask for a new link."
      if profile == nil { error = message }
      else { invitationIssue = message }
      return
    }
    pendingLiveCode = nil
    invitationIssue = nil
    if profile == nil || needsOnboarding {
      pendingInvitation = token
    } else {
      path.append(.invitation(token))
    }
  }
  #if DEBUG
    func configure(apiOrigin: String, webOrigin: String) async -> Bool {
      guard !deletionPending, !connecting else { return false }
      guard let apiURL = AppConfiguration.validOrigin(apiOrigin),
        let webURL = AppConfiguration.validOrigin(webOrigin)
      else {
        error = "Enter complete server origins, for example http://192.168.1.20:4000."
        return false
      }
      path = []
      profile = nil
      resumableRoom = nil
      resumableSoloRoom = nil
      extraActivities = []
      boxesBestLevel = nil
      gameActivityIssue = nil
      recent = []
      homeHistory = .empty
      homeHistoryIssue = nil
      pendingInvitation = nil
      invitationIssue = nil
      pendingLiveCode = nil
      UserDefaults.standard.set(apiOrigin, forKey: "debug.apiOrigin")
      UserDefaults.standard.set(webOrigin, forKey: "debug.webOrigin")
      configuration = AppConfiguration(apiURL: apiURL, webURL: webURL)
      let client = APIClient(baseURL: apiURL)
      api = client
      deletionAPI = client
      loading = true
      await connect()
      return error == nil
    }
  #endif
}
