import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The league backend (the same one the site uses).
public enum LeagueConfig {
    /// The live league. Settings on the watch can point at another one (TEST).
    public static let defaultURL = URL(string: "https://tgrolwvczrxyaywkvhmn.supabase.co/functions/v1/league")!

    /// Phase 10: the league moved from Apps Script to Supabase. A watch that
    /// saved the old live link follows the league to the new one.
    public static let movedURLs: Set<String> = [
        "https://script.google.com/macros/s/AKfycby4AkdoS5sUBVfoRsmD1oiY-SwxYwbqsA3NgEvfsmVCDAK1oFNXjHRRm_6bjV-dA3QA/exec",
    ]

    /// The saved link, or nil when there is none or it's an old one.
    public static func savedURL(_ saved: String?) -> String? {
        guard let saved, !saved.isEmpty, !movedURLs.contains(saved) else { return nil }
        return saved
    }
}

public enum LeagueError: LocalizedError, Equatable {
    case server(String)
    case badResponse

    public var errorDescription: String? {
        switch self {
        case .server(let message): return message
        case .badResponse: return "The league didn't answer properly. Try again."
        }
    }
}

/// Talks to the backend. Reads (getLive) need no passcode; taps, saves and
/// rematches need the admin or scorekeeper passcode.
public struct LeagueAPI: Sendable {
    public var baseURL: URL
    public var passcode: String
    public var session: URLSession

    public init(baseURL: URL = LeagueConfig.defaultURL, passcode: String = "", session: URLSession = .shared) {
        self.baseURL = baseURL
        self.passcode = passcode
        self.session = session
    }

    /// The live game. With `since`, the backend holds the request open until
    /// the game changes (or about 5 seconds pass), like the TV does.
    public func getLive(since: String? = nil) async throws -> LiveRecord {
        var parts = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        var items = [URLQueryItem(name: "action", value: "getLive"),
                     URLQueryItem(name: "_", value: String(Int(Date().timeIntervalSince1970 * 1000)))]
        if let since, !since.isEmpty { items.append(URLQueryItem(name: "since", value: since)) }
        parts.queryItems = items
        var request = URLRequest(url: parts.url!)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 15
        let (data, _) = try await session.data(for: request)
        if let err = try? JSONDecoder().decode(ErrorOnly.self, from: data), let message = err.error {
            throw LeagueError.server(message)
        }
        do {
            return try JSONDecoder().decode(LiveRecord.self, from: data)
        } catch {
            throw LeagueError.badResponse
        }
    }

    /// The standings, best first (provisional players after the ranked ones).
    public func getLeaderboard() async throws -> [LeaderboardRow] {
        var parts = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "action", value: "getLeaderboard")]
        var request = URLRequest(url: parts.url!)
        request.timeoutInterval = 15
        let (data, _) = try await session.data(for: request)
        if let err = try? JSONDecoder().decode(ErrorOnly.self, from: data), let message = err.error {
            throw LeagueError.server(message)
        }
        do {
            return try JSONDecoder().decode([LeaderboardRow].self, from: data)
        } catch {
            throw LeagueError.badResponse
        }
    }

    /// "Point", "Fault", "Undo", "Score", "Save" or "Rematch".
    public func tap(_ tap: String, tapId: String = UUID().uuidString) async throws -> TapResponse {
        try await post(["action": "liveTap", "tap": tap, "tapId": tapId])
    }

    public func save() async throws -> TapResponse {
        try await post(["action": "liveSave"])
    }

    public func rematch() async throws -> TapResponse {
        try await post(["action": "liveRematch"])
    }

    func post(_ fields: [String: String]) async throws -> TapResponse {
        var body = fields
        body["passcode"] = passcode
        var request = URLRequest(url: baseURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        request.timeoutInterval = 30 // a save recomputes ratings on the server
        let (data, _) = try await session.data(for: request)
        guard let res = try? JSONDecoder().decode(TapResponse.self, from: data) else { throw LeagueError.badResponse }
        if let message = res.error { throw LeagueError.server(res.text ?? message) }
        return res
    }

    struct ErrorOnly: Decodable { var error: String? }
}
