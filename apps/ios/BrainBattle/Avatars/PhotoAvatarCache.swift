import CryptoKit
import Foundation

struct PhotoAvatarStatus: Decodable, Sendable {
  let enabled: Bool
  let approved: Bool
  let pending: Bool
  let rejected: Bool
}

struct PhotoAvatarContext: Hashable, Sendable {
  let kind: String
  let id: String
}

enum PhotoAvatarReply: Sendable {
  case image(Data, String), unchanged, missing
}

extension Notification.Name {
  static let photoAvatarChanged = Notification.Name("brainBattle.photoAvatarChanged")
}

actor PhotoAvatarCache {
  static let shared = PhotoAvatarCache()

  private struct Entry: Codable {
    let image: Data
    let etag: String
  }

  private let directory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("BrainBattle-AvatarCache-v1", isDirectory: true)
  private let memory = NSCache<NSString, NSData>()
  private var tags: [String: String] = [:]
  private var flights: [String: (id: UUID, task: Task<Data?, Never>)] = [:]

  init() {
    memory.countLimit = 64
    memory.totalCostLimit = 4 * 1024 * 1024
  }

  func image(origin: URL, viewer: String, owner: String, context: PhotoAvatarContext?) async -> Data? {
    let source = [origin.absoluteString, viewer, owner, context?.kind, context?.id].compactMap { $0 }.joined(separator: "|")
    let key = SHA256.hash(data: Data(source.utf8)).map { String(format: "%02x", $0) }.joined()
    if let existing = flights[key] { return await existing.task.value }
    let id = UUID()
    let task = Task { await fetch(key, origin: origin, owner: owner, context: context, id: id) }
    flights[key] = (id, task)
    let result = await task.value
    if flights[key]?.id == id { flights.removeValue(forKey: key) }
    return result
  }

  private func fetch(_ key: String, origin: URL, owner: String, context: PhotoAvatarContext?, id: UUID) async -> Data? {
    let url = directory.appendingPathComponent(key)
    var cached: Entry?
    if let bytes = memory.object(forKey: key as NSString), let tag = tags[key] {
      cached = Entry(image: bytes as Data, etag: tag)
    } else if let data = try? Data(contentsOf: url), data.count <= 70 * 1024 {
      cached = try? PropertyListDecoder().decode(Entry.self, from: data)
    }
    do {
      let reply = try await APIClient(baseURL: origin).photoAvatar(owner: owner, context: context, etag: cached?.etag)
      guard flights[key]?.id == id, !Task.isCancelled else { return nil }
      switch reply {
      case .unchanged: return cached?.image
      case let .image(bytes, etag):
        store(Entry(image: bytes, etag: etag), key: key, url: url)
        return bytes
      case .missing: discard(key: key, url: url)
      }
    } catch let problem as APIError where [401, 403, 404, 409, 410].contains(problem.status) {
      if flights[key]?.id == id { discard(key: key, url: url) }
    } catch {
      // A failed revalidation uses the preset, including while offline.
    }
    return nil
  }

  private func discard(key: String, url: URL) {
    memory.removeObject(forKey: key as NSString)
    tags.removeValue(forKey: key)
    try? FileManager.default.removeItem(at: url)
  }

  private func store(_ entry: Entry, key: String, url: URL) {
    if tags.count >= 64, tags[key] == nil { tags.removeAll(); memory.removeAllObjects() }
    tags[key] = entry.etag
    memory.setObject(entry.image as NSData, forKey: key as NSString, cost: entry.image.count)
    let manager = FileManager.default
    do {
      try manager.createDirectory(at: directory, withIntermediateDirectories: true)
      var protectedDirectory = directory
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try protectedDirectory.setResourceValues(values)
      try PropertyListEncoder().encode(entry).write(to: url, options: [.atomic, .completeFileProtection])
      let files = try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey])
      if files.count > 96 {
        let ordered = files.map { file in
          (file, (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast)
        }.sorted { $0.1 > $1.1 }
        for (file, _) in ordered.dropFirst(96) { try? manager.removeItem(at: file) }
      }
    } catch { /* The in-memory cache is sufficient when disk storage is unavailable. */ }
  }

  func purge() {
    for flight in flights.values { flight.task.cancel() }
    flights.removeAll()
    memory.removeAllObjects()
    tags.removeAll()
    try? FileManager.default.removeItem(at: directory)
  }
}
