import Foundation
import Observation

enum AppRoute: Hashable {
  case gameModes(BattleGame)
  case selectedLiveMenu(String)
  case chooseGame(PlayIntent)
  case history
  case oddOneOut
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
  case liveRoom(String)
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
  var selectedTab: BrainBattleTab = .home
  var extraActivities: [BattleActivity] = []
  var gameActivityIssue: String?
  var recent: [RecentMatch] = []
  var homeHistory = HomeHistory.empty
  var homeRefreshing = false
  var homeHistoryIssue: String?
  var loading = true
  var busy = false
  var needsOnboarding = true
  private(set) var deletionPending = false
  private(set) var deletingAccount = false
  private(set) var deletionFinished = false
  private(set) var deletionMessage: String?
  var error: String?
  var pendingInvitation: String?
  var pendingLiveCode: String?
  var path: [AppRoute] = [] {
    didSet {
      if case .liveRoom(let code) = path.last {
        UserDefaults.standard.set(code, forKey: activeLiveKey)
      } else {
        UserDefaults.standard.removeObject(forKey: activeLiveKey)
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
  var savedFriendsRoomKey: String {
    "liveRoom.\(configuration.apiURL.absoluteString).\(profile?.id ?? "")"
  }
  func rememberRoom(_ room: LiveSnapshot) {
    UserDefaults.standard.set(room.code,forKey:savedFriendsRoomKey)
    resumableRoom = ["lobby","running"].contains(room.status) && room.mode != "solo"
      && room.players.contains(where:{$0.id == profile?.id && !$0.forfeited}) ? room : nil
  }
  func refreshActiveRoom() async {
    guard !deletionPending, let playerID = profile?.id else { return }
    guard let code = UserDefaults.standard.string(forKey:savedFriendsRoomKey),LiveRoomCode.parse(code) != nil else {resumableRoom=nil;return}
    do {
      let room = try await APIClient(baseURL: configuration.apiURL).liveRoom(code: code)
      if profile?.id == playerID, !deletionPending { rememberRoom(room) }
    }
    catch {
      if profile?.id == playerID, !deletionPending,
        let issue=error as? APIError,[403,404,410].contains(issue.status) {
        resumableRoom=nil;UserDefaults.standard.removeObject(forKey:savedFriendsRoomKey)
      }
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
    guard loading else { return }
    defer { loading = false }
    do {
      if let pending = try await deletionAPI.pendingDeletion() {
        deletionPending = true
        await finishDeletion(pending)
        return
      }
      guard try await deletionAPI.hasGuestSession() else {
        needsOnboarding = true
        error = nil
        return
      }
      needsOnboarding = !UserDefaults.standard.bool(forKey: onboardingKey)
      profile = try await api.session()
      recent = try await api.recentMatches()
      error = nil
      if !needsOnboarding {
        if let code = pendingLiveCode {
          acceptLiveInvitation(code)
        } else if let token = pendingInvitation {
          path = [.invitation(token)]
          pendingInvitation = nil
        } else if let code = UserDefaults.standard.string(forKey: activeLiveKey),
          LiveRoomCode.parse(code) != nil
        {
          path = [.liveRoom(code)]
        }
      }
    } catch { self.error = error.localizedDescription }
  }
  func onboard(name: String) async {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !busy, !deletionPending, (2...24).contains(trimmed.count) else { return }
    busy = true
    defer { busy = false }
    do {
      if profile == nil { profile = try await api.session() }
      profile = try await api.rename(trimmed)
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
    } catch { self.error = error.localizedDescription }
  }
  func requestAccountDeletion() async {
    guard !deletingAccount, !deletionPending, let id = profile?.id else { return }
    deletingAccount = true
    deletionMessage = nil
    defer { deletingAccount = false }
    do {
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
    for key in [onboardingKey, lastMatchKey, "activeLive.\(scope)", "liveRoom.\(scope)"] {
      defaults.removeObject(forKey: key)
    }
    dismissalPreferences.removeObject(forKey: "dismissedBattles.\(scope)")
    path = []
    profile = nil
    pendingInvitation = nil
    pendingLiveCode = nil
    resumableRoom = nil
    homeHistory = .empty
    recent = []
    extraActivities = []
    homeHistoryIssue = nil
    gameActivityIssue = nil
    error = nil
    selectedTab = .home
    needsOnboarding = true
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
    defer { homeRefreshing = false }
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
      homeHistoryIssue = "Your battles couldn’t be refreshed. Pull down to try again."
      self.error = error.localizedDescription
    }
    await refreshGameActivity()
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
    Task {
      do {
        let client = APIClient(baseURL: configuration.apiURL)
        let room = try await client.joinLiveRoom(code: code)
        guard !deletionPending, profile?.id == playerID else { return }
        pendingLiveCode = nil
        UserDefaults.standard.set(
          room.code, forKey: "liveRoom.\(configuration.apiURL.absoluteString).\(profile?.id ?? "")")
        path = [.liveRoom(room.code)]
      } catch { self.error = error.localizedDescription }
    }
  }
  func openInvitation(_ input: String) {
    guard !deletionPending else { return }
    if let code = LiveRoomCode.parse(input) {
      pendingLiveCode = code
      if profile != nil && !needsOnboarding { acceptLiveInvitation(code) }
      return
    }
    guard let token = InvitationLink.token(from: input, webOrigin: configuration.webURL) else {
      error = "Paste the 48-character challenge code, or a Brain Battle invitation."
      return
    }
    if profile == nil || needsOnboarding {
      pendingInvitation = token
    } else {
      path.append(.invitation(token))
    }
  }
  #if DEBUG
    func configure(apiOrigin: String, webOrigin: String) async -> Bool {
      guard !deletionPending else { return false }
      guard let apiURL = AppConfiguration.validOrigin(apiOrigin),
        let webURL = AppConfiguration.validOrigin(webOrigin)
      else {
        error = "Enter complete server origins, for example http://192.168.1.20:4000."
        return false
      }
      path = []
      profile = nil
      extraActivities = []
      gameActivityIssue = nil
      recent = []
      homeHistory = .empty
      homeHistoryIssue = nil
      pendingInvitation = nil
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
