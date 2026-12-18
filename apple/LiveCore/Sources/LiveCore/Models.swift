import Foundation

/// The two sides of a game, as the web app names them.
public enum Side: String, Codable, Sendable {
    case a = "A"
    case b = "B"

    public var other: Side { self == .a ? .b : .a }
}

/// What `getLive` returns: the game the phone (or a watch) has on the TV link.
public struct LiveRecord: Codable, Sendable, Equatable {
    public var live: LiveGame?
    public var updatedAt: String?
    public var version: String

    public init(live: LiveGame?, updatedAt: String? = nil, version: String) {
        self.live = live
        self.updatedAt = updatedAt
        self.version = version
    }
}

public struct LiveGame: Codable, Sendable, Equatable {
    public var requestId: String
    public var setup: LiveSetup
    public var events: [LiveEvent]
    public var saved: SavedInfo?

    public init(requestId: String, setup: LiveSetup, events: [LiveEvent], saved: SavedInfo? = nil) {
        self.requestId = requestId
        self.setup = setup
        self.events = events
        self.saved = saved
    }
}

public struct LiveSetup: Codable, Sendable, Equatable {
    public var format: String
    public var sideA: [String]
    public var sideB: [String]
    public var firstServingSide: String?
    public var target: Int?
    public var startedAt: Double?
    public var colors: SidePair<String>?
    public var teams: SidePair<TeamRef?>?
    public var from: String?

    public init(format: String, sideA: [String], sideB: [String], firstServingSide: String? = "A", target: Int? = 11,
                startedAt: Double? = nil, colors: SidePair<String>? = nil, teams: SidePair<TeamRef?>? = nil, from: String? = nil) {
        self.format = format
        self.sideA = sideA
        self.sideB = sideB
        self.firstServingSide = firstServingSide
        self.target = target
        self.startedAt = startedAt
        self.colors = colors
        self.teams = teams
        self.from = from
    }

    public var isDoubles: Bool { format == "Doubles" }

    public func team(_ side: Side) -> [String] { side == .a ? sideA : sideB }

    /// The set team's name, or the players' first names ("Noah & Jon").
    public func label(_ side: Side) -> String {
        if let teams, let ref = teams[side], let name = ref.name, !name.isEmpty { return name }
        return team(side).map(firstName).joined(separator: " & ")
    }

    public func colorHex(_ side: Side) -> String? { colors?[side] }
}

/// `{ "A": …, "B": … }` in the web app's JSON.
public struct SidePair<Value: Codable & Sendable & Equatable>: Codable, Sendable, Equatable {
    public var a: Value
    public var b: Value

    enum CodingKeys: String, CodingKey { case a = "A", b = "B" }

    public init(a: Value, b: Value) {
        self.a = a
        self.b = b
    }

    public subscript(side: Side) -> Value { side == .a ? a : b }
}

public struct TeamRef: Codable, Sendable, Equatable {
    public var id: String?
    public var name: String?

    public init(id: String? = nil, name: String? = nil) {
        self.id = id
        self.name = name
    }
}

/// One rally. `result` is "Point" (the serving side won it) or "Fault".
public struct LiveEvent: Codable, Sendable, Equatable {
    public var result: String
    public var at: Double
    public var by: String?
    public var id: String?

    public init(result: String, at: Double, by: String? = nil, id: String? = nil) {
        self.result = result
        self.at = at
        self.by = by
        self.id = id
    }
}

public struct SavedInfo: Codable, Sendable, Equatable {
    public var gameId: String?
    public var by: String?
    public var deltaA: Double?
    public var deltaB: Double?
    public var bracketOnly: Bool?
}

/// What liveTap / liveSave / liveRematch answer. `text` is always there and
/// is written to be shown as is on a watch.
public struct TapResponse: Codable, Sendable {
    public var ok: Bool?
    public var error: String?
    public var text: String?
    public var version: String?
    public var call: String?
    public var over: Bool?
    public var saved: SavedInfo?
}

/// One row of `getLeaderboard` (the fields the widgets show).
public struct LeaderboardRow: Codable, Sendable, Equatable {
    public var name: String
    public var rating: Double
    public var wins: Int
    public var losses: Int
    public var provisional: Bool

    enum CodingKeys: String, CodingKey {
        case name = "Name", rating = "Elo", wins = "Wins", losses = "Losses", provisional = "IsProvisional"
    }

    public init(name: String, rating: Double, wins: Int, losses: Int, provisional: Bool = false) {
        self.name = name
        self.rating = rating
        self.wins = wins
        self.losses = losses
        self.provisional = provisional
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        rating = (try? c.decode(Double.self, forKey: .rating)) ?? 1000
        wins = (try? c.decode(Int.self, forKey: .wins)) ?? 0
        losses = (try? c.decode(Int.self, forKey: .losses)) ?? 0
        provisional = (try? c.decode(Bool.self, forKey: .provisional)) ?? false
    }

    /// "Jamie C." (first name and last initial), like the site's podium.
    public var shortName: String {
        let parts = name.split(separator: " ")
        guard parts.count > 1, let initial = parts.last?.first else { return name }
        return "\(parts[0]) \(initial)."
    }
}

public func firstName(_ name: String) -> String {
    String(name.split(separator: " ").first ?? Substring(name))
}
