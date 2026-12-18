import Foundation
import SwiftUI
import WidgetKit
import LiveCore

/// The live game, for the watch app and the iPhone app's Score tab.
/// Everything they show comes from here. It follows the backend's live
/// game (long-polling getLive like the TV), sends Point / Fault / Undo / Save /
/// Rematch, and shows each tap at once (replayed locally with LiveEngine) while
/// the request is on its way. The backend stays the source of truth: the next
/// getLive answer replaces whatever the watch guessed.
///
/// Practice games (Phase 14) run entirely on the watch: no passcode, nothing
/// sent to the league, made-up players. Launch arguments `-demo YES`,
/// `-demoFormat Singles` and `-demoTaps PPF…` open one already played to a
/// point (the App Store screenshots use them).
@MainActor
final class LiveStore: ObservableObject {
    @Published private(set) var record: LiveRecord?
    @Published private(set) var state: LiveState?
    /// The backend's last message, shown under the buttons ("Side out · 0-1-1").
    @Published private(set) var message: String = ""
    @Published private(set) var messageIsError = false
    @Published private(set) var sending = false
    @Published private(set) var connected = false
    @Published private(set) var isPractice = false
    @Published var passcode: String = Keychain.read("passcode") ?? ""
    @Published var leagueURL: String = LeagueConfig.savedURL(UserDefaults.standard.string(forKey: "leagueURL")) ?? LeagueConfig.defaultURL.absoluteString

    private var followTask: Task<Void, Never>?
    private var lastTapAt = Date.distantPast
    private var optimisticEvents: [LiveEvent]?

    init() {
        let defaults = UserDefaults.standard
        if defaults.bool(forKey: "demo") {
            startPractice(format: defaults.string(forKey: "demoFormat") ?? "Doubles",
                          taps: defaults.string(forKey: "demoTaps") ?? "")
        }
    }

    var hasPasscode: Bool { !passcode.isEmpty }
    var game: LiveGame? { record?.live }

    private var api: LeagueAPI {
        LeagueAPI(baseURL: URL(string: leagueURL) ?? LeagueConfig.defaultURL, passcode: passcode)
    }

    /// The iPhone app picks up the passcode the site was unlocked with.
    func adoptPasscode(_ code: String) {
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != passcode else { return }
        passcode = trimmed
        Keychain.write("passcode", trimmed)
    }

    func saveSettings(passcode: String, leagueURL: String) {
        self.passcode = passcode.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = leagueURL.trimmingCharacters(in: .whitespacesAndNewlines)
        self.leagueURL = url.isEmpty ? LeagueConfig.defaultURL.absoluteString : url
        Keychain.write("passcode", self.passcode)
        UserDefaults.standard.set(self.leagueURL, forKey: "leagueURL")
        record = nil
        restartFollowing()
    }

    // MARK: Following the live game

    func startFollowing() {
        guard followTask == nil, !isPractice else { return }
        followTask = Task { [weak self] in
            var failures = 0
            while !Task.isCancelled {
                guard let self else { return }
                do {
                    let since = self.record?.version
                    let started = Date()
                    let fresh = try await self.api.getLive(since: since)
                    failures = 0
                    self.connected = true
                    self.apply(fresh)
                    // No long poll (or nothing live): don't spin.
                    let quick = Date().timeIntervalSince(started) < 1.5 && fresh.version == since
                    try? await Task.sleep(nanoseconds: (quick || fresh.live == nil) ? 1_500_000_000 : 50_000_000)
                } catch {
                    failures += 1
                    self.connected = false
                    let wait = min(15.0, pow(2.0, Double(min(failures, 4))))
                    try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
                }
            }
        }
    }

    func stopFollowing() {
        followTask?.cancel()
        followTask = nil
    }

    func restartFollowing() {
        stopFollowing()
        startFollowing()
    }

