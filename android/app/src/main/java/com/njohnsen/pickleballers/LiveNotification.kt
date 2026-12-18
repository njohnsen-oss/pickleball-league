package com.njohnsen.pickleballers

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * The live score as an ongoing notification (Android's version of the
 * iPhone's lock-screen score). It updates from the app while it's open;
 * updating it on every phone needs push messages, a later step.
 */
class LiveNotification(private val context: Context) {
    companion object {
        const val CHANNEL = "live-score"
        private const val ID = 11
        private const val FINAL_SCORE_STAYS_MS = 15 * 60 * 1000L
    }

    private var shownFor: String? = null

    private fun allowed(): Boolean =
        Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun ensureChannel() {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL) != null) return
        val channel = NotificationChannel(CHANNEL, "Live score", NotificationManager.IMPORTANCE_LOW).apply {
            description = "The live game's score while you follow it in the app."
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    @SuppressLint("MissingPermission") // allowed() checks it first
    fun sync(game: LiveGame?, state: LiveState?, practice: Boolean) {
        if (!allowed()) return
        if (game == null || state == null) {
            cancel()
            return
        }
        val finished = state.over || game.saved != null
        // Start only once a rally has been played; keep the final score a while.
        if (shownFor != game.requestId && (finished || (game.events.isEmpty() && !practice))) return
        ensureChannel()
        val a = game.setup.label(Side.A)
        val b = game.setup.label(Side.B)
        val title = "$a ${state.scoreA} - ${state.scoreB} $b"
        val text = when {
            state.over -> "${if (state.winner == Side.A) a else b} win${if (practice) " (practice)" else ""}"
            else -> "${if (state.gamePoint) "Game point · " else ""}${state.call} · ${firstName(state.server)} serves${if (practice) " (practice)" else ""}"
        }
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).putExtra("startTab", "score").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ball)
            .setContentTitle(title)
            .setContentText(text)
            .setOnlyAlertOnce(true)
            .setOngoing(!finished)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setColor(0xFFC8FF2E.toInt())
            .setContentIntent(open)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        if (finished) builder.setTimeoutAfter(FINAL_SCORE_STAYS_MS)
        try {
            NotificationManagerCompat.from(context).notify(ID, builder.build())
            shownFor = game.requestId
        } catch (e: SecurityException) {
            // Notifications were turned off for the app.
        }
    }

    fun cancel() {
        if (shownFor == null) return
        NotificationManagerCompat.from(context).cancel(ID)
        shownFor = null
    }
}
