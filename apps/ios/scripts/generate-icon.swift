import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Foundation

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
let assets = root.appendingPathComponent("BrainBattle/Resources/Assets.xcassets")
let manager = FileManager.default
func json(_ value: [String: Any], at url: URL) throws {
    try manager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys]).write(to: url)
}
let info: [String: Any] = ["author": "xcode", "version": 1]
try json(["info": info], at: assets.appendingPathComponent("Contents.json"))
for (name, rgba) in [("AccentColor", ["red":"0.150", "green":"0.140", "blue":"0.180", "alpha":"1.000"]), ("LaunchBackground", ["red":"0.980", "green":"0.970", "blue":"0.950", "alpha":"1.000"])] {
    try json(["info": info, "colors": [["idiom":"universal", "color":["color-space":"srgb", "components":rgba]]]], at: assets.appendingPathComponent("\(name).colorset/Contents.json"))
}
enum IconError: Error { case rendering, encoding }

let size = 1024
guard let context = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
) else { throw IconError.rendering }

context.setFillColor(red: 0.95, green: 0.53, blue: 0.30, alpha: 1)
context.fill(CGRect(x: 0, y: 0, width: size, height: size))
context.setStrokeColor(red: 0.16, green: 0.15, blue: 0.18, alpha: 1)
context.setLineWidth(48)
context.setLineJoin(.round)
context.setLineCap(.round)

// Render the existing geometric motif from the website icon in its 64-point grid.
func stroke(_ outline: [CGPoint], close: Bool = false) {
    context.beginPath()
    context.addLines(between: outline)
    if close { context.closePath() }
    context.strokePath()
}
func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
    CGPoint(x: x * 16, y: (64 - y) * 16)
}
stroke([point(32, 17), point(49, 26), point(32, 35), point(15, 26)], close: true)
stroke([point(15, 26), point(15, 44), point(32, 53), point(49, 44), point(49, 26)])
stroke([point(32, 35), point(32, 53)])
stroke([point(44, 12), point(47, 7)])
stroke([point(52, 19), point(57, 18)])
stroke([point(17, 13), point(14, 9)])

let icon = assets.appendingPathComponent("AppIcon.appiconset")
try manager.createDirectory(at: icon, withIntermediateDirectories: true)
let png = icon.appendingPathComponent("AppIcon.png")
guard let image = context.makeImage(),
    let destination = CGImageDestinationCreateWithURL(png as CFURL, UTType.png.identifier as CFString, 1, nil)
else { throw IconError.encoding }
CGImageDestinationAddImage(destination, image, nil)
guard CGImageDestinationFinalize(destination) else { throw IconError.encoding }
try json(["info":info, "images":[["filename":"AppIcon.png", "idiom":"universal", "platform":"ios", "size":"1024x1024"]]], at: icon.appendingPathComponent("Contents.json"))
