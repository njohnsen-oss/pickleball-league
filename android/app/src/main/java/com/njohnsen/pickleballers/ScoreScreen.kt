package com.njohnsen.pickleballers

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The native Score tab: big Point and Fault buttons that buzz, like the watch. */
@Composable
fun ScoreScreen(live: LiveViewModel, onStartGame: () -> Unit) {
    var showPasscode by remember { mutableStateOf(false) }
    var confirmSave by remember { mutableStateOf(false) }
    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    val game = live.game
    val state = live.state

    // The live score shows as a notification: ask once, when a game is on.
    LaunchedEffect(game?.requestId) {
        if (game != null && Build.VERSION.SDK_INT >= 33) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(if (live.isPractice) "Practice" else "Score", color = Palette.text, fontSize = 28.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            if (live.isPractice) {
                TextButton(onClick = { live.endPractice() }) { Text("End", color = Palette.lime) }
            } else {
                TextButton(onClick = { showPasscode = true }) { Text(if (live.hasPasscode) "Passcode ✓" else "Passcode", color = Palette.lime) }
            }
        }

        if (game != null && state != null) {
            Scoreboard(game.setup, state)
            when {
                state.over -> Finished(live, game, state) { confirmSave = true }
                live.isPractice || live.hasPasscode -> {
                    TapButtons(live)
                    OutlinedButton(
                        onClick = { live.undo() },
                        enabled = game.events.isNotEmpty(),
                        modifier = Modifier.fillMaxWidth().height(52.dp),
                        border = BorderStroke(1.dp, Palette.border),
                    ) { Text("Undo", color = Palette.text) }
                }
                else -> WideButton("Enter passcode to score", prominent = true) { showPasscode = true }
            }
        } else {
            NoGame(onStartGame) { live.startPractice() }
        }

        if (!live.connected && !live.isPractice) {
            Text("Connecting to the league…", color = Palette.text3, fontSize = 13.sp)
        }
        if (live.message.isNotEmpty()) {
            Text(live.message, color = if (live.messageIsError) Palette.danger else Palette.text2, fontSize = 15.sp, textAlign = TextAlign.Center)
        }
    }

    if (showPasscode) PasscodeDialog(live) { showPasscode = false }
    if (confirmSave) {
        AlertDialog(
            onDismissRequest = { confirmSave = false },
            title = { Text("Save this game to the league?") },
            confirmButton = { TextButton(onClick = { confirmSave = false; live.saveGame() }) { Text("Save", color = Palette.lime) } },
            dismissButton = { TextButton(onClick = { confirmSave = false }) { Text("Not yet", color = Palette.text2) } },
            containerColor = Palette.surface,
        )
    }
}

@Composable
private fun NoGame(onStartGame: () -> Unit, onPractice: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Spacer(Modifier.height(40.dp))
        Box(Modifier.size(56.dp).background(Palette.lime, CircleShape))
        Text("No live game", color = Palette.text, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Text(
            "Start one here, on the site's Live page, or on another phone. It shows up here by itself.",
            color = Palette.text2, fontSize = 16.sp, textAlign = TextAlign.Center,
        )
        WideButton("Start a game", prominent = true, onClick = onStartGame)
        WideButton("Practice game", onClick = onPractice)
        Text("A practice game uses made-up players and isn't saved.", color = Palette.text3, fontSize = 13.sp)
    }
}

@Composable
private fun Finished(live: LiveViewModel, game: LiveGame, state: LiveState, onSave: () -> Unit) {
    val winner = state.winner ?: Side.A
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("${game.setup.label(winner)} win", color = teamColor(game.setup, winner), fontSize = 24.sp, fontWeight = FontWeight.Black, textAlign = TextAlign.Center)
        when {
            live.isPractice -> {
                Text("Practice game, not saved to the league.", color = Palette.text2)
                WideButton("Play again", prominent = true) { live.rematch() }
                WideButton("Undo last rally") { live.undo() }
                WideButton("Done") { live.endPractice() }
            }
            game.saved != null -> {
                Text("Saved to the league", color = Palette.lime, fontWeight = FontWeight.SemiBold)
                WideButton("Rematch", prominent = true, enabled = !live.sending && live.hasPasscode) { live.rematch() }
            }
            else -> {
                WideButton("Save to league", prominent = true, enabled = !live.sending && live.hasPasscode, onClick = onSave)
                WideButton("Undo last rally", enabled = live.hasPasscode) { live.undo() }
            }
        }
    }
}

@Composable
private fun WideButton(title: String, prominent: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    if (prominent) {
        Button(
            onClick = onClick, enabled = enabled,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Palette.lime, contentColor = Palette.bg),
        ) { Text(title, fontWeight = FontWeight.Bold, fontSize = 17.sp) }
    } else {
        OutlinedButton(
            onClick = onClick, enabled = enabled,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            border = BorderStroke(1.dp, Palette.border),
        ) { Text(title, color = Palette.text, fontSize = 17.sp) }
    }
}

