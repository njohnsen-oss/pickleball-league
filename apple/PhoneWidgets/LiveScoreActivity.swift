import ActivityKit
import SwiftUI
import WidgetKit

/// The live score on the lock screen and in the Dynamic Island.
struct LiveScoreActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveScoreAttributes.self) { context in
            LockScreenScore(state: context.state, practice: context.attributes.practice)
                .activityBackgroundTint(Arena.bg)
                .activitySystemActionForegroundColor(Arena.lime)
                .widgetURL(URL(string: "pickleballers://score"))
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    IslandSide(label: s.labelA, score: s.scoreA, color: s.colorA, serving: s.servingA && !s.over)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    IslandSide(label: s.labelB, score: s.scoreB, color: s.colorB, serving: !s.servingA && !s.over)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text(s.over ? s.winnerLine : "\(s.gamePoint ? "Game point · " : "")\(s.call) · \(s.server) serves")
                        .font(.system(size: 15, weight: .semibold).monospacedDigit())
                        .foregroundStyle(s.gamePoint ? Arena.lime : Arena.text2)
                }
            } compactLeading: {
                Text("\(s.scoreA)")
                    .font(.system(size: 15, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundStyle(Color(hex: s.colorA))
            } compactTrailing: {
                Text("\(s.scoreB)")
                    .font(.system(size: 15, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundStyle(Color(hex: s.colorB))
            } minimal: {
                Text("\(s.servingA ? s.scoreA : s.scoreB)")
                    .font(.system(size: 14, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundStyle(Arena.lime)
            }
            .widgetURL(URL(string: "pickleballers://score"))
            .keylineTint(Arena.lime)
        }
    }
}

struct LockScreenScore: View {
    let state: LiveScoreAttributes.ContentState
    let practice: Bool

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 10) {
                side(state.labelA, state.scoreA, state.colorA, serving: state.servingA && !state.over)
                side(state.labelB, state.scoreB, state.colorB, serving: !state.servingA && !state.over)
            }
            HStack(spacing: 6) {
                if state.gamePoint {
                    Text("GAME POINT")
                        .font(.system(size: 11, weight: .heavy))
                        .foregroundStyle(Arena.bg)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Arena.lime))
                }
                Text(state.over ? state.winnerLine : "\(state.call) · \(state.server) serves")
                    .font(.system(size: 15, weight: .semibold).monospacedDigit())
                    .foregroundStyle(Arena.text2)
                if practice {
                    Text("Practice")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Arena.text3)
                }
            }
        }
        .padding(14)
    }

    private func side(_ label: String, _ score: Int, _ color: String, serving: Bool) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Color(hex: color))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            Spacer(minLength: 2)
            if serving {
                Circle().fill(Arena.lime).frame(width: 8, height: 8)
            }
            Text("\(score)")
                .font(.system(size: 34, weight: .heavy, design: .rounded).monospacedDigit())
                .foregroundStyle(Arena.text)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 12).fill(Arena.surface))
    }
}

struct IslandSide: View {
    let label: String
    let score: Int
    let color: String
    let serving: Bool

    var body: some View {
        VStack(spacing: 0) {
            Text(label)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Color(hex: color))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            HStack(spacing: 4) {
                if serving { Circle().fill(Arena.lime).frame(width: 6, height: 6) }
                Text("\(score)")
                    .font(.system(size: 30, weight: .heavy, design: .rounded).monospacedDigit())
            }
        }
    }
}
