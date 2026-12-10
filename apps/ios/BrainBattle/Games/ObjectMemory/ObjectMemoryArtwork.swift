import SwiftUI

/// The fixed palette, neutral card and normalized paths are identical for study and recognition.
struct ObjectMemoryArtwork: View {
  let object: MemoryObject

  nonisolated static func draw(_ object: MemoryObject, in context: GraphicsContext, origin: CGPoint = .zero, size: CGFloat) {
    var canvas = context
    canvas.translateBy(x: origin.x, y: origin.y)
    canvas.scaleBy(x: size / 100, y: size / 100)
    Print(context: canvas, object: object).draw()
  }

  var body: some View {
    Canvas { context, size in
      let side = min(size.width, size.height)
      Self.draw(object, in: context,
        origin: CGPoint(x: (size.width - side) / 2, y: (size.height - side) / 2), size: side)
    }
    .aspectRatio(1, contentMode: .fit)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(object.spokenFeatures)
  }

  private struct Print {
    let context: GraphicsContext
    let object: MemoryObject

    let ink = Color(red: 0.16, green: 0.15, blue: 0.21)
    let paper = Color(red: 1.0, green: 0.968, blue: 0.906)
    let white = Color(red: 1.0, green: 0.99, blue: 0.95)
    let pale = Color(red: 0.94, green: 0.84, blue: 0.68)

    private var color: Color {
      switch object.color {
      case 1: Color(red: 0.87, green: 0.38, blue: 0.30)
      case 2: Color(red: 0.64, green: 0.54, blue: 0.84)
      case 3: Color(red: 0.91, green: 0.67, blue: 0.24)
      default: Color(red: 0.31, green: 0.70, blue: 0.64)
      }
    }

    private var intrinsic: Bool { object.artworkVersion == 2 }
    private var shape: Bool { intrinsic && object.detail & 2 != 0 }
    private var trim: Bool { intrinsic && object.detail & 1 != 0 }

