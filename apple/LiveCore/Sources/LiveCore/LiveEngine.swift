import Foundation

/// Swift copy of the web app's rules engine (js/live-score.js replayLiveGame,
/// and liveReplay in Code.gs). Traditional side-out scoring, game to
/// `setup.target` (11 by default), win by 2. The event list is the only
/// state: everything here is rebuilt by replaying it, so Undo is removeLast().
/// LiveCoreTests replays 150 games recorded from the JavaScript engine and
/// checks every field matches.
public struct LiveState: Sendable, Equatable {
    public var target: Int
    public var doubles: Bool
    public var scoreA: Int
    public var scoreB: Int
    public var servingSide: Side
    public var server: String
    /// 1 or 2 in doubles, nil in singles.
    public var serverNumber: Int?
    public var rallies: Int
    public var over: Bool
    public var winner: Side?
    /// "6-0-2" in doubles, "6-0" in singles (serving side's score first).
    public var call: String
    /// The serving side wins the game if it wins this rally.
    public var gamePoint: Bool
    public var elapsedSec: Int

    public var receivingSide: Side { servingSide.other }

    public func score(_ side: Side) -> Int { side == .a ? scoreA : scoreB }
}

public enum LiveEngine {
    public static let defaultTarget = 11

    public static func isOver(_ a: Int, _ b: Int, target: Int) -> Bool {
        max(a, b) >= target && abs(a - b) >= 2
    }

    /// Who stands in each side's right-hand service court for these scores.
    /// In doubles the player who started on the right is back on the right
    /// whenever their side's score is even.
    public static func rightCourt(_ setup: LiveSetup, side: Side, scoreA: Int, scoreB: Int, servingSide: Side) -> String? {
        let team = setup.team(side)
        if !setup.isDoubles {
            let serving = servingSide == .a ? scoreA : scoreB
            return serving % 2 == 0 ? team.first : nil
        }
        let own = side == .a ? scoreA : scoreB
        return own % 2 == 0 ? team.first : (team.count > 1 ? team[1] : team.first)
    }

    public static func replay(_ setup: LiveSetup, _ events: [LiveEvent]) -> LiveState {
        let doubles = setup.isDoubles
        let target = (setup.target ?? 0) > 0 ? setup.target! : defaultTarget
        var scoreA = 0
        var scoreB = 0
        var servingSide: Side = setup.firstServingSide == "B" ? .b : .a
        // "0-0-2": the side that serves first only gets one server on its first turn.
        var serverNumber: Int? = doubles ? 2 : nil
        var server = setup.team(servingSide).first ?? ""
        var lastElapsed = 0
        var rallies = 0
        let startedAt = setup.startedAt ?? 0

        for ev in events {
            if isOver(scoreA, scoreB, target: target) { break } // taps after the end are ignored
            let elapsed = Int((((ev.at) - startedAt) / 1000).rounded(.toNearestOrAwayFromZero))
            lastElapsed = max(lastElapsed, elapsed)
            if ev.result == "Point" {
                if servingSide == .a { scoreA += 1 } else { scoreB += 1 }
            } else if doubles && serverNumber == 1 {
                serverNumber = 2
                let team = setup.team(servingSide)
                server = team.first(where: { $0 != server }) ?? server
            } else {
                servingSide = servingSide.other
                serverNumber = doubles ? 1 : nil
                server = doubles
                    ? (rightCourt(setup, side: servingSide, scoreA: scoreA, scoreB: scoreB, servingSide: servingSide) ?? "")
                    : (setup.team(servingSide).first ?? "")
            }
            rallies += 1
        }

        let over = isOver(scoreA, scoreB, target: target)
        let serving = servingSide == .a ? scoreA : scoreB
        let receiving = servingSide == .a ? scoreB : scoreA
        var parts = [serving, receiving]
        if doubles, let n = serverNumber { parts.append(n) }
        return LiveState(
            target: target,
            doubles: doubles,
            scoreA: scoreA,
            scoreB: scoreB,
            servingSide: servingSide,
            server: server,
            serverNumber: serverNumber,
            rallies: rallies,
            over: over,
            winner: over ? (scoreA > scoreB ? .a : .b) : nil,
            call: parts.map { String($0) }.joined(separator: "-"),
            gamePoint: !over && serving + 1 >= target && serving + 1 - receiving >= 2,
            elapsedSec: lastElapsed
        )
    }
}

/// What changed between two states, for haptics and the little caption.
public enum RallyChange: Equatable, Sendable {
    case point, secondServer, sideOut, gamePoint, gameOver, undo, none

    public static func between(_ before: LiveState?, _ after: LiveState) -> RallyChange {
        guard let before else { return .none }
        if after.rallies < before.rallies { return .undo }
        if after.rallies == before.rallies { return .none }
        if after.over { return .gameOver }
        if after.gamePoint && !before.gamePoint { return .gamePoint }
        if after.servingSide != before.servingSide { return .sideOut }
        if after.server != before.server { return .secondServer }
        return .point
    }
}
