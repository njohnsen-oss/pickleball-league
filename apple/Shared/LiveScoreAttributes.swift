#if os(iOS)
import ActivityKit
import Foundation
import LiveCore

/// The lock-screen and Dynamic Island live score (a Live Activity). The
/// iPhone app starts and updates it; the widgets extension draws it.
struct LiveScoreAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var labelA: String
        var labelB: String
        var scoreA: Int
        var scoreB: Int
        /// "6-4-2": the serving side's score first.
        var call: String
        var server: String
        var servingA: Bool
        var gamePoint: Bool
        var over: Bool
        var colorA: String
        var colorB: String
    }

    var gameId: String
    var practice: Bool
}

extension LiveScoreAttributes.ContentState {
    init(game: LiveGame, state: LiveState) {
        self.init(
            labelA: game.setup.label(.a),
            labelB: game.setup.label(.b),
            scoreA: state.scoreA,
            scoreB: state.scoreB,
            call: state.call,
            server: firstName(state.server),
            servingA: state.servingSide == .a,
            gamePoint: state.gamePoint,
            over: state.over,
            colorA: game.setup.colorHex(.a) ?? "#C8FF2E",
            colorB: game.setup.colorHex(.b) ?? "#2EE6FF"
        )
    }

    /// "Alex & Sam win 11-6" once the game is over.
    var winnerLine: String {
        let aWon = scoreA > scoreB
        return "\(aWon ? labelA : labelB) win \(max(scoreA, scoreB))-\(min(scoreA, scoreB))"
    }
}
#endif
