import SwiftUI
import WidgetKit

/// The iPhone app's widgets (Phase 15): the league on the home and lock
/// screens, and the live score on the lock screen and Dynamic Island.
@main
struct PickleballersWidgets: WidgetBundle {
    var body: some Widget {
        LeagueWidget()
        LiveScoreActivityWidget()
    }
}
