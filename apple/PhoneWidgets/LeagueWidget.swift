import SwiftUI
import WidgetKit
import LiveCore

/// Home and lock screen widget: the live game's score while one is on,
/// otherwise the top of the standings. It reads the league's public data
/// itself (no passcode). iOS decides how often it refreshes.
struct LeagueEntry: TimelineEntry {
    struct Live {
        var labelA: String
        var labelB: String
        var scoreA: Int
        var scoreB: Int
        var colorA: String
        var colorB: String
        var call: String
        var server: String
        var over: Bool
    }

    let date: Date
    let live: Live?
    let top: [LeaderboardRow]

    static let sample = LeagueEntry(date: .now, live: nil, top: [
        LeaderboardRow(name: "Alex Rivera", rating: 1184, wins: 14, losses: 6),
        LeaderboardRow(name: "Jordan Blake", rating: 1121, wins: 12, losses: 8),
        LeaderboardRow(name: "Sam Lee", rating: 1090, wins: 10, losses: 9),
    ])
    static let empty = LeagueEntry(date: .now, live: nil, top: [])
}

struct LeagueProvider: TimelineProvider {
    func placeholder(in context: Context) -> LeagueEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (LeagueEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(await fetch()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<LeagueEntry>) -> Void) {
        Task {
            let entry = await fetch()
            let playing = entry.live.map { !$0.over } ?? false
            let next = Date().addingTimeInterval(playing ? 5 * 60 : 30 * 60)
            completion(Timeline(entries: [entry], policy: .after(next)))
        }
    }

    private func fetch() async -> LeagueEntry {
        let api = LeagueAPI()
        if let record = try? await api.getLive(), let game = record.live, game.saved == nil {
            let s = LiveEngine.replay(game.setup, game.events)
            let live = LeagueEntry.Live(
                labelA: game.setup.label(.a), labelB: game.setup.label(.b),
                scoreA: s.scoreA, scoreB: s.scoreB,
                colorA: game.setup.colorHex(.a) ?? "#C8FF2E", colorB: game.setup.colorHex(.b) ?? "#2EE6FF",
                call: s.call, server: firstName(s.server), over: s.over
            )
            return LeagueEntry(date: .now, live: live, top: [])
        }
        let rows = (try? await api.getLeaderboard()) ?? []
        return LeagueEntry(date: .now, live: nil, top: Array(rows.filter { !$0.provisional }.prefix(3)))
    }
}

struct LeagueWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: LeagueEntry

    var body: some View {
        Group {
            switch family {
            case .accessoryInline:
                if let live = entry.live {
                    Text(live.over ? "Final \(live.scoreA)-\(live.scoreB)" : "\(live.call) · \(live.server) serves")
                } else if let first = entry.top.first {
                    Text("1. \(first.shortName) \(Int(first.rating))")
                } else {
                    Text("Pickleballers")
                }
            case .accessoryCircular:
                VStack(spacing: 0) {
                    Image(systemName: entry.live == nil ? "trophy" : "figure.pickleball")
                        .font(.system(size: 12))
                    if let live = entry.live {
                        Text("\(live.scoreA)-\(live.scoreB)")
                            .font(.system(size: 15, weight: .bold, design: .rounded).monospacedDigit())
                            .minimumScaleFactor(0.6)
                    } else if let first = entry.top.first {
                        Text(firstName(first.name))
                            .font(.system(size: 11, weight: .semibold))
                            .minimumScaleFactor(0.6)
                    }
                }
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    if let live = entry.live {
                        scoreLine(live.labelA, live.scoreA)
                        scoreLine(live.labelB, live.scoreB)
                        Text(live.over ? "Final" : "\(live.call) · \(live.server) serves")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    } else {
                        Text("Standings").font(.headline)
                        ForEach(Array(entry.top.prefix(2).enumerated()), id: \.offset) { i, row in
                            Text("\(i + 1). \(row.shortName)").font(.system(size: 13))
                        }
                    }
                }
                .font(.system(size: 13, weight: .semibold))
            default:
                systemView
            }
        }
        .widgetURL(URL(string: entry.live == nil ? "pickleballers://standings" : "pickleballers://score"))
        .containerBackground(for: .widget) {
            if family == .systemSmall || family == .systemMedium { Arena.bg } else { Color.clear }
        }
    }

    private func scoreLine(_ label: String, _ score: Int) -> some View {
        HStack {
            Text(label).lineLimit(1)
            Spacer(minLength: 4)
            Text("\(score)").monospacedDigit()
        }
    }

    @ViewBuilder
    private var systemView: some View {
        if let live = entry.live {
            VStack(alignment: .leading, spacing: 6) {
                Text(live.over ? "Final" : "Live")
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundStyle(live.over ? Arena.text2 : Arena.lime)
                liveRow(live.labelA, live.scoreA, live.colorA)
                liveRow(live.labelB, live.scoreB, live.colorB)
                Spacer(minLength: 0)
                if !live.over {
                    Text("\(live.call) · \(live.server) serves")
                        .font(.system(size: 13, weight: .semibold).monospacedDigit())
                        .foregroundStyle(Arena.text2)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 6) {
                Text("Standings")
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundStyle(Arena.lime)
                if entry.top.isEmpty {
                    Text("Open the app to load the league.")
                        .font(.system(size: 13))
                        .foregroundStyle(Arena.text2)
                }
                ForEach(Array(entry.top.enumerated()), id: \.offset) { i, row in
                    HStack(spacing: 6) {
                        Text("\(i + 1)")
                            .font(.system(size: 14, weight: .heavy))
                            .foregroundStyle(i == 0 ? Arena.gold : Arena.text3)
                            .frame(width: 14)
                        Text(family == .systemSmall ? row.shortName : row.name)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Arena.text)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Text("\(Int(row.rating))")
                            .font(.system(size: 14, weight: .bold).monospacedDigit())
                            .foregroundStyle(Arena.text2)
                    }
                }
                Spacer(minLength: 0)
            }
        }
    }

    private func liveRow(_ label: String, _ score: Int, _ color: String) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Color(hex: color))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Spacer(minLength: 4)
            Text("\(score)")
                .font(.system(size: 26, weight: .heavy, design: .rounded).monospacedDigit())
                .foregroundStyle(Arena.text)
        }
    }
}

struct LeagueWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PickleballersLeague", provider: LeagueProvider()) { entry in
            LeagueWidgetView(entry: entry)
        }
        .configurationDisplayName("League")
        .description("The live score during a game, the top of the standings the rest of the time.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}