    private func apply(_ fresh: LiveRecord) {
        guard !isPractice else { return } // a league answer arriving late
        let before = state
        let sameGame = fresh.live?.requestId == record?.live?.requestId
        record = fresh
        optimisticEvents = nil
        if let live = fresh.live {
            let after = LiveEngine.replay(live.setup, live.events)
            if sameGame, !sending { Haptics.play(RallyChange.between(before, after)) }
            state = after
        } else {
            state = nil
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: Practice games

    func startPractice(format: String = "Doubles", taps: String = "") {
        stopFollowing()
        let now = Date().timeIntervalSince1970 * 1000
        var practice = DemoGame.newGame(format: format, at: now)
        if !taps.isEmpty { practice.events = DemoGame.events(taps, startedAt: now) }
        isPractice = true
        record = nil
        state = nil
        optimisticEvents = nil
        message = ""
        messageIsError = false
        showPractice(practice)
    }

    func endPractice() {
        isPractice = false
        record = nil
        state = nil
        message = ""
        messageIsError = false
        startFollowing()
    }

    private func showPractice(_ practice: LiveGame) {
        let before = state
        let sameGame = record?.live?.requestId == practice.requestId
        record = LiveRecord(live: practice, version: "practice")
        let after = LiveEngine.replay(practice.setup, practice.events)
        if sameGame { Haptics.play(RallyChange.between(before, after)) }
        state = after
    }

    // MARK: Actions

    func tap(_ result: String) {
        guard isPractice || hasPasscode, let live = game, live.saved == nil, let current = state, !current.over else { return }
        // Two taps closer than this are one tap that bounced.
        guard Date().timeIntervalSince(lastTapAt) > 0.35 else { return }
        lastTapAt = Date()
        if isPractice {
            var next = live
            next.events.append(LiveEvent(result: result, at: Date().timeIntervalSince1970 * 1000, by: DemoGame.source))
            showPractice(next)
            return
        }
        var events = optimisticEvents ?? live.events
        events.append(LiveEvent(result: result, at: Date().timeIntervalSince1970 * 1000, by: "watch"))
        show(events: events, for: live)
        send { try await $0.tap(result) }
    }

    func undo() {
        if isPractice {
            guard var next = game, !next.events.isEmpty else { return }
            next.events.removeLast()
            showPractice(next)
            return
        }
        guard hasPasscode, let live = game, live.saved == nil else { return }
        var events = optimisticEvents ?? live.events
        guard !events.isEmpty else { return }
        events.removeLast()
        show(events: events, for: live)
        send { try await $0.tap("Undo") }
    }

    func saveGame() {
        guard !isPractice, hasPasscode, game != nil else { return }
        message = "Saving…"
        messageIsError = false
        send { try await $0.save() }
    }

    func rematch() {
        if isPractice {
            guard let live = game else { return }
            showPractice(DemoGame.rematch(live, at: Date().timeIntervalSince1970 * 1000))
            return
        }
        guard hasPasscode else { return }
        message = "Starting the rematch…"
        messageIsError = false
        send { try await $0.rematch() }
    }

    func refresh() {
        guard !isPractice else { return }
        Task {
            if let fresh = try? await api.getLive() { apply(fresh) }
        }
    }

    private func show(events: [LiveEvent], for live: LiveGame) {
        let before = state
        let after = LiveEngine.replay(live.setup, events)
        optimisticEvents = events
        state = after
        Haptics.play(RallyChange.between(before, after))
    }

    private func send(_ call: @escaping (LeagueAPI) async throws -> TapResponse) {
        let api = self.api
        sending = true
        Task {
            do {
                let res = try await call(api)
                message = res.text ?? ""
                messageIsError = false
            } catch {
                message = error.localizedDescription
                messageIsError = true
                Haptics.failure()
            }
            sending = false
            // Pick up the backend's version of the game straight away.
            if let fresh = try? await api.getLive() { apply(fresh) }
        }
    }
}
