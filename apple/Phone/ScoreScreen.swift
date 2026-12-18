import SwiftUI
import LiveCore

/// The native Score tab: the league's live game with big Point and Fault
/// buttons that buzz, like the watch. Practice games work here too.
struct ScoreScreen: View {
    @EnvironmentObject var store: LiveStore
    @State private var confirmSave = false
    @State private var showSetup = false
    @State private var showPasscode = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    if let game = store.game, let state = store.state {
                        PhoneScoreboard(setup: game.setup, state: state)
                        if state.over {
                            finished(game: game, state: state)
                        } else if store.isPractice || store.hasPasscode {
                            PhoneTapButtons()
                            Button {
                                store.undo()
                            } label: {
                                Label("Undo", systemImage: "arrow.uturn.backward")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.large)
                            .disabled(game.events.isEmpty)
                        } else {
                            Button("Enter passcode to score") { showPasscode = true }
                                .buttonStyle(.borderedProminent)
                                .foregroundStyle(Arena.bg)
                        }
                    } else {
                        noGame
                    }
                    status
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .background(Arena.bg.ignoresSafeArea())
            .navigationTitle(store.isPractice ? "Practice" : "Score")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    if store.isPractice {
                        Button("End") { store.endPractice() }
                    } else {
                        Button {
                            showPasscode = true
                        } label: {
                            Image(systemName: store.hasPasscode ? "key.fill" : "key")
                        }
                        .accessibilityLabel("Passcode")
                    }
                }
            }
            .sheet(isPresented: $showSetup) {
                NavigationStack {
                    SitePage(page: "live-game.html")
                        .navigationTitle("Start a game")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .confirmationAction) {
                                Button("Done") {
                                    showSetup = false
                                    store.refresh()
                                }
                            }
                        }
                }
            }
            .sheet(isPresented: $showPasscode) { PasscodeSheet() }
            .confirmationDialog("Save this game to the league?", isPresented: $confirmSave, titleVisibility: .visible) {
                Button("Save") { store.saveGame() }
                Button("Not yet", role: .cancel) {}
            }
        }
    }

    private var noGame: some View {
        VStack(spacing: 14) {
            Image(systemName: "figure.pickleball")
                .font(.system(size: 54))
                .foregroundStyle(Arena.lime)
                .padding(.top, 40)
            Text("No live game")
                .font(.title2.bold())
                .foregroundStyle(Arena.text)
            Text("Start one here, on the site's Live page, or on another phone. It shows up here by itself.")
                .font(.body)
                .foregroundStyle(Arena.text2)
                .multilineTextAlignment(.center)
            Button {
                showSetup = true
            } label: {
                Text("Start a game").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .foregroundStyle(Arena.bg)
            Button {
                store.startPractice()
            } label: {
                Text("Practice game").frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            Text("A practice game uses made-up players and isn't saved.")
                .font(.footnote)
                .foregroundStyle(Arena.text3)
        }
    }

    @ViewBuilder
    private func finished(game: LiveGame, state: LiveState) -> some View {
        let winner = state.winner ?? .a
        VStack(spacing: 12) {
            Text("\(game.setup.label(winner)) win")
                .font(.title2.weight(.heavy))
                .foregroundStyle(Arena.team(game.setup, winner))
                .multilineTextAlignment(.center)
            if store.isPractice {
                Text("Practice game, not saved to the league.")
                    .foregroundStyle(Arena.text2)
                wideButton("Play again", prominent: true) { store.rematch() }
                wideButton("Undo last rally") { store.undo() }
                wideButton("Done") { store.endPractice() }
            } else if game.saved != nil {
                Label("Saved to the league", systemImage: "checkmark.circle.fill")
                    .foregroundStyle(Arena.lime)
                wideButton("Rematch", prominent: true) { store.rematch() }
                    .disabled(store.sending || !store.hasPasscode)
            } else {
                wideButton("Save to league", prominent: true) { confirmSave = true }
                    .disabled(store.sending || !store.hasPasscode)
                wideButton("Undo last rally") { store.undo() }
                    .disabled(!store.hasPasscode)
            }
        }
    }

    private func wideButton(_ title: String, prominent: Bool = false, action: @escaping () -> Void) -> some View {
        Group {
            if prominent {
                Button(action: action) { Text(title).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .foregroundStyle(Arena.bg)
            } else {
                Button(action: action) { Text(title).frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
            }
        }
        .controlSize(.large)
    }

    @ViewBuilder
    private var status: some View {
        if !store.connected && !store.isPractice {
            Text("Connecting to the league…")
                .font(.footnote)
                .foregroundStyle(Arena.text3)
        }
        if !store.message.isEmpty {
            Text(store.message)
                .font(.callout.weight(.medium))
                .foregroundStyle(store.messageIsError ? Arena.danger : Arena.text2)
                .multilineTextAlignment(.center)
        }
    }
}

/// Both sides with their colors; the serving side is lit and carries the ball.
struct PhoneScoreboard: View {
    let setup: LiveSetup
    let state: LiveState

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 12) {
                PhoneSideTile(setup: setup, state: state, side: .a)
                PhoneSideTile(setup: setup, state: state, side: .b)
            }
            HStack(spacing: 8) {
                if state.gamePoint {
                    Text("GAME POINT")
                        .font(.system(size: 13, weight: .heavy))
                        .foregroundStyle(Arena.bg)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(Arena.lime))
                }
                Text(state.call)
                    .font(.system(size: 44, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundStyle(Arena.text)
            }
            if !state.over {
                Text("\(firstName(state.server)) serves")
                    .font(.headline)
                    .foregroundStyle(Arena.text2)
            }
        }
        .accessibilityElement(children: .contain)
    }
}

struct PhoneSideTile: View {
    let setup: LiveSetup
    let state: LiveState
    let side: Side

    var body: some View {
        let color = Arena.team(setup, side)
        let serving = !state.over && state.servingSide == side
        VStack(spacing: 2) {
            Text(setup.label(side))
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            HStack(spacing: 6) {
                if serving {
                    Circle().fill(Arena.lime).frame(width: 12, height: 12)
                }
                Text("\(state.score(side))")
                    .font(.system(size: 72, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundStyle(Arena.text)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
        .background(RoundedRectangle(cornerRadius: 18).fill(serving ? color.opacity(0.18) : Arena.surface))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(serving ? color : Arena.border, lineWidth: serving ? 2 : 1))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(setup.label(side)) \(state.score(side))\(serving ? ", serving" : "")")
    }
}

/// Point (the serving side won the rally) and Fault (it lost it): big enough
/// for a sweaty thumb, and each one buzzes.
struct PhoneTapButtons: View {
    @EnvironmentObject var store: LiveStore

    var body: some View {
        HStack(spacing: 12) {
            Button {
                store.tap("Point")
            } label: {
                Text("Point")
                    .font(.system(size: 30, weight: .heavy))
                    .frame(maxWidth: .infinity, minHeight: 130)
            }
            .buttonStyle(.plain)
            .background(RoundedRectangle(cornerRadius: 22).fill(Arena.lime))
            .foregroundStyle(Arena.bg)
            .accessibilityHint("The serving side won the rally")

            Button {
                store.tap("Fault")
            } label: {
                Text("Fault")
                    .font(.system(size: 30, weight: .heavy))
                    .frame(maxWidth: .infinity, minHeight: 130)
            }
            .buttonStyle(.plain)
            .background(RoundedRectangle(cornerRadius: 22).fill(Arena.surface2))
            .foregroundStyle(Arena.text)
            .accessibilityHint("The serving side lost the rally")
        }
    }
}
