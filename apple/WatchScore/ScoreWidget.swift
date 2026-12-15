import SwiftUI
import WidgetKit
import LiveCore

/// The watch-face complication: the live call ("6-0-2") or the final score.
/// It reads the public getLive (no passcode) on its own; the app also asks it
/// to refresh after every change while the app is open. watchOS budgets these
/// refreshes, so on the face it can trail the app by a little.
struct ScoreEntry: TimelineEntry {
    let date: Date
    let labelA: String
    let labelB: String
    let scoreA: Int
    let scoreB: Int
    let call: String
    let server: String
    let live: Bool
    let over: Bool

    static let idle = ScoreEntry(date: .now, labelA: "", labelB: "", scoreA: 0, scoreB: 0, call: "", server: "", live: false, over: false)
    static let sample = ScoreEntry(date: .now, labelA: "Dink Dynasty", labelB: "Jared & Magus", scoreA: 6, scoreB: 4, call: "6-4-2", server: "Noah", live: true, over: false)
}

struct ScoreProvider: TimelineProvider {
    func placeholder(in context: Context) -> ScoreEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (ScoreEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(await fetch()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ScoreEntry>) -> Void) {
        Task {
            let entry = await fetch()
            // Check again soon while a game is on, rarely when nothing is.
            let next = Date().addingTimeInterval(entry.live && !entry.over ? 5 * 60 : 30 * 60)
            completion(Timeline(entries: [entry], policy: .after(next)))
        }
    }

    private func fetch() async -> ScoreEntry {
        guard let record = try? await LeagueAPI().getLive(), let game = record.live else { return .idle }
        let s = LiveEngine.replay(game.setup, game.events)
        return ScoreEntry(
            date: .now,
            labelA: game.setup.label(.a),
            labelB: game.setup.label(.b),
            scoreA: s.scoreA,
            scoreB: s.scoreB,
            call: s.call,
            server: firstName(s.server),
            live: game.saved == nil,
            over: s.over
        )
    }
}

struct ScoreWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: ScoreEntry

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                VStack(spacing: 0) {
                    Image(systemName: "figure.pickleball").font(.system(size: 11))
                    Text(entry.live || entry.over ? "\(entry.scoreA)-\(entry.scoreB)" : "–")
                        .font(.system(size: 15, weight: .bold, design: .rounded).monospacedDigit())
                        .minimumScaleFactor(0.6)
                }
            case .accessoryCorner:
                Text(entry.live || entry.over ? "\(entry.scoreA)-\(entry.scoreB)" : "PB")
                    .font(.system(size: 16, weight: .bold, design: .rounded).monospacedDigit())
                    .widgetLabel(entry.live ? entry.call : "Pickleballers")
            case .accessoryInline:
                Text(entry.live ? "\(entry.call) · \(entry.server) serves" : "No live game")
            default:
                VStack(alignment: .leading, spacing: 1) {
                    if entry.live || entry.over {
                        HStack {
                            Text(entry.labelA).lineLimit(1)
                            Spacer()
                            Text("\(entry.scoreA)").monospacedDigit()
                        }
                        HStack {
                            Text(entry.labelB).lineLimit(1)
                            Spacer()
                            Text("\(entry.scoreB)").monospacedDigit()
                        }
                        Text(entry.over ? "Final" : "\(entry.call) · \(entry.server) serves")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    } else {
                        Text("Pickleballers").font(.headline)
                        Text("No live game").foregroundStyle(.secondary)
                    }
                }
                .font(.system(size: 13, weight: .semibold))
            }
        }
        .containerBackground(for: .widget) { Color.clear }
    }
}

@main
struct ScoreWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PickleballersScore", provider: ScoreProvider()) { entry in
            ScoreWidgetView(entry: entry)
        }
        .configurationDisplayName("Live score")
        .description("The live game's score and call.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline, .accessoryCorner])
    }
}
