import SwiftUI

/// Original vector portraits, rendered at device resolution rather than cropped from the reference.
struct AvatarArtwork: View {
  let id: String
  static let characters = ["fox", "panda", "cat", "penguin", "frog", "bear", "bunny", "owl"]
  static let icons = [
    "star", "bolt", "planet", "crown", "moon", "sun", "flame", "mountain", "leaf", "controller",
  ]
  static func presetID(_ id: String?) -> String {
    guard let id, characters.contains(id) || icons.contains(id) else { return "fox" }
    return id
  }
  init(id: String?) {
    self.id = Self.presetID(id)
  }
  private let symbols = [
    "star": "sparkle", "bolt": "bolt.fill", "planet": "sparkles", "crown": "crown", "moon": "moon",
    "sun": "sun.max", "flame": "flame", "mountain": "mountain.2", "leaf": "leaf",
    "controller": "gamecontroller",
  ]
  private var index: Int { (Self.characters + Self.icons).firstIndex(of: id) ?? 0 }
  private var palette: [Color] {
    [
      .init(red: 1, green: 0.85, blue: 0.79), .init(red: 0.88, green: 0.82, blue: 0.98),
      .init(red: 0.78, green: 0.87, blue: 1), .init(red: 0.79, green: 0.83, blue: 0.98),
      .init(red: 0.81, green: 0.92, blue: 0.82), .init(red: 1, green: 0.84, blue: 0.72),
      .init(red: 0.98, green: 0.81, blue: 0.86), .init(red: 0.84, green: 0.81, blue: 0.96),
    ]
  }
  var body: some View {
    ZStack {
      Circle().fill(palette[index % palette.count])
      if id == "planet" {
        GeometryReader { g in
          Circle().stroke(.white, lineWidth: g.size.width * 0.045).padding(g.size.width * 0.25)
          Ellipse().stroke(.white, lineWidth: g.size.width * 0.04)
            .frame(width: g.size.width * 0.75, height: g.size.height * 0.22)
            .rotationEffect(.degrees(-25)).position(x: g.size.width / 2, y: g.size.height / 2)
        }
      } else if let symbol = symbols[id] {
        GeometryReader { g in
          Image(systemName: symbol).font(.system(size: g.size.width * 0.48, weight: .medium))
            .foregroundStyle(.white).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      } else {
        Canvas { context, size in
          let w = size.width
          let h = size.height
          let dark = Color(red: 0.15, green: 0.17, blue: 0.23)
          let fur: Color =
            switch id {
            case "fox": .init(red: 0.91, green: 0.47, blue: 0.20)
            case "cat": .init(red: 0.65, green: 0.65, blue: 0.65)
            case "penguin": .init(red: 0.25, green: 0.29, blue: 0.41)
            case "frog": .init(red: 0.45, green: 0.73, blue: 0.34)
            case "bear": .init(red: 0.67, green: 0.43, blue: 0.29)
            case "owl": .init(red: 0.60, green: 0.46, blue: 0.75)
            default: .init(red: 1, green: 0.97, blue: 0.95)
            }
          func oval(_ x: Double, _ y: Double, _ width: Double, _ height: Double, _ color: Color) {
            context.fill(
              Path(ellipseIn: CGRect(x: w * x, y: h * y, width: w * width, height: h * height)),
              with: .color(color))
          }
          func triangle(_ points: [CGPoint], _ color: Color) {
            var path = Path()
            path.move(to: CGPoint(x: points[0].x * w, y: points[0].y * h))
            for p in points.dropFirst() { path.addLine(to: CGPoint(x: p.x * w, y: p.y * h)) }
            path.closeSubpath()
            context.fill(path, with: .color(color))
          }
          if ["fox", "cat", "owl"].contains(id) {
            triangle(
              [.init(x: 0.18, y: 0.48), .init(x: 0.19, y: 0.15), .init(x: 0.44, y: 0.34)], fur)
            triangle(
              [.init(x: 0.56, y: 0.34), .init(x: 0.81, y: 0.15), .init(x: 0.82, y: 0.48)], fur)
          } else if id == "bunny" {
            oval(0.27, 0.12, 0.17, 0.47, fur)
            oval(0.56, 0.12, 0.17, 0.47, fur)
            oval(0.32, 0.17, 0.07, 0.30, palette[6])
            oval(0.61, 0.17, 0.07, 0.30, palette[6])
          } else if id != "penguin" {
            let ear = id == "panda" ? dark : fur
            oval(0.15, 0.24, 0.24, 0.25, ear)
            oval(0.61, 0.24, 0.24, 0.25, ear)
          }
          oval(0.16, 0.31, 0.68, 0.55, fur)
          if id == "fox" || id == "penguin" { oval(0.23, 0.51, 0.54, 0.33, .white) }
          if id == "bear" { oval(0.36, 0.57, 0.28, 0.22, palette[5]) }
          if id == "panda" {
            oval(0.27, 0.45, 0.18, 0.22, dark)
            oval(0.55, 0.45, 0.18, 0.22, dark)
          }
          if id == "owl" {
            oval(0.22, 0.43, 0.29, 0.31, .white)
            oval(0.49, 0.43, 0.29, 0.31, .white)
          }
          if id == "frog" {
            oval(0.20, 0.28, 0.22, 0.23, fur)
            oval(0.58, 0.28, 0.22, 0.23, fur)
          }
          let eyeY = id == "frog" ? 0.36 : 0.53
          oval(0.32, eyeY, 0.065, 0.075, dark)
          oval(0.615, eyeY, 0.065, 0.075, dark)
          if id == "panda" {
            oval(0.34, 0.535, 0.02, 0.025, .white)
            oval(0.63, 0.535, 0.02, 0.025, .white)
          }
          if id == "penguin" || id == "owl" {
            triangle(
              [.init(x: 0.44, y: 0.64), .init(x: 0.56, y: 0.64), .init(x: 0.5, y: 0.72)], .orange)
          } else if id != "frog" {
            oval(0.46, 0.65, 0.08, 0.055, id == "bunny" ? palette[6] : dark)
          }
          var smile = Path()
          smile.move(to: CGPoint(x: w * 0.41, y: h * 0.73))
          smile.addQuadCurve(
            to: CGPoint(x: w * 0.59, y: h * 0.73), control: CGPoint(x: w * 0.5, y: h * 0.80))
          context.stroke(
            smile, with: .color(dark.opacity(0.7)),
            style: StrokeStyle(lineWidth: w * 0.018, lineCap: .round))
          if id == "cat" {
            for y in [0.60, 0.67] {
              var whisker = Path()
              whisker.move(to: .init(x: w * 0.13, y: h * y))
              whisker.addLine(to: .init(x: w * 0.30, y: h * (y + 0.02)))
              whisker.move(to: .init(x: w * 0.70, y: h * (y + 0.02)))
              whisker.addLine(to: .init(x: w * 0.87, y: h * y))
              context.stroke(whisker, with: .color(dark.opacity(0.5)), lineWidth: w * 0.016)
            }
          }
        }
      }
    }.clipShape(Circle()).accessibilityHidden(true)
  }
}
