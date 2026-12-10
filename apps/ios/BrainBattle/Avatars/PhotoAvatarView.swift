import SwiftUI
import UIKit

private struct PhotoAvatarContextKey: EnvironmentKey {
  static let defaultValue: PhotoAvatarContext? = nil
}

extension EnvironmentValues {
  var photoAvatarContext: PhotoAvatarContext? {
    get { self[PhotoAvatarContextKey.self] }
    set { self[PhotoAvatarContextKey.self] = newValue }
  }
}

struct PhotoAvatarView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.photoAvatarContext) private var inheritedContext
  let owner: String
  let context: PhotoAvatarContext?
  let preset: String
  @State private var photo: UIImage?
  @State private var revision = 0

  var body: some View {
    let viewer = app.profile?.id
    let origin = app.configuration.apiURL
    let access = owner == viewer ? nil : context ?? inheritedContext
    let authorisedContext = owner == viewer || access != nil
    ZStack {
      AvatarArtwork(id: preset)
      if let photo, scenePhase == .active {
        Image(uiImage: photo).resizable().scaledToFill()
          .clipShape(Circle()).accessibilityIdentifier("approvedPhotoAvatar")
      }
    }.clipped()
      .task(id: [origin.absoluteString, viewer, owner, access?.kind, access?.id, String(revision),
        scenePhase == .active && !app.deletionPending ? "visible" : nil]) {
        photo = nil
        guard let viewer, scenePhase == .active, !app.deletionPending, authorisedContext else { return }
        while !Task.isCancelled {
          let bytes = await PhotoAvatarCache.shared.image(origin: origin, viewer: viewer, owner: owner, context: access)
          guard !Task.isCancelled else { return }
          photo = bytes.flatMap { UIImage(data: $0) }
          do { try await Task.sleep(for: .seconds(60)) } catch { return }
        }
      }
      .onReceive(NotificationCenter.default.publisher(for: .photoAvatarChanged)) { _ in
        photo = nil
        revision += 1
      }
  }
}
