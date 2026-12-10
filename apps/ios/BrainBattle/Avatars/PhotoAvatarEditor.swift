import AVFoundation
import ImageIO
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

@MainActor enum AvatarPhotoProcessing {
  static func preview(_ data: Data) -> UIImage? {
    guard data.count <= 24 * 1024 * 1024,
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      CGImageSourceGetCount(source) == 1,
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int,
      (1...16_000).contains(width), (1...16_000).contains(height), width * height <= 100_000_000,
      let pixels = CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 2048,
      ] as CFDictionary) else { return nil }
    return UIImage(cgImage: pixels)
  }

  static func preview(_ image: UIImage) -> UIImage {
    let scale = min(1, 2048 / max(1, max(image.size.width, image.size.height)))
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    return render(size: size) { image.draw(in: CGRect(origin: .zero, size: size)) }
  }

  static func frame(for image: CGSize, side: CGFloat, zoom: Double, x: Double, y: Double) -> CGRect {
    let scale = max(side / image.width, side / image.height) * zoom
    let width = image.width * scale
    let height = image.height * scale
    return CGRect(x: (side - width) / 2 + x * (width - side) / 2,
      y: (side - height) / 2 + y * (height - side) / 2, width: width, height: height)
  }

  static func jpeg(_ image: UIImage, zoom: Double, x: Double, y: Double) -> Data? {
    let size = CGSize(width: 256, height: 256)
    let square = render(size: size) {
      UIColor.white.setFill()
      UIRectFill(CGRect(origin: .zero, size: size))
      image.draw(in: frame(for: image.size, side: size.width, zoom: zoom, x: x, y: y))
    }
    for quality in [0.86, 0.77, 0.66, 0.54, 0.42] {
      if let data = square.jpegData(compressionQuality: quality), data.count <= 60 * 1024 { return data }
    }
    return nil
  }

  private static func render(size: CGSize, draw: () -> Void) -> UIImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in draw() }
  }
}

private struct PhotoDraft: Identifiable {
  let id = UUID()
  let image: UIImage
}

struct PhotoAvatarEditor: View {
  @Environment(AppModel.self) private var app
  var preset: String
  @Binding var status: PhotoAvatarStatus?
  @State private var selectedItem: PhotosPickerItem?
  @State private var draft: PhotoDraft?
  @State private var showCamera = false
  @State private var capturedPhoto: UIImage?
  @State private var cameraDenied = false
  @State private var confirmRemove = false
  @State private var busy = false
  @State private var problem: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let profile = app.profile {
        PlayerAvatar(name: profile.name, avatarId: preset, size: 96, photoOwner: profile.id)
          .frame(maxWidth: .infinity)
      }
      if let status {
        if status.pending {
          Text("Photo awaiting review. Your current avatar stays visible.").font(.subheadline)
          Button("Check Review Status") {
            Task { await refresh(); await notifyChanged() }
          }.disabled(busy)
        } else if status.rejected {
          Text("Your last photo was declined. You can choose a different photo.").font(.subheadline)
        }
        if status.enabled {
          Button("Take a Photo") { openCamera() }.disabled(busy || status.pending)
          PhotosPicker(selection: $selectedItem, matching: .images) {
            Text("Choose from Photos")
          }.disabled(busy || status.pending)
        }
        if status.approved || status.pending {
          Button("Remove Custom Photo", role: .destructive) { confirmRemove = true }.disabled(busy)
        }
      }
      if busy { ProgressView("Updating photo…") }
      if let problem { ErrorNotice(message: problem) }
    }
    .task { await refresh() }
    .onChange(of: selectedItem) { _, item in
      guard let item else { return }
      readPhoto(item)
    }
    .fullScreenCover(isPresented: $showCamera, onDismiss: {
      if let capturedPhoto { draft = PhotoDraft(image: AvatarPhotoProcessing.preview(capturedPhoto)) }
      capturedPhoto = nil
    }) {
      AvatarCamera { image in
        capturedPhoto = image
        showCamera = false
      }.ignoresSafeArea()
    }
    .sheet(item: $draft) { photo in
      AvatarCropView(photo: photo.image) { data, key in
        status = try await api.uploadAvatar(data, key: key)
        await notifyChanged()
      }
    }
    .alert("Camera Access", isPresented: $cameraDenied) {
      Button("Open Settings") {
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
      }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("Allow camera access in Settings to take an avatar photo, or choose one from Photos.")
    }
    .confirmationDialog("Remove your custom photo?", isPresented: $confirmRemove, titleVisibility: .visible) {
      Button("Remove Custom Photo", role: .destructive) {
        Task {
          busy = true
          defer { busy = false }
          do {
            status = try await api.removeAvatar()
            problem = nil
            await notifyChanged()
          } catch { problem = error.localizedDescription }
        }
      }
    } message: {
      Text("Your preset avatar will appear. This also cancels any photo awaiting review.")
    }
  }

  private var api: APIClient { APIClient(baseURL: app.configuration.apiURL) }

  private func refresh() async {
    do { status = try await api.avatarStatus(); problem = nil }
    catch let error as APIError where error.status == 404 { status = nil }
    catch { problem = "Photo options couldn’t be loaded. Your preset avatar is still available." }
  }

  private func openCamera() {
    guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
      problem = "The camera is unavailable. You can choose a photo instead."
      return
    }
    Task {
      let permission = AVCaptureDevice.authorizationStatus(for: .video)
      let allowed: Bool
      if permission == .notDetermined { allowed = await AVCaptureDevice.requestAccess(for: .video) }
      else { allowed = permission == .authorized }
      if allowed {
        problem = nil
        showCamera = true
      } else { cameraDenied = true }
    }
  }

  private func readPhoto(_ item: PhotosPickerItem) {
    Task {
      busy = true
      defer { busy = false; selectedItem = nil }
      do {
        guard let data = try await item.loadTransferable(type: Data.self),
          let image = AvatarPhotoProcessing.preview(data) else {
          problem = "Choose a readable still photo."
          return
        }
        problem = nil
        draft = PhotoDraft(image: image)
      } catch { problem = "The photo couldn’t be opened. Try another image." }
    }
  }

  private func notifyChanged() async {
    await PhotoAvatarCache.shared.purge()
    NotificationCenter.default.post(name: .photoAvatarChanged, object: nil)
  }
}

