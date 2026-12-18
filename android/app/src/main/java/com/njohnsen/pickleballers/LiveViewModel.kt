package com.njohnsen.pickleballers

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.min
import kotlin.math.pow

/**
 * The live game for the Score screen, the live-score notification and the
 * widget. It follows the backend's live game (long-polling getLive like the
 * TV), sends Point / Fault / Undo / Save / Rematch, and shows each tap at once
 * (replayed locally with LiveEngine) while the request is on its way. The
 * backend stays the source of truth. Practice games run on the phone only.
 */
class LiveViewModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("pickleballers", Context.MODE_PRIVATE)
    private val notifier = LiveNotification(app)

    var record by mutableStateOf<LiveRecord?>(null)
        private set
    var state by mutableStateOf<LiveState?>(null)
        private set
    var message by mutableStateOf("")
        private set
    var messageIsError by mutableStateOf(false)
        private set
    var sending by mutableStateOf(false)
        private set
    var connected by mutableStateOf(false)
        private set
    var isPractice by mutableStateOf(false)
        private set
    var passcode by mutableStateOf(prefs.getString("passcode", "") ?: "")
        private set

    val hasPasscode: Boolean get() = passcode.isNotEmpty()
    val game: LiveGame? get() = record?.live

    private var followJob: Job? = null
    private var lastTapAt = 0L
    private var optimisticEvents: List<LiveEvent>? = null
    private var lastWidgetGame: String? = null

    private val api: LeagueApi get() = LeagueApi(passcode = passcode)

    fun savePasscode(code: String) {
        passcode = code.trim()
        prefs.edit().putString("passcode", passcode).apply()
    }

    /** The site in the app was unlocked: the Score screen can score too. */
    fun adoptPasscode(code: String) {
        val trimmed = code.trim()
        if (trimmed.isNotEmpty() && trimmed != passcode) savePasscode(trimmed)
    }

    // ---- Following the live game ----

    fun startFollowing() {
        if (followJob != null || isPractice) return
        followJob = viewModelScope.launch {
            var failures = 0
            while (isActive) {
                try {
                    val since = record?.version
                    val started = System.currentTimeMillis()
                    val fresh = api.getLive(since)
                    failures = 0
                    connected = true
                    apply(fresh)
                    val quick = System.currentTimeMillis() - started < 1500 && fresh.version == since
                    delay(if (quick || fresh.live == null) 1500L else 50L)
                } catch (e: Exception) {
                    if (!isActive) break
                    failures += 1
                    connected = false
                    delay((min(15.0, 2.0.pow(min(failures, 4))) * 1000).toLong())
                }
            }
        }
    }

    fun stopFollowing() {
        followJob?.cancel()
        followJob = null
    }

    private fun apply(fresh: LiveRecord) {
        if (isPractice) return // a league answer arriving late
        val before = state
        val sameGame = fresh.live?.requestId == record?.live?.requestId
        record = fresh
        optimisticEvents = null
        val live = fresh.live
        if (live != null) {
            val after = LiveEngine.replay(live.setup, live.events)
            if (sameGame && !sending) Haptics.play(getApplication(), RallyChange.between(before, after))
            state = after
        } else {
            state = null
        }
        changed()
    }

    // ---- Practice games ----

    fun startPractice(format: String = "Doubles", taps: String = "") {
        stopFollowing()
        val now = System.currentTimeMillis().toDouble()
        var practice = DemoGame.newGame(format, now)
        if (taps.isNotEmpty()) practice = practice.copy(events = DemoGame.events(taps, now))
        isPractice = true
        record = null
        state = null
        optimisticEvents = null
        message = ""
        messageIsError = false
        showPractice(practice)
    }

    fun endPractice() {
        isPractice = false
        record = null
        state = null
        message = ""
        messageIsError = false
        changed()
        startFollowing()
    }

    private fun showPractice(practice: LiveGame) {
        val before = state
        val sameGame = record?.live?.requestId == practice.requestId
        record = LiveRecord(live = practice, version = "practice")
        val after = LiveEngine.replay(practice.setup, practice.events)
        if (sameGame) Haptics.play(getApplication(), RallyChange.between(before, after))
        state = after
        changed()
    }

    // ---- Actions ----

    fun tap(result: String) {
        val live = game ?: return
        val current = state ?: return
        if (!(isPractice || hasPasscode) || live.saved != null || current.over) return
        // Two taps closer than this are one tap that bounced.
        val now = System.currentTimeMillis()
        if (now - lastTapAt < 350) return
        lastTapAt = now
        if (isPractice) {
            showPractice(live.copy(events = live.events + LiveEvent(result, now.toDouble(), DemoGame.SOURCE)))
            return
        }
        val events = (optimisticEvents ?: live.events) + LiveEvent(result, now.toDouble(), "android")
        show(events, live)
        send { it.tap(result) }
    }

    fun undo() {
        val live = game ?: return
        if (isPractice) {
            if (live.events.isEmpty()) return
            showPractice(live.copy(events = live.events.dropLast(1)))
            return
        }
        if (!hasPasscode || live.saved != null) return
        val events = optimisticEvents ?: live.events
        if (events.isEmpty()) return
        show(events.dropLast(1), live)
        send { it.tap("Undo") }
    }

    fun saveGame() {
        if (isPractice || !hasPasscode || game == null) return
        message = "Saving…"
        messageIsError = false
        send { it.save() }
    }

    fun rematch() {
        if (isPractice) {
            val live = game ?: return
            showPractice(DemoGame.rematch(live, System.currentTimeMillis().toDouble()))
            return
        }
        if (!hasPasscode) return
        message = "Starting the rematch…"
        messageIsError = false
        send { it.rematch() }
    }

    fun refresh() {
        if (isPractice) return
        viewModelScope.launch {
            try { apply(api.getLive()) } catch (e: Exception) {}
        }
    }

    private fun show(events: List<LiveEvent>, live: LiveGame) {
        val before = state
        val after = LiveEngine.replay(live.setup, events)
        optimisticEvents = events
        state = after
        Haptics.play(getApplication(), RallyChange.between(before, after))
    }

    private fun send(call: suspend (LeagueApi) -> TapResponse) {
        val api = this.api
        sending = true
        viewModelScope.launch {
            try {
                val res = call(api)
                message = res.text ?: ""
                messageIsError = false
            } catch (e: Exception) {
                message = e.message ?: "Couldn't reach the league. Try again."
                messageIsError = true
                Haptics.failure(getApplication())
            }
            sending = false
            try { apply(api.getLive()) } catch (e: Exception) {}
        }
    }

    /** Keep the live-score notification and the widget in step. */
    private fun changed() {
        notifier.sync(game, state, isPractice)
        val key = game?.let { "${it.requestId}:${state?.call}:${it.saved != null}" }
        if (key != lastWidgetGame) {
            lastWidgetGame = key
            viewModelScope.launch {
                try { LeagueWidget().updateAll(getApplication()) } catch (e: Exception) {}
            }
        }
    }

    override fun onCleared() {
        notifier.cancel()
        super.onCleared()
    }
}

