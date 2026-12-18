import SwiftUI
import LiveCore

struct RootView: View {
    @EnvironmentObject var store: LiveStore

    var body: some View {
        NavigationStack {
            Group {
                if store.isPractice || store.hasPasscode {
                    ScoreView()
                } else {
                    SettingsView(firstRun: true)
                }
            }
            .toolbar {
                if store.isPractice {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            store.endPractice()
                        } label: {
                            Image(systemName: "xmark")
                                .foregroundStyle(Arena.text)
                        }
                        .tint(Arena.surface2)
                        .accessibilityLabel("End practice game")
                    }
                } else if store.hasPasscode {
                    ToolbarItem(placement: .topBarTrailing) {
                        NavigationLink {
                            SettingsView(firstRun: false)
                        } label: {
                            Image(systemName: "gearshape")
                                .foregroundStyle(Arena.text)
                        }
                        .tint(Arena.surface2)
                        .accessibilityLabel("Settings")
                    }
                }
            }
        }
        .onAppear { store.startFollowing() }
    }
}

// MARK: - Scoring

struct ScoreView: View {
    @EnvironmentObject var store: LiveStore
    @State var confirmSave = false

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                if let game = store.game, let state = store.state {
                    Scoreboard(setup: game.setup, state: state)
                    if state.over {
                        FinishedPanel(game: game, state: state, confirmSave: $confirmSave)
                    } else {
                        TapButtons(state: state)
                        Button {
                            store.undo()
                        } label: {
                            Label("Undo", systemImage: "arrow.uturn.backward")
                                .font(.system(size: 13, weight: .semibold))
                        }
                        .buttonStyle(.bordered)
                        .disabled(game.events.isEmpty)
                    }
                } else {
                    NoGameView()
                }
                if !store.connected && !store.isPractice {
                    Text("Connecting to the league…")
                        .font(.system(size: 11))
                        .foregroundStyle(Arena.text3)
                }
                if !store.message.isEmpty {
                    Text(store.message)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(store.messageIsError ? Arena.danger : Arena.text2)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 2)
                }
            }
            .padding(.horizontal, 2)
        }
        .background(Arena.bg)
        .confirmationDialog("Save this game to the league?", isPresented: $confirmSave, titleVisibility: .visible) {
            Button("Save") { store.saveGame() }
            Button("Not yet", role: .cancel) {}
        }
        .navigationTitle(store.isPractice ? "Practice" : "Pickleballers")
    }
}

/// Both sides with their colors; the serving side is lit and carries the ball.
struct Scoreboard: View {
    let setup: LiveSetup
    let state: LiveState

    var body: some View {
        VStack(spacing: 3) {
            HStack(spacing: 6) {
                SideTile(setup: setup, state: state, side: .a)
                SideTile(setup: setup, state: state, side: .b)
            }
            HStack(spacing: 4) {
                if state.gamePoint {
                    Text("GAME POINT")
                        .font(.system(size: 10, weight: .heavy))
                        .foregroundStyle(Arena.bg)
                        .padding(.horizontal, 5)
                        .background(Capsule().fill(Arena.lime))
                }
                Text(state.call)
                    .font(.system(size: 22, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundStyle(Arena.text)
            }
            if !state.over {
                Text("\(firstName(state.server)) serves")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Arena.text2)
            }
        }
    }
}

struct SideTile: View {
    let setup: LiveSetup
    let state: LiveState
    let side: Side

