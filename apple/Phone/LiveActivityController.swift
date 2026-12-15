import ActivityKit
import Foundation
import LiveCore

/// Keeps the lock-screen and Dynamic Island score (a Live Activity) in step
/// with the game the app is following. It updates from the app while it's
/// running; updates on phones that aren't open need Apple push notifications
/// (a later step, once there's an Apple Developer account).
@MainActor
final class LiveActivityController {
    private var activity: Activity<LiveScoreAttributes>?
    /// How long the final score stays on the lock screen.
    private let finalScoreStays: TimeInterval = 15 * 60

    func sync(game: LiveGame?, state: LiveState?, practice: Bool) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        guard let game, let state else {
            end(nil)
            return
        }
        let content = LiveScoreAttributes.ContentState(game: game, state: state)
        let finished = state.over || game.saved != nil
        if let activity, activity.attributes.gameId == game.requestId {
            if finished {
                end(content)
            } else {
                Task { await activity.update(ActivityContent(state: content, staleDate: nil)) }
            }
            return
        }
        end(nil)
        guard !finished, !game.events.isEmpty || practice else { return }
        let attributes = LiveScoreAttributes(gameId: game.requestId, practice: practice)
        activity = try? Activity.request(
            attributes: attributes,
            content: ActivityContent(state: content, staleDate: nil),
            pushType: nil
        )
    }

    private func end(_ finalState: LiveScoreAttributes.ContentState?) {
        guard let current = activity else { return }
        activity = nil
        let content = ActivityContent(state: finalState ?? current.content.state, staleDate: nil)
        let policy: ActivityUIDismissalPolicy = finalState == nil ? .immediate : .after(Date().addingTimeInterval(finalScoreStays))
        Task { await current.end(content, dismissalPolicy: policy) }
    }
}
