import AppKit
import SwiftUI

@main struct RenderObjectMemory {
  @MainActor static func main() throws {
    let output = CommandLine.arguments.dropFirst().first ?? "apps/ios/build/object-memory"
    let out = URL(fileURLWithPath: output, isDirectory: true)
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let categories = ObjectCategory.allCases
    let deck = VStack(alignment: .leading, spacing: 12) {
      Text("Object Memory · Original artwork").font(.system(size: 26, weight: .heavy))
      ForEach(0..<5) { row in
        HStack(alignment: .top, spacing: 12) {
          ForEach(0..<6) { column in
            let index = row * 6 + column
            let category = categories[index]
            VStack(spacing: 3) {
              ObjectMemoryArtwork(object: MemoryObject(category: category, color: index % 4, detail: index / 2 % 4))
                .frame(width: 94, height: 94)
              Text(category.spokenName.capitalized).font(.caption)
            }.frame(width: 104)
          }
        }
      }
      Text("Variants · The tag shape changes within each pair").font(.system(size: 18, weight: .bold))
      HStack(spacing: 12) {
        ForEach(0..<4) { detail in
          ObjectMemoryArtwork(object: MemoryObject(category: .robot, color: 0, detail: detail))
            .frame(width: 64, height: 64)
        }
      }
    }.padding(18).foregroundStyle(Color.black).background(Color(red: 0.98, green: 0.96, blue: 0.92))
    let renderer = ImageRenderer(content: deck)
    renderer.scale = 1.6
    guard let image = renderer.cgImage,
      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    else { throw CocoaError(.fileWriteUnknown) }
    try png.write(to: out.appendingPathComponent("object-library.png"))
    try simulateColorVision(image, in: out)
  }
  // Full-severity linear RGB transforms from Machado, Oliveira and Fernandes (2009).
  private static func simulateColorVision(_ image: CGImage, in output: URL) throws {
    let simulations: [(String, [CGFloat])] = [
      ("protanopia", [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998]),
      ("deuteranopia", [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881]),
      ("tritanopia", [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.303900])
    ]
    guard let display = CGColorSpace(name: CGColorSpace.sRGB)
    else { throw CocoaError(.fileWriteUnknown) }
    let rowBytes = image.width * 4
    let bitmap = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)
      .union(.byteOrder32Big)
    var original = [UInt8](repeating: 0, count: rowBytes * image.height)
    let decoded = original.withUnsafeMutableBytes { buffer in
      guard let context = CGContext(data: buffer.baseAddress, width: image.width, height: image.height,
        bitsPerComponent: 8, bytesPerRow: rowBytes, space: display, bitmapInfo: bitmap.rawValue)
      else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
      return true
    }
    guard decoded else { throw CocoaError(.fileWriteUnknown) }
    let toLinear = (0...255).map { value in
      let srgb = Double(value) / 255
      return srgb <= 0.04045 ? srgb / 12.92 : pow((srgb + 0.055) / 1.055, 2.4)
    }
    func encode(_ channel: Double) -> UInt8 {
      let value = min(1, max(0, channel))
      let srgb = value <= 0.0031308 ? 12.92 * value : 1.055 * pow(value, 1 / 2.4) - 0.055
      return UInt8((255 * srgb).rounded())
    }
    for (name, values) in simulations {
      let m = values.map(Double.init)
      var pixels = original
      for i in stride(from: 0, to: original.count, by: 4) {
        let r = toLinear[Int(original[i])]
        let g = toLinear[Int(original[i + 1])]
        let b = toLinear[Int(original[i + 2])]
        pixels[i] = encode(m[0] * r + m[1] * g + m[2] * b)
        pixels[i + 1] = encode(m[3] * r + m[4] * g + m[5] * b)
        pixels[i + 2] = encode(m[6] * r + m[7] * g + m[8] * b)
      }
      guard let data = CGDataProvider(data: Data(pixels) as CFData),
        let simulated = CGImage(width: image.width, height: image.height, bitsPerComponent: 8,
          bitsPerPixel: 32, bytesPerRow: rowBytes, space: display, bitmapInfo: bitmap,
          provider: data, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
        let png = NSBitmapImageRep(cgImage: simulated).representation(using: .png, properties: [:])
      else { throw CocoaError(.fileWriteUnknown) }
      try png.write(to: output.appendingPathComponent(name + ".png"))
    }
  }

}