    var body: some View {
        let color = Arena.team(setup, side)
        let serving = !state.over && state.servingSide == side
        VStack(spacing: 0) {
            Text(setup.label(side))
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            HStack(spacing: 3) {
                if serving {
                    Circle().fill(Arena.lime).frame(width: 7, height: 7)
                }
                Text("\(state.score(side))")
                    .font(.system(size: 30, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundStyle(Arena.text)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 4)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(serving ? color.opacity(0.18) : Arena.surface)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(serving ? color : Arena.border, lineWidth: serving ? 1.5 : 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(setup.label(side)) \(state.score(side))\(serving ? ", serving" : "")")
    }
}

/// Point (the serving side won the rally) and Fault (it lost it). Big, so they
/// work with a sweaty finger on a small watch.
struct TapButtons: View {
    @EnvironmentObject var store: LiveStore
    let state: LiveState

    var body: some View {
        HStack(spacing: 6) {
            Button {
                store.tap("Point")
            } label: {
                Text("Point")
                    .font(.system(size: 17, weight: .heavy))
                    .frame(maxWidth: .infinity, minHeight: 54)
            }
            .buttonStyle(.plain)
            .background(RoundedRectangle(cornerRadius: 14).fill(Arena.lime))
            .foregroundStyle(Arena.bg)

            Button {
                store.tap("Fault")
            } label: {
                Text("Fault")
                    .font(.system(size: 17, weight: .heavy))
                    .frame(maxWidth: .infinity, minHeight: 54)
            }
            .buttonStyle(.plain)
            .background(RoundedRectangle(cornerRadius: 14).fill(Arena.surface2))
            .foregroundStyle(Arena.text)
        }
    }
}

struct FinishedPanel: View {
    @EnvironmentObject var store: LiveStore
    let game: LiveGame
    let state: LiveState
    @Binding var confirmSave: Bool

    var body: some View {
        let winner = state.winner ?? .a
        VStack(spacing: 6) {
            Text("\(game.setup.label(winner)) win")
                .font(.system(size: 15, weight: .heavy))
                .foregroundStyle(Arena.team(game.setup, winner))
                .multilineTextAlignment(.center)
            if store.isPractice {
                Text("Practice game, not saved to the league.")
                    .font(.system(size: 12))
                    .foregroundStyle(Arena.text2)
                    .multilineTextAlignment(.center)
                Button("Play again") { store.rematch() }
                    .buttonStyle(.borderedProminent)
                    .tint(Arena.lime)
                    .foregroundStyle(Arena.bg)
                Button {
                    store.undo()
                } label: {
                    Label("Undo last rally", systemImage: "arrow.uturn.backward")
                        .font(.system(size: 12))
                }
                .buttonStyle(.bordered)
                Button("Done") { store.endPractice() }
                    .buttonStyle(.bordered)
            } else if game.saved != nil {
                Label("Saved", systemImage: "checkmark.circle.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Arena.lime)
                Button("Rematch") { store.rematch() }
                    .buttonStyle(.borderedProminent)
                    .tint(Arena.lime)
                    .foregroundStyle(Arena.bg)
                    .disabled(store.sending)
            } else {
                Button("Save to league") { confirmSave = true }
                    .buttonStyle(.borderedProminent)
                    .tint(Arena.lime)
                    .foregroundStyle(Arena.bg)
                    .disabled(store.sending)
                Button {
                    store.undo()
                } label: {
                    Label("Undo last rally", systemImage: "arrow.uturn.backward")
                        .font(.system(size: 12))
                }
                .buttonStyle(.bordered)
            }
        }
    }
}

struct NoGameView: View {
    @EnvironmentObject var store: LiveStore

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: "figure.pickleball")
                .font(.system(size: 30))
                .foregroundStyle(Arena.lime)
            Text("No live game")
                .font(.system(size: 15, weight: .bold))
            Text("Start one on the phone. It shows up here by itself.")
                .font(.system(size: 12))
                .foregroundStyle(Arena.text2)
                .multilineTextAlignment(.center)
            Button("Check again") { store.refresh() }
                .buttonStyle(.bordered)
            Button("Practice game") { store.startPractice() }
                .buttonStyle(.bordered)
        }
        .padding(.top, 6)
    }
}

// MARK: - Settings

struct SettingsView: View {
    @EnvironmentObject var store: LiveStore
    @Environment(\.dismiss) var dismiss
    let firstRun: Bool
    @State var passcode = ""
    @State var leagueURL = ""

    init(firstRun: Bool) {
        self.firstRun = firstRun
    }

    var body: some View {
        Form {
            Section {
                SecureField("Passcode", text: $passcode)
            } header: {
                Text("League passcode")
            } footer: {
                Text("The admin or scorekeeper passcode. It stays in this watch's keychain.")
            }
            Section {
                TextField("League link", text: $leagueURL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            } header: {
                Text("League")
            } footer: {
                Text("Leave as is for the live league.")
            }
            Button(firstRun ? "Start scoring" : "Save") {
                store.saveSettings(passcode: passcode, leagueURL: leagueURL)
                if !firstRun { dismiss() }
            }
            .disabled(passcode.trimmingCharacters(in: .whitespaces).isEmpty)
            Section {
                Button("Practice game") {
                    if !firstRun { dismiss() }
                    store.startPractice()
                }
            } footer: {
                Text("Score a made-up game to try the app. No passcode needed, and nothing is saved to the league.")
            }
        }
        .navigationTitle(firstRun ? "Set up" : "Settings")
        .onAppear {
            passcode = store.passcode
            leagueURL = store.leagueURL
        }
    }
}
