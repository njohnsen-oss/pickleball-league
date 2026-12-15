package com.njohnsen.pickleballers

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToLong

// The league's live-game rules, in Kotlin (Phase 16). Same as js/live-score.js
// (site), Code.gs liveReplay (old backend), the Supabase backend and the
// Swift LiveCore (iPhone and watch). EngineVectorsTest replays 150 games
// recorded from the JavaScript engine and checks every field matches.

enum class Side { A, B;
    val other: Side get() = if (this == A) B else A
}

@Serializable
data class LiveRecord(
    val live: LiveGame? = null,
    val updatedAt: String? = null,
    val version: String = "none",
)

@Serializable
data class LiveGame(
    val requestId: String = "",
    val setup: LiveSetup,
    val events: List<LiveEvent> = emptyList(),
    val saved: SavedInfo? = null,
)

@Serializable
data class SidePair(
    @SerialName("A") val a: String? = null,
    @SerialName("B") val b: String? = null,
)

@Serializable
data class TeamRef(val id: String? = null, val name: String? = null)

@Serializable
data class TeamPair(
    @SerialName("A") val a: TeamRef? = null,
    @SerialName("B") val b: TeamRef? = null,
)

@Serializable
data class LiveSetup(
    val format: String = "Doubles",
    val sideA: List<String> = emptyList(),
    val sideB: List<String> = emptyList(),
    val firstServingSide: String? = "A",
    val target: Int? = 11,
    val startedAt: Double? = null,
    val colors: SidePair? = null,
    val teams: TeamPair? = null,
    val from: String? = null,
) {
    val isDoubles: Boolean get() = format == "Doubles"

    fun team(side: Side): List<String> = if (side == Side.A) sideA else sideB

    /** The set team's name, or the players' first names ("Alex & Sam"). */
    fun label(side: Side): String {
        val ref = if (side == Side.A) teams?.a else teams?.b
        val name = ref?.name
        if (!name.isNullOrEmpty()) return name
        return team(side).joinToString(" & ") { firstName(it) }
    }

    fun colorHex(side: Side): String? = if (side == Side.A) colors?.a else colors?.b
}

/** One rally. `result` is "Point" (the serving side won it) or "Fault". */
@Serializable
data class LiveEvent(
    val result: String,
    val at: Double = 0.0,
    val by: String? = null,
    val id: String? = null,
)

@Serializable
data class SavedInfo(
    val gameId: String? = null,
    val by: String? = null,
    val deltaA: Double? = null,
    val deltaB: Double? = null,
    val bracketOnly: Boolean? = null,
)

/** What liveTap / liveSave / liveRematch answer; `text` is written to show as is. */
@Serializable
data class TapResponse(
    val ok: Boolean? = null,
    val error: String? = null,
    val text: String? = null,
    val version: String? = null,
)

/** One row of getLeaderboard (the fields the app's widget shows). */
@Serializable
data class LeaderboardRow(
    @SerialName("Name") val name: String,
    @SerialName("Elo") val rating: Double = 1000.0,
    @SerialName("Wins") val wins: Int = 0,
    @SerialName("Losses") val losses: Int = 0,
    @SerialName("IsProvisional") val provisional: Boolean = false,
) {
    /** "Jamie C." (first name and last initial), like the site's podium. */
    val shortName: String get() {
        val parts = name.split(" ").filter { it.isNotEmpty() }
        return if (parts.size > 1) "${parts.first()} ${parts.last().first()}." else name
    }
}

fun firstName(name: String): String = name.split(" ").firstOrNull { it.isNotEmpty() } ?: name

val LeagueJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
}

data class LiveState(
    val target: Int,
    val doubles: Boolean,
    val scoreA: Int,
    val scoreB: Int,
    val servingSide: Side,
    val server: String,
    /** 1 or 2 in doubles, null in singles. */
    val serverNumber: Int?,
    val rallies: Int,
    val over: Boolean,
    val winner: Side?,
    /** "6-0-2" in doubles, "6-0" in singles (serving side's score first). */
    val call: String,
    /** The serving side wins the game if it wins this rally. */
    val gamePoint: Boolean,
    val elapsedSec: Int,
) {
    fun score(side: Side): Int = if (side == Side.A) scoreA else scoreB
}

object LiveEngine {
    const val DEFAULT_TARGET = 11

    fun isOver(a: Int, b: Int, target: Int): Boolean = max(a, b) >= target && abs(a - b) >= 2

    /** Who stands in a side's right-hand service court for these scores. */
    fun rightCourt(setup: LiveSetup, side: Side, scoreA: Int, scoreB: Int, servingSide: Side): String? {
        val team = setup.team(side)
        if (!setup.isDoubles) {
            val serving = if (servingSide == Side.A) scoreA else scoreB
            return if (serving % 2 == 0) team.firstOrNull() else null
        }
        val own = if (side == Side.A) scoreA else scoreB
        return if (own % 2 == 0) team.firstOrNull() else (if (team.size > 1) team[1] else team.firstOrNull())
    }

