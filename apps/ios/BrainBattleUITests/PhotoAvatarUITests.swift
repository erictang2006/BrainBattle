import XCTest

/// Use the disposable scripts/photo-avatar-fixture.ts API.
@MainActor final class PhotoAvatarUITests: XCTestCase {
  func testPhotoPickerCanBeCanceledAndPresetsRemainAvailable() {
    let app = XCUIApplication()
    app.launchArguments = [
      "-debug.apiOrigin", "http://127.0.0.1:4028", "-debug.webOrigin", "http://127.0.0.1:4028",
    ]
    continueAfterFailure = false
    app.launch()
    let onboarding = app.textFields["onboardingName"]
    if onboarding.waitForExistence(timeout: 5) {
      onboarding.tap()
      onboarding.typeText("Avatar Tester")
      app.buttons["onboardingContinue"].tap()
    }
    let profile = app.buttons["openProfile"]
    XCTAssertTrue(profile.waitForExistence(timeout: 12))
    profile.tap()
    let photos = app.buttons["Choose from Photos"]
    XCTAssertTrue(photos.waitForExistence(timeout: 8))
    reveal(photos, app)
    XCTAssertTrue(app.buttons["Take a Photo"].exists)
    photos.tap()
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 6))
    cancel.tap()
    XCTAssertTrue(photos.waitForExistence(timeout: 6))
    XCTAssertFalse(app.buttons["Remove Custom Photo"].exists)
    let preset = app.buttons["avatar.owl"]
    reveal(preset, app)
    preset.tap()
    XCTAssertTrue(preset.isSelected)
  }

  private func reveal(_ element: XCUIElement, _ app: XCUIApplication) {
    for _ in 0..<8 {
      if element.isHittable { return }
      app.swipeUp()
    }
    XCTAssertTrue(element.isHittable)
  }
}
