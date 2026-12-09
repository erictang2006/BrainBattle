import XCTest

@testable import BrainBattle

final class OddOneOutTests: XCTestCase {
  private func game(submitted: [String] = [], reveal: Bool = false) throws -> OddGame {
    var json: [String: Any] = [
      "round": 1, "level": 1, "startsAt": 1000, "deadline": 11000,
      "puzzle": [
        "columns": 3, "timeMs": 10000,
        "tiles": (0..<9).map { ["glyph": $0 == 4 ? "square" : "circle", "rotation": 0] },
      ],
      "submitted": submitted, "players": [],
    ]
    if reveal { json["reveal"] = ["answer": 4, "results": []] }
    return try JSONDecoder().decode(
      OddGame.self, from: JSONSerialization.data(withJSONObject: json))
  }
  func testDeadlineAndSubmissionLockUseServerClock() throws {
    let g = try game()
    XCTAssertFalse(g.canAnswer(playerID: "a", at: 999))
    XCTAssertTrue(g.canAnswer(playerID: "a", at: 1000))
    XCTAssertTrue(g.canAnswer(playerID: "a", at: 10999))
    XCTAssertFalse(g.canAnswer(playerID: "a", at: 11000))
    XCTAssertFalse(try game(submitted: ["a"]).canAnswer(playerID: "a", at: 2000))
    XCTAssertFalse(try game(reveal: true).canAnswer(playerID: "a", at: 2000))
    let clock = ServerClock(serverMilliseconds: 1000, uptime: 10)
    XCTAssertFalse(g.canAnswer(playerID: "a", at: clock.milliseconds(uptime: 20)))
  }
  func testNativeContractRetainsGlyphsAndSendsOnlyTileAndRound() throws {
    let g = try game()
    XCTAssertEqual(g.puzzle?.tiles.count, 9)
    XCTAssertEqual(g.puzzle?.tiles[4].glyph, "square")
    let command = OddCommand(round: 3, tile: 8, submissionId: UUID().uuidString)
    let data = try JSONEncoder().encode(command)
    let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(Set(object.keys), ["action", "round", "tile", "submissionId"])
    XCTAssertEqual(
      try JSONDecoder().decode(OddCommand.self, from: data).submissionId, command.submissionId)
  }
}
