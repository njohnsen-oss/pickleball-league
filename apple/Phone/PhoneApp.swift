import SwiftUI
import LiveCore

/// The Pickleballers iPhone app (Phase 15): the league site in native tabs,
/// a native Score tab with haptics, the live score on the lock screen and
/// Dynamic Island, home and lock screen widgets, and the watch app.
@main
struct PickleballersPhoneApp: App {
    @StateObject private var store = LiveStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootTabs()
                .environmentObject(store)
                .tint(Arena.lime)
                .preferredColorScheme(.dark)
        }
        .onChange(of: scenePhase) { _, phase in
            // Follow the live game while the app is open (the Score tab and
            // the lock-screen score both use it).
            if phase == .active { store.startFollowing() } else { store.stopFollowing() }
        }
    }
}

enum AppTab: Hashable {
    case standings, log, score, history, more
}

struct RootTabs: View {
    @EnvironmentObject var store: LiveStore
    @State private var tab: AppTab = RootTabs.startTab
    @State private var activity = LiveActivityController()

    /// `-startTab score` opens on that tab (the App Store screenshots use it).
    static var startTab: AppTab {
        switch UserDefaults.standard.string(forKey: "startTab") {
        case "score": return .score
        case "log": return .log
        case "history": return .history
        case "more": return .more
        default: return .standings
        }
    }

    var body: some View {
        TabView(selection: $tab) {
            SitePage(page: "index.html")
                .tabItem { Label("Standings", systemImage: "trophy") }
                .tag(AppTab.standings)
            SitePage(page: "log-game.html")
                .tabItem { Label("Log", systemImage: "plus.circle") }
                .tag(AppTab.log)
            ScoreScreen()
                .tabItem { Label("Score", systemImage: "figure.pickleball") }
                .tag(AppTab.score)
            SitePage(page: "history.html")
                .tabItem { Label("History", systemImage: "clock") }
                .tag(AppTab.history)
            MoreScreen()
                .tabItem { Label("More", systemImage: "ellipsis.circle") }
                .tag(AppTab.more)
        }
        // The widgets and the lock-screen score open the Score tab.
        .onOpenURL { url in
            if url.host == "score" { tab = .score }
        }
        .onChange(of: store.record) { _, _ in
            activity.sync(game: store.game, state: store.state, practice: store.isPractice)
        }
        .onAppear { store.startFollowing() }
    }
}

/// A page of the league site, full screen in its tab.
struct SitePage: View {
    @EnvironmentObject var store: LiveStore
    let page: String

    var body: some View {
        WebPage(page: page) { store.adoptPasscode($0) }
            .background(Arena.bg.ignoresSafeArea())
    }
}

struct SiteLink: Identifiable {
    let title: String
    let page: String
    let icon: String
    var id: String { page }
}

struct MoreScreen: View {
    @EnvironmentObject var store: LiveStore
    @State private var showPasscode = false

    private let league = [
        SiteLink(title: "Players", page: "players.html", icon: "person.2"),
        SiteLink(title: "Teams", page: "teams.html", icon: "person.2.crop.square.stack"),
        SiteLink(title: "Brackets", page: "brackets.html", icon: "trophy.circle"),
        SiteLink(title: "Match Up", page: "matchup.html", icon: "arrow.left.arrow.right"),
        SiteLink(title: "Matchmaking", page: "matchmaking.html", icon: "shuffle"),
    ]
    private let app = [
        SiteLink(title: "Site settings", page: "settings.html", icon: "gearshape"),
        SiteLink(title: "Help", page: "support.html", icon: "questionmark.circle"),
        SiteLink(title: "Privacy", page: "privacy.html", icon: "hand.raised"),
    ]

    var body: some View {
        NavigationStack {
            List {
                Section("League") {
                    ForEach(league) { item in link(item) }
                }
                Section("Scoring") {
                    Button {
                        showPasscode = true
                    } label: {
                        Label(store.hasPasscode ? "Passcode saved" : "Enter passcode", systemImage: "key")
                    }
                }
                Section("App") {
                    ForEach(app) { item in link(item) }
                }
            }
            .navigationTitle("More")
            .sheet(isPresented: $showPasscode) { PasscodeSheet() }
        }
    }

    private func link(_ item: SiteLink) -> some View {
        NavigationLink {
            SitePage(page: item.page)
                .navigationTitle(item.title)
                .navigationBarTitleDisplayMode(.inline)
        } label: {
            Label(item.title, systemImage: item.icon)
        }
    }
}

struct PasscodeSheet: View {
    @EnvironmentObject var store: LiveStore
    @Environment(\.dismiss) private var dismiss
    @State private var passcode = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("Passcode", text: $passcode)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } footer: {
                    Text("Your league's admin or scorekeeper passcode, for scoring from the Score tab. It stays in this phone's keychain. Unlocking the site (More > Site settings) fills it in too.")
                }
                Button("Save") {
                    store.saveSettings(passcode: passcode, leagueURL: store.leagueURL)
                    dismiss()
                }
                .disabled(passcode.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .navigationTitle("Passcode")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .onAppear { passcode = store.passcode }
        }
        .presentationDetents([.medium])
    }
}
