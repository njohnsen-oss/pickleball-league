import Foundation

/// Practice games (demo mode, Phase 14). Scored on the watch only and never
/// sent to the league, with made-up players, so anyone can try the app without
/// a passcode: a new player, a friend, or Apple's App Review.
public enum DemoGame {
    public static let source = "demo"

    public static func setup(format: String = "Doubles", startedAt: Double) -> LiveSetup {
        let doubles = format == "Doubles"
        return LiveSetup(
            format: doubles ? "Doubles" : "Singles",
            sideA: doubles ? ["Alex Rivera", "Sam Lee"] : ["Alex Rivera"],
            sideB: doubles ? ["Jordan Blake", "Riley Chen"] : ["Jordan Blake"],
            firstServingSide: "A",
            target: LiveEngine.defaultTarget,
            startedAt: startedAt,
            colors: SidePair(a: "#C8FF2E", b: "#2EE6FF"),
            from: source
        )
    }

    public static func newGame(format: String = "Doubles", at now: Double) -> LiveGame {
        LiveGame(requestId: "\(source)-\(Int(now))", setup: setup(format: format, startedAt: now), events: [])
    }

    /// The league's Rematch rules: the sides swap ends and the side that lost
    /// serves first.
    public static func rematch(_ game: LiveGame, at now: Double) -> LiveGame {
        let finished = LiveEngine.replay(game.setup, game.events)
        var next = game.setup
        next.sideA = game.setup.sideB
        next.sideB = game.setup.sideA
        if let colors = game.setup.colors { next.colors = SidePair(a: colors.b, b: colors.a) }
        if let teams = game.setup.teams { next.teams = SidePair(a: teams.b, b: teams.a) }
        // The old side A is the new side B, so "A won" means the new side A lost.
        next.firstServingSide = finished.winner == .a ? "A" : "B"
        next.startedAt = now
        return LiveGame(requestId: "\(source)-\(Int(now))", setup: next, events: [])
    }

    /// Rallies from a string of taps, "P" for Point and "F" for Fault, one
    /// every `seconds`. Used for App Store screenshots and tests.
    public static func events(_ taps: String, startedAt: Double, every seconds: Double = 20) -> [LiveEvent] {
        taps.filter { $0 == "P" || $0 == "F" }.enumerated().map { i, tap in
            LiveEvent(result: tap == "P" ? "Point" : "Fault", at: startedAt + Double(i + 1) * seconds * 1000, by: source)
        }
    }

    public static func isPractice(_ game: LiveGame?) -> Bool {
        game?.setup.from == source
    }
}
