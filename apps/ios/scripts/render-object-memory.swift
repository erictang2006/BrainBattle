import AppKit
import SwiftUI

@main struct RenderObjectMemory {
  @MainActor static func main() throws {
    let output = CommandLine.arguments.dropFirst().first ?? "apps/ios/build/object-memory"
    let out = URL(fileURLWithPath: output, isDirectory: true)
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let categories = ObjectCategory.allCases
    let deck = VStack(alignment: .leading, spacing: 12) {
      Text("Object Memory · Intrinsic variants").font(.system(size: 26, weight: .heavy))
      Text("Each row of four shares a body color. Study-size cards are shown at 64 points.")
        .font(.subheadline)
      ForEach(0..<10) { row in
        HStack(alignment: .top, spacing: 18) {
          ForEach(0..<3) { column in
            let index = row * 3 + column
            let category = categories[index]
            VStack(alignment: .leading, spacing: 3) {
              Text(category.spokenName.capitalized).font(.caption.weight(.semibold))
              HStack(spacing: 3) {
                ForEach(0..<4) { detail in
                  ObjectMemoryArtwork(object: MemoryObject(category: category,
                    color: index % 4, detail: detail, artworkVersion: 2))
                    .frame(width: 64, height: 64)
                }
              }
            }
          }
        }
      }
    }.padding(18).foregroundStyle(Color.black).background(Color(red: 0.98, green: 0.96, blue: 0.92))
    try verifyVariants(categories)
    let renderer = ImageRenderer(content: deck)
    renderer.scale = 1.6
    guard let image = renderer.cgImage,
      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    else { throw CocoaError(.fileWriteUnknown) }
    try png.write(to: out.appendingPathComponent("object-library.png"))
    try simulateColorVision(image, in: out)
  }
  @MainActor private static func verifyVariants(_ categories: [ObjectCategory]) throws {
    var minimum = 4096
    var closest = ""
    func samples(_ object: MemoryObject) throws -> [UInt8] {
      let renderer = ImageRenderer(content: ObjectMemoryArtwork(object: object).frame(width: 64, height: 64))
      guard let image = renderer.cgImage,
        let context = CGContext(data: nil, width: 64, height: 64, bitsPerComponent: 8, bytesPerRow: 256,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
        let data = context.data
      else { throw CocoaError(.coderReadCorrupt) }
      context.draw(image, in: CGRect(x: 0, y: 0, width: 64, height: 64))
      let pixels = data.assumingMemoryBound(to: UInt8.self)
      return (0..<4096).map { index in
        let start = index * 4
        let red = 54 * Int(pixels[start])
        let green = 183 * Int(pixels[start + 1])
        let blue = 19 * Int(pixels[start + 2])
        return UInt8((red + green + blue) / 256)
      }
    }
    var distinct = Set<Data>()
    for category in categories {
      for color in 0..<4 {
        let variants = try (0..<4).map {
          try samples(MemoryObject(category: category, color: color, detail: $0, artworkVersion: 2))
        }
        for sample in variants { precondition(distinct.insert(Data(sample)).inserted, "Duplicate object render") }
        for first in 0..<3 {
          for second in (first + 1)..<4 {
            let changed = zip(variants[first], variants[second]).filter { abs(Int($0) - Int($1)) >= 30 }.count
            if changed < minimum {
              minimum = changed
              closest = "\(category.spokenName) \(color)/\(first)/\(second)"
            }
          }
        }
      }
    }
    print("\(distinct.count) distinct luminance rasters. Closest same-color variants change \(minimum) of 4096 pixels by at least 30/255 (\(closest)).")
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
