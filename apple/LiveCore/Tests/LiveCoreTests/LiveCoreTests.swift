import XCTest
@testable import LiveCore

final class LiveCoreTests: XCTestCase {
    struct Vector: Decodable {
        struct Expect: Decodable {
            var scoreA: Int
            var scoreB: Int
            var servingSide: String
            var server: String
            var serverNumber: Int?
            var over: Bool
            var winner: String?
            var call: String
            var gamePoint: Bool
            var rallies: Int
            var elapsedSec: Int
        }
        var setup: LiveSetup
        var events: [LiveEvent]
        var expect: Expect
    }

    /// 150 games recorded from js/live-score.js (tests in the web repo make them).
    func testEngineMatchesTheWebApp() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "engine-vectors", withExtension: "json", subdirectory: "Fixtures"))
        let vectors = try JSONDecoder().decode([Vector].self, from: Data(contentsOf: url))
        XCTAssertEqual(vectors.count, 150)
        for (i, v) in vectors.enumerated() {
            let s = LiveEngine.replay(v.setup, v.events)
            let e = v.expect
            XCTAssertEqual(s.scoreA, e.scoreA, "game \(i) scoreA")
            XCTAssertEqual(s.scoreB, e.scoreB, "game \(i) scoreB")
            XCTAssertEqual(s.servingSide.rawValue, e.servingSide, "game \(i) servingSide")
            XCTAssertEqual(s.server, e.server, "game \(i) server")
            XCTAssertEqual(s.serverNumber, e.serverNumber, "game \(i) serverNumber")
            XCTAssertEqual(s.over, e.over, "game \(i) over")
            XCTAssertEqual(s.winner?.rawValue, e.winner, "game \(i) winner")
            XCTAssertEqual(s.call, e.call, "game \(i) call")
            XCTAssertEqual(s.gamePoint, e.gamePoint, "game \(i) gamePoint")
            XCTAssertEqual(s.rallies, e.rallies, "game \(i) rallies")
            XCTAssertEqual(s.elapsedSec, e.elapsedSec, "game \(i) elapsedSec")
        }
    }

    func testDecodesWhatTheBackendSends() throws {
        let json = """
        {"live":{"requestId":"r1","setup":{"format":"Doubles","sideA":["Noah Johnsen","Jon Jenson"],"sideB":["Jared Cave","Magus Adam"],
        "firstServingSide":"A","target":11,"startedAt":1764500000000,"colors":{"A":"#C8FF2E","B":"#2EE6FF"},
        "teams":{"A":{"id":"t1","name":"Dink Dynasty"},"B":null},"oddsA":0.61,"bracket":{"id":"b1","match":"m1"}},
        "events":[{"result":"Point","at":1764500003000,"id":"abc"},{"result":"Fault","at":1764500009000,"by":"watch"}],
        "saved":null},"updatedAt":"2026-11-30T16:00:00.000Z","version":"1764500009000-42"}
        """
        let rec = try JSONDecoder().decode(LiveRecord.self, from: Data(json.utf8))
        let live = try XCTUnwrap(rec.live)
        XCTAssertEqual(live.setup.label(.a), "Dink Dynasty")
        XCTAssertEqual(live.setup.label(.b), "Jared & Magus")
        XCTAssertEqual(live.setup.colorHex(.b), "#2EE6FF")
        XCTAssertEqual(live.events.last?.by, "watch")
        let s = LiveEngine.replay(live.setup, live.events)
        XCTAssertEqual(s.call, "0-1-1") // A scores, then A's only server faults: side out to B
        let empty = try JSONDecoder().decode(LiveRecord.self, from: Data(#"{"live":null,"updatedAt":null,"version":"none"}"#.utf8))
        XCTAssertNil(empty.live)
    }

    func testRallyChange() {
        let setup = LiveSetup(format: "Doubles", sideA: ["A1", "A2"], sideB: ["B1", "B2"], firstServingSide: "A", target: 11, startedAt: 0)
        var events: [LiveEvent] = []
        func add(_ r: String) -> RallyChange {
            let before = LiveEngine.replay(setup, events)
            events.append(LiveEvent(result: r, at: Double(events.count) * 1000))
            return RallyChange.between(before, LiveEngine.replay(setup, events))
        }
        XCTAssertEqual(add("Point"), .point)
        XCTAssertEqual(add("Fault"), .sideOut) // 0-0-2 start: one server, so a fault is a side out
        XCTAssertEqual(add("Fault"), .secondServer)
        XCTAssertEqual(add("Fault"), .sideOut)
        for _ in 0..<9 { _ = add("Point") }
        XCTAssertEqual(LiveEngine.replay(setup, events).call, "10-0-1")
        XCTAssertTrue(LiveEngine.replay(setup, events).gamePoint)
        XCTAssertEqual(add("Point"), .gameOver)
    }

    func testDecodesTheLeaderboard() throws {
        let json = #"[{"PlayerId":"p2","Name":"Alex Rivera","Elo":1184,"GamesPlayed":20,"Wins":14,"Losses":6,"Archived":false,"WinPct":0.7,"IsProvisional":false,"Confidence":88},{"Name":"Sam","Elo":1000,"Wins":0,"Losses":1,"IsProvisional":true}]"#
        let rows = try JSONDecoder().decode([LeaderboardRow].self, from: Data(json.utf8))
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0].shortName, "Alex R.")
        XCTAssertEqual(rows[0].rating, 1184)
        XCTAssertEqual(rows[0].wins, 14)
        XCTAssertFalse(rows[0].provisional)
        XCTAssertEqual(rows[1].shortName, "Sam")
        XCTAssertTrue(rows[1].provisional)
    }

    /// Practice games: made-up players, the league's rules, rematch swaps ends.
    func testPracticeGame() {
        let game = DemoGame.newGame(at: 0)
        XCTAssertTrue(DemoGame.isPractice(game))
        XCTAssertFalse(DemoGame.isPractice(nil))
        XCTAssertEqual(game.setup.label(.a), "Alex & Sam")
        XCTAssertEqual(LiveEngine.replay(game.setup, game.events).call, "0-0-2")

        // The App Store screenshot scenes (same answers as js/live-score.js).
        func play(_ taps: String) -> LiveState { LiveEngine.replay(game.setup, DemoGame.events(taps, startedAt: 0)) }
        let mid = play("PPFPFFPPPFFPPFPFPPFFPP")
        XCTAssertEqual(mid.call, "6-7-1")
        XCTAssertEqual(mid.server, "Jordan Blake")
        let gamePoint = play("PPFPFFPPPFFPPFPFPPFFPPFFPPP")
        XCTAssertEqual(gamePoint.call, "10-6-1")
        XCTAssertTrue(gamePoint.gamePoint)
        let finished = play("PPFPFFPPPFFPPFPFPPFFPPFFPPPP")
        XCTAssertTrue(finished.over)
        XCTAssertEqual(finished.winner, .a)
        XCTAssertEqual(DemoGame.events("P x F", startedAt: 0).map(\.result), ["Point", "Fault"])

        var played = game
        played.events = DemoGame.events("PPFPFFPPPFFPPFPFPPFFPPFFPPPP", startedAt: 0)
        let next = DemoGame.rematch(played, at: 5_000)
        XCTAssertEqual(next.setup.sideA, game.setup.sideB)
        XCTAssertEqual(next.setup.sideB, game.setup.sideA)
        XCTAssertEqual(next.setup.colors?.a, "#2EE6FF")
        XCTAssertEqual(next.setup.firstServingSide, "A") // the losers, now side A, serve first
        XCTAssertTrue(next.events.isEmpty)
        XCTAssertNotEqual(next.requestId, game.requestId)
        XCTAssertEqual(LiveEngine.replay(next.setup, []).server, "Jordan Blake")

        let singles = DemoGame.newGame(format: "Singles", at: 0)
        XCTAssertEqual(LiveEngine.replay(singles.setup, []).call, "0-0")
    }
}