    func draw() {
      let card = Path(roundedRect: CGRect(x: 2, y: 2, width: 96, height: 96), cornerRadius: 14)
      context.fill(card, with: .color(paper))
      context.stroke(card, with: .color(ink.opacity(0.55)), lineWidth: 1.5)
      switch object.category {
      case .robot:
        line([(46, 28), (shape ? 37 : 46, intrinsic ? 17 : 16)])
        if shape {
          polygon([(37, 5), (49, 19), (25, 19)], fill: pale)
        } else if object.detail >= 2 {
          polygon([(46, 9), (52, 18), (40, 18)], fill: pale)
        } else {
          oval(intrinsic ? 39 : 41, 9, intrinsic ? 14 : 10, intrinsic ? 14 : 10, fill: pale)
        }
        box(29, 51, 34, 28, 5, fill: color)
        box(19, 28, 54, 29, trim ? 14 : 6, fill: color)
        if trim {
          box(27, 36, 15, 8, 2, fill: white)
          box(49, 36, 15, 8, 2, fill: white)
        } else {
          oval(31, 35, 8, 10, fill: white)
          oval(52, 35, 8, 10, fill: white)
        }
        line([(40, 49), (55, 49)])
        if shape {
          oval(33, 62, 11, 11, fill: pale)
          oval(49, 62, 11, 11, fill: pale)
        } else {
          box(39, 63, 14, 7, 2, fill: pale)
        }
      case .bear:
        oval(26, 48, 44, 34, fill: color)
        oval(16, 18, 23, 23, fill: color)
        oval(58, 18, 23, 23, fill: color)
        if trim { oval(20, 22, 14, 14, fill: pale); oval(63, 22, 14, 14, fill: pale) }
        oval(23, 27, 50, 39, fill: color)
        oval(36, 44, 24, 15, fill: pale)
        dots([(38, 40), (57, 40), (47, 48)])
        if object.detail >= 2 {
          polygon([(34, 64), (48, 69), (61, 64), (60, 75), (48, 71), (34, 75)], fill: white)
        } else {
          oval(34, 63, 16, 10, fill: white)
          oval(47, 63, 16, 10, fill: white)
        }
      case .backpack:
        box(trim ? 29 : 36, trim ? 9 : 12, trim ? 36 : 22, trim ? 20 : 16, 7, fill: pale)
        box(19, 23, 58, 57, 17, fill: color)
        line([(29, 40), (66, 40), (66, 47)])
        box(30, 53, 35, 18, object.detail >= 2 ? 3 : 8, fill: white)
        line(trim ? [(47, 55), (47, 68)] : [(35, 59), (60, 59)])
      case .camera:
        box(29, 22, 29, 14, 4, fill: color)
        box(14, 33, 70, 39, 8, fill: color)
        let lens: CGFloat = object.detail >= 2 ? 37 : 30
        oval(48 - lens / 2, 53 - lens / 2, lens, lens, fill: ink)
        oval(38, 43, 20, 20, fill: pale)
        if trim { box(17, 39, 12, 19, 3, fill: white) }
        else { box(66, 39, 12, 8, 2, fill: white) }
      case .guitar:
        polygon([(46, 49), (70, 17), (81, 16), (84, 24), (56, 57)], fill: pale)
        oval(15, 49, 35, 32, fill: color)
        if shape { box(25, 38, 43, 30, 8, fill: color) }
        else { oval(29, 38, 34, 31, fill: color) }
        oval(39, 48, 12, 12, fill: ink)
        line([(32, 68), (77, 21)])
        line([(27, 64), (75, 17)])
        if trim {
          oval(18, 54, 20, 14, fill: pale)
          box(23, 65, 13, 6, 2, fill: ink)
        }
      case .skateboard:
        let wheel: CGFloat = shape ? 22 : 15
        oval(24, 59, wheel, wheel, fill: ink)
        oval(62, 59, wheel, wheel, fill: ink)
        polygon([(10, 38), (26, 49), (74, 49), (89, 38), (84, 55),
          (73, 62), (24, 62), (14, 54)], fill: color)
        if trim { box(27, 50, 45, 8, 2, fill: pale) }
        else { line([(28, 54), (71, 54)]) }
      case .mug:
        if shape { box(59, 29, 29, 35, 5, fill: color); box(65, 35, 16, 22, 3, fill: paper) }
        else { oval(61, 31, 24, 26, fill: color); oval(66, 36, 14, 16, fill: paper) }
        box(21, 25, 48, 52, 11, fill: color)
        oval(22, 21, 46, 13, fill: pale)
        if trim { box(23, 56, 44, 11, 4, fill: pale) }
        else { line([(30, 53), (58, 53)]) }
      case .plant:
        oval(19, 24, 30, 18, fill: color)
        oval(46, 23, 30, 16, fill: color)
        oval(37, 13, 18, 31, fill: color)
        line([(46, 59), (46, 31), (65, 29)])
        if shape {
          oval(50, 33, 32, 16, fill: color)
          line([(46, 50), (60, 42)])
        } else if object.detail >= 2 {
          oval(50, 42, 24, 12, fill: color)
        }
        if trim { box(24, 53, 46, 31, 10, fill: pale) }
        else { polygon([(22, 54), (72, 54), (61, 82), (33, 82)], fill: pale) }
        box(19, 50, 56, 12, 3, fill: color)
      case .headphones:
        oval(20, 15, 58, 54, fill: color)
        oval(shape ? 32 : 28, shape ? 28 : 23, shape ? 34 : 42, 46, fill: paper)
        if trim { oval(12, 45, 22, 32, fill: color); oval(64, 45, 22, 32, fill: color) }
        else { box(16, 47, 15, 28, 6, fill: color); box(67, 47, 15, 28, 6, fill: color) }
        box(27, 51, 9, 19, 3, fill: ink)
        box(62, 51, 9, 19, 3, fill: ink)
      case .umbrella:
        line(shape ? [(49, 20), (49, 83), (60, 83)] : [(49, 20), (49, 72), (53, 80), (61, 80), (65, 74)])
        form(fill: color) { p in
          p.move(to: CGPoint(x: 12, y: 49))
          p.addQuadCurve(to: CGPoint(x: 86, y: 49), control: CGPoint(x: 49, y: 1))
          p.addQuadCurve(to: CGPoint(x: 61, y: 49), control: CGPoint(x: 73, y: 39))
          p.addQuadCurve(to: CGPoint(x: 36, y: 49), control: CGPoint(x: 49, y: 39))
          p.addQuadCurve(to: CGPoint(x: 12, y: 49), control: CGPoint(x: 24, y: 39))
        }
        if trim {
          form(fill: pale) { p in
            p.move(to: CGPoint(x: 49, y: 25))
            p.addQuadCurve(to: CGPoint(x: 61, y: 49), control: CGPoint(x: 59, y: 36))
            p.addQuadCurve(to: CGPoint(x: 36, y: 49), control: CGPoint(x: 49, y: 39))
            p.addQuadCurve(to: CGPoint(x: 49, y: 25), control: CGPoint(x: 39, y: 35))
          }
        }
        line([(49, 25), (37, 47)])
        line([(50, 25), (61, 47)])
      case .bicycle:
        oval(10, 47, 29, 29, fill: white)
        oval(61, 47, 29, 29, fill: white)
        polygon([(24, 61), (35, 35), (52, 61), (24, 61), (shape ? 52 : 64, shape ? 47 : 38), (52, 61)], fill: color)
        line([(77, 62), (64, 29), (74, 24)])
        box(28, 29, 18, 6, 3, fill: color)
        if trim { polygon([(67, 30), (87, 30), (83, 45), (71, 45)], fill: pale) }
      case .iceCream:
        polygon([(28, 44), (68, 44), (48, 84)], fill: pale)
        oval(23, 18, 50, 34, fill: color)
        if shape { oval(32, 10, 32, 26, fill: pale) }
        line([(34, 60), (56, 58)])
        line([(39, 70), (51, 69)])
        if trim { oval(26, 19, 13, 13, fill: white); oval(60, 18, 13, 13, fill: white) }
        else { oval(43, shape ? 8 : 11, 11, 10, fill: white) }
      case .sneaker:
        polygon([(12, 57), (24, shape ? 17 : 29), (40, shape ? 17 : 26), (45, 44), (65, 53), (81, 59),
          (86, 70), (74, 76), (16, 76), (12, 69)], fill: color)
        box(13, 66, 72, 11, 5, fill: white)
        if trim { polygon([(24, 40), (43, 37), (46, 47), (26, 51)], fill: pale) }
        else { line([(35, 42), (46, 38)]); line([(42, 49), (54, 45)]); line([(48, 55), (59, 51)]) }
      case .sunglasses:
        line([(14, 43), (25, 30), (40, 32)])
        line([(84, 43), (73, 30), (61, 32)])
        line([(41, 44), (49, 41), (56, 44)])
        box(11, 41, 35, shape ? 28 : 24, shape ? 3 : 10, fill: color)
        box(53, 41, 35, shape ? 28 : 24, shape ? 3 : 10, fill: color)
        line([(22, 48), (30, 48)])
        line([(63, 48), (71, 48)])
        if trim { box(14, 39, 71, 8, 3, fill: pale) }
      case .bottle:
        if shape { box(32, 9, 33, 21, 5, fill: pale) }
        else { box(37, 13, 23, 16, 4, fill: pale) }
        box(26, 25, 43, 57, 13, fill: color)
        if trim { box(41, 33, 17, 40, 4, fill: white) }
        else { box(28, 46, 39, 20, 3, fill: white) }
        if !trim { line([(38, 54), (57, 54)]) }
      case .book:
        box(20, 19, 54, 60, 6, fill: color)
        box(23, 66, 50, 13, 4, fill: white)
        if shape { box(20, 20, 16, 50, 3, fill: pale) }
        else { line([(33, 23), (33, 66)]) }
        if trim { polygon([(52, 64), (63, 64), (63, 89), (57, 84), (52, 89)], fill: color) }
        else { box(42, 34, 21, 16, 3, fill: pale) }
        line([(43, 72), (63, 72)])
      case .alarmClock:
        line([(35, 63), (25, 77)])
        line([(62, 63), (73, 77)])
        if shape { box(16, 15, 24, 19, 4, fill: color); box(57, 15, 24, 19, 4, fill: color) }
        else { oval(18, 19, 23, 17, fill: color); oval(56, 19, 23, 17, fill: color) }
        oval(23, 26, 53, 50, fill: color)
        oval(31, 33, 37, 36, fill: white)
        line(trim ? [(38, 53), (49, 52), (57, 42)] : [(49, 40), (49, 52), (59, 54)])
      case .rocket:
        polygon([(35, 48), (shape ? 12 : 20, shape ? 74 : 65), (32, 70), (41, 61)], fill: pale)
        polygon([(63, 48), (shape ? 86 : 78, shape ? 74 : 65), (66, 70), (55, 61)], fill: pale)
        form(fill: color) { p in
          p.move(to: CGPoint(x: 49, y: 13))
          p.addQuadCurve(to: CGPoint(x: 63, y: 68), control: CGPoint(x: 71, y: 34))
          p.addLine(to: CGPoint(x: 35, y: 68))
          p.addQuadCurve(to: CGPoint(x: 49, y: 13), control: CGPoint(x: 27, y: 34))
        }
        if trim { box(40, 30, 18, 28, 6, fill: white) }
        else { oval(41, 34, 16, 16, fill: white) }
        polygon([(40, 71), (59, 71), (49, 85)], fill: pale)
      case .suitcase:
        if shape { oval(20, 70, 16, 16, fill: ink); oval(61, 70, 16, 16, fill: ink) }
        box(34, 21, 30, 14, 5, fill: pale)
        box(15, 33, 67, 43, 9, fill: color)
        line([(28, 36), (28, 73)])
        line([(69, 36), (69, 73)])
        if trim { box(37, 43, 23, 22, 4, fill: pale) }
        else { box(43, 48, 12, 9, 2, fill: pale) }
      case .mushroom:
        box(38, 44, 22, 35, 9, fill: pale)
        form(fill: color) { p in
          p.move(to: CGPoint(x: 14, y: 54))
          p.addQuadCurve(to: CGPoint(x: 84, y: 54), control: CGPoint(x: 49, y: shape ? -26 : -10))
          p.addQuadCurve(to: CGPoint(x: 14, y: 54), control: CGPoint(x: 49, y: 63))
        }
        if trim { oval(37, 30, 26, 19, fill: white) }
        else { oval(34, 37, 11, 10, fill: white); oval(52, 29, 10, 10, fill: white); oval(62, 43, 10, 8, fill: white) }
      case .fish:
        polygon(shape ? [(35, 49), (11, 28), (20, 50), (11, 72), (35, 56)]
          : [(34, 48), (14, 32), (14, 67), (35, 55)], fill: pale)
        oval(27, 29, 57, 41, fill: color)
        oval(66, 38, 8, 9, fill: white)
        dots([(70, 43)])
        line([(58, 38), (54, 48), (57, 59)])
        if trim { oval(35, 39, 16, 23, fill: pale) }
        else { polygon([(40, 45), (49, 51), (40, 58)], fill: pale) }
      case .bird:
        oval(21, 35, 50, 38, fill: color)
        if shape { polygon([(54, 29), (48, 13), (66, 16), (71, 28)], fill: color) }
        oval(48, 23, 30, 28, fill: color)
        polygon([(76, 32), (89, 38), (77, 43)], fill: pale)
        polygon([(25, 48), (12, 36), (18, 59)], fill: pale)
        if trim { polygon([(31, 45), (59, 43), (49, 62), (30, 61)], fill: white) }
        else { oval(32, 44, 27, 17, fill: white) }
        dots([(68, 33)])
        line([(46, 73), (44, 81), (52, 81)])
      case .hat:
        box(shape ? 29 : 27, shape ? 13 : 23, shape ? 42 : 46, shape ? 52 : 41, shape ? 5 : 13, fill: color)
        box(27, trim ? 42 : 47, 46, trim ? 18 : 11, 3, fill: pale)
        if trim { polygon([(48, 49), (65, 44), (66, 58)], fill: white) }
        oval(12, 58, 74, 17, fill: color)
        line([(27, 62), (71, 62)])
      case .key:
        if shape { box(14, 22, 39, 35, 5, fill: color); box(24, 30, 18, 19, 3, fill: paper) }
        else { oval(17, 22, 35, 35, fill: color); oval(27, 32, 15, 15, fill: paper) }
        polygon(trim ? [(48, 39), (85, 39), (85, 58), (76, 58), (76, 48), (66, 48), (66, 62), (57, 62), (57, 48), (48, 48)]
          : [(48, 39), (82, 39), (82, 48), (74, 48), (74, 57), (66, 57), (66, 48), (48, 48)], fill: color)
      case .watch:
        box(38, 12, 22, 72, 5, fill: color)
        if shape { box(23, 25, 52, 49, 9, fill: pale); box(31, 33, 36, 33, 5, fill: white) }
        else { oval(23, 27, 52, 45, fill: pale); oval(31, 34, 36, 31, fill: white) }
        line(trim ? [(37, 53), (49, 50), (55, 59)] : [(49, 39), (49, 50), (60, 50)])
      case .lantern:
        box(shape ? 31 : 38, shape ? 8 : 13, shape ? 35 : 21, shape ? 24 : 18, 8, fill: color)
        if shape { box(38, 13, 21, 15, 4, fill: paper) }
        box(28, 26, 41, 52, 8, fill: color)
        box(34, 36, 29, 33, 6, fill: pale)
        if trim { oval(40, 43, 18, 18, fill: white); line([(39, 63), (58, 63)]) }
        else { polygon([(48, 42), (54, 52), (54, 61), (43, 61), (43, 54)], fill: white) }
        box(25, 69, 47, 9, 4, fill: color)
      case .bowlingPin:
        form(fill: color) { p in
          p.move(to: CGPoint(x: 49, y: 12))
          p.addQuadCurve(to: CGPoint(x: 57, y: 39), control: CGPoint(x: 66, y: 19))
          p.addQuadCurve(to: CGPoint(x: 64, y: 80), control: CGPoint(x: shape ? 90 : 77, y: 71))
          p.addQuadCurve(to: CGPoint(x: 34, y: 80), control: CGPoint(x: 49, y: 85))
          p.addQuadCurve(to: CGPoint(x: 41, y: 39), control: CGPoint(x: shape ? 8 : 21, y: 70))
          p.addQuadCurve(to: CGPoint(x: 49, y: 12), control: CGPoint(x: 33, y: 19))
        }
        box(40, 35, 18, 8, 3, fill: white)
        if trim { box(39, 47, 20, 8, 3, fill: white) }
        else { line([(40, 48), (58, 48)]) }
      case .teapot:
        oval(61, 32, 25, 26, fill: color)
        oval(67, 37, 13, 15, fill: paper)
        polygon(shape ? [(26, 49), (16, 26), (8, 29), (17, 56), (29, 63)]
          : [(26, 52), (16, 39), (9, 43), (19, 62), (31, 65)], fill: color)
        oval(23, 31, 51, 45, fill: color)
        box(33, 27, 32, 8, 4, fill: pale)
        if trim { box(38, 15, 22, 13, 4, fill: color) }
        else { oval(43, 17, 11, 11, fill: color) }
      case .controller:
        polygon([(16, 32), (33, 28), (66, 28), (82, 34), (89, 62),
          (80, 72), (63, 59), (35, 59), (20, 72), (10, 62)], fill: color)
        if shape { oval(15, 28, 33, 31, fill: pale) }
        line([(23, 44), (39, 44)])
        line([(31, 36), (31, 52)])
        if trim { oval(55, 38, 10, 10, fill: white); oval(69, 38, 10, 10, fill: white) }
        else { dots([(66, 38), (73, 45), (66, 52), (59, 45)]) }
      case .hamburger:
        box(16, 56, 66, 19, 9, fill: pale)
        box(13, 48, 72, 13, 5, fill: color)
        form(fill: pale) { p in
          p.move(to: CGPoint(x: 14, y: 48))
          p.addQuadCurve(to: CGPoint(x: 84, y: 48), control: CGPoint(x: 49, y: shape ? -17 : 1))
          p.addLine(to: CGPoint(x: 14, y: 48))
        }
        line([(19, 56), (31, 51), (44, 56), (58, 51), (74, 55)])
        if trim { polygon([(20, 55), (70, 51), (57, 66), (41, 56)], fill: white) }
        else { dots([(39, 34), (52, 29), (64, 37)]) }
      }
      if !intrinsic { drawLegacyTag() }
    }