    fun replay(setup: LiveSetup, events: List<LiveEvent>): LiveState {
        val doubles = setup.isDoubles
        val target = setup.target?.takeIf { it > 0 } ?: DEFAULT_TARGET
        var scoreA = 0
        var scoreB = 0
        var servingSide = if (setup.firstServingSide == "B") Side.B else Side.A
        // "0-0-2": the side that serves first only gets one server on its first turn.
        var serverNumber: Int? = if (doubles) 2 else null
        var server = setup.team(servingSide).firstOrNull() ?: ""
        var lastElapsed = 0
        var rallies = 0
        val startedAt = setup.startedAt ?: 0.0

        for (ev in events) {
            if (isOver(scoreA, scoreB, target)) break // taps after the end are ignored
            val elapsed = ((ev.at - startedAt) / 1000).roundToLong().toInt()
            lastElapsed = max(lastElapsed, elapsed)
            if (ev.result == "Point") {
                if (servingSide == Side.A) scoreA += 1 else scoreB += 1
            } else if (doubles && serverNumber == 1) {
                serverNumber = 2
                server = setup.team(servingSide).firstOrNull { it != server } ?: server
            } else {
                servingSide = servingSide.other
                serverNumber = if (doubles) 1 else null
                server = if (doubles) {
                    rightCourt(setup, servingSide, scoreA, scoreB, servingSide) ?: ""
                } else {
                    setup.team(servingSide).firstOrNull() ?: ""
                }
            }
            rallies += 1
        }

        val over = isOver(scoreA, scoreB, target)
        val serving = if (servingSide == Side.A) scoreA else scoreB
        val receiving = if (servingSide == Side.A) scoreB else scoreA
        val parts = mutableListOf(serving, receiving)
        if (doubles && serverNumber != null) parts.add(serverNumber)
        return LiveState(
            target = target,
            doubles = doubles,
            scoreA = scoreA,
            scoreB = scoreB,
            servingSide = servingSide,
            server = server,
            serverNumber = serverNumber,
            rallies = rallies,
            over = over,
            winner = if (over) (if (scoreA > scoreB) Side.A else Side.B) else null,
            call = parts.joinToString("-"),
            gamePoint = !over && serving + 1 >= target && serving + 1 - receiving >= 2,
            elapsedSec = lastElapsed,
        )
    }
}

/** What changed between two states, for the buzz. */
enum class RallyChange { POINT, SECOND_SERVER, SIDE_OUT, GAME_POINT, GAME_OVER, UNDO, NONE;
    companion object {
        fun between(before: LiveState?, after: LiveState): RallyChange {
            if (before == null) return NONE
            if (after.rallies < before.rallies) return UNDO
            if (after.rallies == before.rallies) return NONE
            if (after.over) return GAME_OVER
            if (after.gamePoint && !before.gamePoint) return GAME_POINT
            if (after.servingSide != before.servingSide) return SIDE_OUT
            if (after.server != before.server) return SECOND_SERVER
            return POINT
        }
    }
}

/**
 * Practice games: scored on the phone only, never sent to the league, with
 * made-up players, so anyone can try the scorer without a passcode.
 */
object DemoGame {
    const val SOURCE = "demo"

    fun setup(format: String = "Doubles", startedAt: Double): LiveSetup {
        val doubles = format == "Doubles"
        return LiveSetup(
            format = if (doubles) "Doubles" else "Singles",
            sideA = if (doubles) listOf("Alex Rivera", "Sam Lee") else listOf("Alex Rivera"),
            sideB = if (doubles) listOf("Jordan Blake", "Riley Chen") else listOf("Jordan Blake"),
            firstServingSide = "A",
            target = LiveEngine.DEFAULT_TARGET,
            startedAt = startedAt,
            colors = SidePair("#C8FF2E", "#2EE6FF"),
            from = SOURCE,
        )
    }

    fun newGame(format: String = "Doubles", now: Double): LiveGame =
        LiveGame(requestId = "$SOURCE-${now.toLong()}", setup = setup(format, now))

    /** The league's Rematch rules: the sides swap ends and the side that lost serves first. */
    fun rematch(game: LiveGame, now: Double): LiveGame {
        val finished = LiveEngine.replay(game.setup, game.events)
        val s = game.setup
        val next = s.copy(
            sideA = s.sideB,
            sideB = s.sideA,
            colors = s.colors?.let { SidePair(it.b, it.a) },
            teams = s.teams?.let { TeamPair(it.b, it.a) },
            // The old side A is the new side B, so "A won" means the new side A lost.
            firstServingSide = if (finished.winner == Side.A) "A" else "B",
            startedAt = now,
        )
        return LiveGame(requestId = "$SOURCE-${now.toLong()}", setup = next)
    }

    /** Rallies from "P" (point) and "F" (fault) taps, one every `seconds`. */
    fun events(taps: String, startedAt: Double, seconds: Double = 20.0): List<LiveEvent> =
        taps.filter { it == 'P' || it == 'F' }.mapIndexed { i, tap ->
            LiveEvent(if (tap == 'P') "Point" else "Fault", startedAt + (i + 1) * seconds * 1000, SOURCE)
        }

    fun isPractice(game: LiveGame?): Boolean = game?.setup?.from == SOURCE
}