/** Both sides with their colors; the serving side is lit and carries the ball. */
@Composable
private fun Scoreboard(setup: LiveSetup, state: LiveState) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SideTile(setup, state, Side.A, Modifier.weight(1f))
            SideTile(setup, state, Side.B, Modifier.weight(1f))
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (state.gamePoint) {
                Text(
                    "GAME POINT", color = Palette.bg, fontSize = 13.sp, fontWeight = FontWeight.Black,
                    modifier = Modifier.background(Palette.lime, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            Text(state.call, color = Palette.text, fontSize = 44.sp, fontWeight = FontWeight.Black)
        }
        if (!state.over) {
            Text("${firstName(state.server)} serves", color = Palette.text2, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun SideTile(setup: LiveSetup, state: LiveState, side: Side, modifier: Modifier) {
    val color = teamColor(setup, side)
    val serving = !state.over && state.servingSide == side
    val shape = RoundedCornerShape(18.dp)
    Column(
        modifier = modifier
            .background(if (serving) color.copy(alpha = 0.18f) else Palette.surface, shape)
            .border(if (serving) 2.dp else 1.dp, if (serving) color else Palette.border, shape)
            .padding(vertical = 14.dp, horizontal = 8.dp)
            .semantics { contentDescription = "${setup.label(side)} ${state.score(side)}${if (serving) ", serving" else ""}" },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(setup.label(side), color = color, fontSize = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (serving) {
                Box(Modifier.size(12.dp).background(Palette.lime, CircleShape))
                Spacer(Modifier.width(6.dp))
            }
            Text("${state.score(side)}", color = Palette.text, fontSize = 72.sp, fontWeight = FontWeight.Black)
        }
    }
}

/** Point (the serving side won the rally) and Fault (it lost it). */
@Composable
private fun TapButtons(live: LiveViewModel) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        BigButton("Point", Palette.lime, Palette.bg, "The serving side won the rally", Modifier.weight(1f)) { live.tap("Point") }
        BigButton("Fault", Palette.surface2, Palette.text, "The serving side lost the rally", Modifier.weight(1f)) { live.tap("Fault") }
    }
}

@Composable
private fun BigButton(label: String, bg: androidx.compose.ui.graphics.Color, fg: androidx.compose.ui.graphics.Color, hint: String, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier = modifier
            .heightIn(min = 130.dp)
            .background(bg, RoundedCornerShape(22.dp))
            .clickable(onClick = onClick)
            .semantics { contentDescription = "$label. $hint" },
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = fg, fontSize = 30.sp, fontWeight = FontWeight.Black)
    }
}

@Composable
fun PasscodeDialog(live: LiveViewModel, onClose: () -> Unit) {
    var code by remember { mutableStateOf(live.passcode) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Passcode") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = code, onValueChange = { code = it }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    label = { Text("Admin or scorekeeper passcode") },
                )
                Text("For scoring from the Score tab. It stays on this phone. Unlocking the site (More > Site settings) fills it in too.", color = Palette.text2, fontSize = 13.sp)
            }
        },
        confirmButton = {
            TextButton(onClick = { live.savePasscode(code); onClose() }, enabled = code.isNotBlank()) { Text("Save", color = Palette.lime) }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancel", color = Palette.text2) } },
        containerColor = Palette.surface,
    )
}

/** More: the rest of the site, the passcode, help and privacy. */
@Composable
fun MoreScreen(live: LiveViewModel, open: (SiteLink) -> Unit) {
    var showPasscode by remember { mutableStateOf(false) }
    val league = listOf(
        SiteLink("Players", "players.html"),
        SiteLink("Teams", "teams.html"),
        SiteLink("Brackets", "brackets.html"),
        SiteLink("Match Up", "matchup.html"),
        SiteLink("Matchmaking", "matchmaking.html"),
    )
    val app = listOf(
        SiteLink("Site settings", "settings.html"),
        SiteLink("Help", "support.html"),
        SiteLink("Privacy", "privacy.html"),
    )
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 16.dp)) {
        Text("More", color = Palette.text, fontSize = 28.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
        Section("League")
        league.forEach { MoreRow(it.title) { open(it) } }
        Section("Scoring")
        MoreRow(if (live.hasPasscode) "Passcode saved" else "Enter passcode") { showPasscode = true }
        Section("App")
        app.forEach { MoreRow(it.title) { open(it) } }
    }
    if (showPasscode) PasscodeDialog(live) { showPasscode = false }
}

@Composable
private fun Section(title: String) {
    Text(title, color = Palette.text3, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 20.dp, top = 18.dp, bottom = 6.dp))
}

@Composable
private fun MoreRow(title: String, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick)) {
        Text(title, color = Palette.text, fontSize = 17.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 14.dp))
        HorizontalDivider(color = Palette.border, modifier = Modifier.padding(start = 20.dp))
    }
}