    private func drawLegacyTag() {
      // Same-group variants differ by the large mark. The other group also has ribbon tails.
      if object.detail >= 2 {
        polygon([(70, 78), (73, 94), (81, 89), (89, 94), (91, 77)], fill: color)
      }
      oval(66, 63, 28, 25, fill: white)
      switch object.detail {
      case 1: polygon([(80, 68), (88, 82), (72, 82)], fill: color)
      case 2: box(73, 69, 14, 13, 1, fill: color)
      case 3:
        polygon([(80, 67), (83, 73), (90, 74), (85, 78), (87, 85),
          (80, 82), (73, 85), (75, 78), (70, 74), (77, 73)], fill: color)
      default: oval(73, 69, 14, 14, fill: color)
      }
    }

    private func form(fill: Color, build: (inout Path) -> Void) {
      var path = Path()
      build(&path)
      path.closeSubpath()
      paint(path, fill: fill)
    }

    private func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ radius: CGFloat, fill: Color) {
      paint(Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: radius), fill: fill)
    }

    private func oval(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, fill: Color) {
      paint(Path(ellipseIn: CGRect(x: x, y: y, width: w, height: h)), fill: fill)
    }

    private func dots(_ points: [(CGFloat, CGFloat)]) {
      for (x, y) in points {
        context.fill(Path(ellipseIn: CGRect(x: x - 1.9, y: y - 1.9, width: 3.8, height: 3.8)), with: .color(ink))
      }
    }

    private func polygon(_ points: [(CGFloat, CGFloat)], fill: Color) {
      form(fill: fill) { $0.addLines(points.map { CGPoint(x: $0.0, y: $0.1) }) }
    }

    private func line(_ points: [(CGFloat, CGFloat)]) {
      context.stroke(Path { $0.addLines(points.map { CGPoint(x: $0.0, y: $0.1) }) },
        with: .color(ink), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
    }

    private func paint(_ path: Path, fill: Color) {
      context.fill(path, with: .color(fill))
      context.stroke(path, with: .color(ink), style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
    }
  }
}
