import ImageIO
import UIKit
import XCTest

@testable import BrainBattle

final class PhotoAvatarTests: XCTestCase {
  @MainActor func testCropFillsTheSquareAndExportsAMetadataFreeJPEG() throws {
    let original = UIGraphicsImageRenderer(size: CGSize(width: 320, height: 180)).image { _ in
      UIColor.systemTeal.setFill()
      UIRectFill(CGRect(x: 0, y: 0, width: 320, height: 180))
    }
    let offset = AvatarPhotoProcessing.frame(for: original.size, side: 256, zoom: 2, x: 1, y: -1)
    XCTAssertGreaterThanOrEqual(offset.maxX, 256)
    XCTAssertGreaterThanOrEqual(offset.maxY, 256)
    XCTAssertLessThanOrEqual(offset.minX, 0)
    XCTAssertLessThanOrEqual(offset.minY, 0)
    let output = try XCTUnwrap(AvatarPhotoProcessing.jpeg(original, zoom: 2, x: 1, y: -1))
    XCTAssertLessThanOrEqual(output.count, 60 * 1024)
    let source = try XCTUnwrap(CGImageSourceCreateWithData(output as CFData, nil))
    let props = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
    XCTAssertEqual(props[kCGImagePropertyPixelWidth] as? Int, 256)
    XCTAssertEqual(props[kCGImagePropertyPixelHeight] as? Int, 256)
    XCTAssertNil(props[kCGImagePropertyGPSDictionary])
    XCTAssertEqual(CGImageSourceGetCount(source), 1)
  }
}
