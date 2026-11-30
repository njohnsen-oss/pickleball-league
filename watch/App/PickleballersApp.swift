import SwiftUI

@main
struct PickleballersApp: App {
    @StateObject private var store = LiveStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .tint(Arena.lime)
        }
        .onChange(of: scenePhase) { _, phase in
            // Follow the game only while the app is on screen; the watch face
            // complication keeps itself up to date on its own schedule.
            if phase == .active { store.startFollowing() } else { store.stopFollowing() }
        }
    }
}