/** Different buzzes, so you can keep your eyes on the ball. */
object Haptics {
    private fun vibrator(context: Context): Vibrator? =
        if (Build.VERSION.SDK_INT >= 31) {
            context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }

    fun play(context: Context, change: RallyChange) {
        val effect = when (change) {
            RallyChange.POINT -> predefined(VibrationEffect.EFFECT_CLICK, 30)
            RallyChange.SECOND_SERVER -> predefined(VibrationEffect.EFFECT_TICK, 15)
            RallyChange.SIDE_OUT -> predefined(VibrationEffect.EFFECT_HEAVY_CLICK, 60)
            RallyChange.GAME_POINT -> predefined(VibrationEffect.EFFECT_DOUBLE_CLICK, 90)
            RallyChange.GAME_OVER -> VibrationEffect.createWaveform(longArrayOf(0, 80, 70, 80, 70, 200), -1)
            RallyChange.UNDO -> predefined(VibrationEffect.EFFECT_TICK, 15)
            RallyChange.NONE -> null
        } ?: return
        try { vibrator(context)?.vibrate(effect) } catch (e: Exception) {}
    }

    fun failure(context: Context) {
        try { vibrator(context)?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 120, 80, 120), -1)) } catch (e: Exception) {}
    }

    private fun predefined(id: Int, fallbackMs: Long): VibrationEffect =
        if (Build.VERSION.SDK_INT >= 29) VibrationEffect.createPredefined(id)
        else VibrationEffect.createOneShot(fallbackMs, VibrationEffect.DEFAULT_AMPLITUDE)
}