private struct AvatarCropView: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.battleTheme) private var theme
  let photo: UIImage
  let upload: (Data, UUID) async throws -> Void
  @State private var zoom = 1.0
  @State private var x = 0.0
  @State private var y = 0.0
  @State private var busy = false
  @State private var problem: String?
  @State private var retry: (Data, UUID)?
  @GestureState private var drag: CGSize = .zero
  @GestureState private var magnification = 1.0

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          GeometryReader { view in
            let side = view.size.width
            let scale = min(4, max(1, zoom * magnification))
            let preview = AvatarPhotoProcessing.frame(for: photo.size, side: side, zoom: scale, x: x, y: y)
            let dx = shift(x, movement: drag.width, travel: preview.width - side)
            let dy = shift(y, movement: drag.height, travel: preview.height - side)
            let frame = AvatarPhotoProcessing.frame(for: photo.size, side: side, zoom: scale, x: dx, y: dy)
            Image(uiImage: photo).resizable().frame(width: frame.width, height: frame.height)
              .position(x: frame.midX, y: frame.midY)
              .frame(width: side, height: side)
              .clipShape(Circle())
              .overlay { Circle().strokeBorder(theme.border) }
              .accessibilityLabel("Circular avatar crop preview")
              .gesture(DragGesture()
                .updating($drag) { value, state, _ in state = value.translation }
                .onEnded { value in
                  x = shift(x, movement: value.translation.width, travel: preview.width - side)
                  y = shift(y, movement: value.translation.height, travel: preview.height - side)
                })
              .simultaneousGesture(MagnifyGesture()
                .updating($magnification) { value, state, _ in state = value.magnification }
                .onEnded { value in zoom = min(4, max(1, zoom * value.magnification)) })
          }.aspectRatio(1, contentMode: .fit).frame(maxWidth: 260).frame(maxWidth: .infinity)

          adjustment("Zoom", value: $zoom, range: 1...4)
          adjustment("Horizontal position", value: $x, range: -1...1)
          adjustment("Vertical position", value: $y, range: -1...1)
          Text("Your cropped photo is submitted for review before other players can see it.")
            .font(.subheadline).foregroundStyle(theme.muted)
          if let problem { ErrorNotice(message: problem) }
          Button(busy ? "Uploading…" : "Submit Photo for Review") { submit() }
            .buttonStyle(BattleButtonStyle())
        }.padding(theme.pageInset).disabled(busy)
      }.background(theme.paper).navigationTitle("Crop Avatar")
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
        }
    }.interactiveDismissDisabled(busy)
  }

  private func adjustment(_ label: String, value: Binding<Double>, range: ClosedRange<Double>) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(.subheadline)
      Slider(value: value, in: range).accessibilityLabel(label)
    }
  }

  private func shift(_ original: Double, movement: CGFloat, travel: CGFloat) -> Double {
    guard travel > 0 else { return original }
    return max(-1, min(1, original + 2 * movement / travel))
  }

  private func submit() {
    guard !busy, let bytes = AvatarPhotoProcessing.jpeg(photo, zoom: zoom, x: x, y: y) else {
      problem = "This photo couldn’t be prepared. Try another photo."
      return
    }
    let key = retry.flatMap { $0.0 == bytes ? $0.1 : nil } ?? UUID()
    retry = (bytes, key)
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do { try await upload(bytes, key); dismiss() }
      catch let issue as APIError {
        if issue.code == "avatar_upload_retired" { retry = nil }
        problem = issue.localizedDescription
      }
      catch { problem = error.localizedDescription }
    }
  }
}

private struct AvatarCamera: UIViewControllerRepresentable {
  let onResult: (UIImage?) -> Void
  func makeCoordinator() -> Coordinator { Coordinator(onResult: onResult) }
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.mediaTypes = [UTType.image.identifier]
    if UIImagePickerController.isCameraDeviceAvailable(.front) { picker.cameraDevice = .front }
    picker.delegate = context.coordinator
    return picker
  }
  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let onResult: (UIImage?) -> Void
    init(onResult: @escaping (UIImage?) -> Void) { self.onResult = onResult }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onResult(nil) }
    func imagePickerController(_ picker: UIImagePickerController,
      didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      onResult(info[.originalImage] as? UIImage)
    }
  }
}
