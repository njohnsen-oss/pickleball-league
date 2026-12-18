package com.njohnsen.pickleballers

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider

/**
 * Home screen widget: the live game's score while one is on, otherwise the
 * top 3 of the standings. It reads the league's public data itself.
 */
class LeagueWidget : GlanceAppWidget() {
    private sealed interface Data {
        data class Live(val labelA: String, val labelB: String, val scoreA: Int, val scoreB: Int,
                        val colorA: String, val colorB: String, val line: String) : Data
        data class Standings(val top: List<LeaderboardRow>) : Data
    }

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val data = load()
        provideContent { Content(data) }
    }

    private suspend fun load(): Data {
        val api = LeagueApi()
        try {
            val game = api.getLive().live
            if (game != null && game.saved == null) {
                val s = LiveEngine.replay(game.setup, game.events)
                val line = if (s.over) "Final" else "${s.call} · ${firstName(s.server)} serves"
                return Data.Live(game.setup.label(Side.A), game.setup.label(Side.B), s.scoreA, s.scoreB,
                    game.setup.colorHex(Side.A) ?: "#C8FF2E", game.setup.colorHex(Side.B) ?: "#2EE6FF", line)
            }
        } catch (e: Exception) {
            // Fall through to the standings.
        }
        val rows = try { api.getLeaderboard() } catch (e: Exception) { emptyList() }
        return Data.Standings(rows.filter { !it.provisional }.take(3))
    }

    @Composable
    private fun Content(data: Data) {
        val tab = if (data is Data.Live) "score" else "standings"
        Column(
            modifier = GlanceModifier.fillMaxSize().background(Palette.bg).padding(12.dp)
                .clickable(actionStartActivity(Intent().setClassName("com.njohnsen.pickleballers", "com.njohnsen.pickleballers.MainActivity").putExtra("startTab", tab))),
        ) {
            when (data) {
                is Data.Live -> {
                    Text("Live", style = TextStyle(color = ColorProvider(Palette.lime), fontSize = 12.sp, fontWeight = FontWeight.Bold))
                    Spacer(GlanceModifier.height(4.dp))
                    ScoreRow(data.labelA, data.scoreA, hexColor(data.colorA))
                    ScoreRow(data.labelB, data.scoreB, hexColor(data.colorB))
                    Spacer(GlanceModifier.height(4.dp))
                    Text(data.line, style = TextStyle(color = ColorProvider(Palette.text2), fontSize = 13.sp))
                }
                is Data.Standings -> {
                    Text("Standings", style = TextStyle(color = ColorProvider(Palette.lime), fontSize = 12.sp, fontWeight = FontWeight.Bold))
                    Spacer(GlanceModifier.height(4.dp))
                    if (data.top.isEmpty()) {
                        Text("Open the app to load the league.", style = TextStyle(color = ColorProvider(Palette.text2), fontSize = 13.sp))
                    }
                    data.top.forEachIndexed { i, row ->
                        Row(modifier = GlanceModifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("${i + 1}", style = TextStyle(color = ColorProvider(if (i == 0) Palette.gold else Palette.text3), fontSize = 14.sp, fontWeight = FontWeight.Bold))
                            Spacer(GlanceModifier.width(8.dp))
                            Text(row.shortName, style = TextStyle(color = ColorProvider(Palette.text), fontSize = 14.sp, fontWeight = FontWeight.Medium), modifier = GlanceModifier.defaultWeight())
                            Text("${row.rating.toInt()}", style = TextStyle(color = ColorProvider(Palette.text2), fontSize = 14.sp, fontWeight = FontWeight.Bold))
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun ScoreRow(label: String, score: Int, color: Color) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = TextStyle(color = ColorProvider(color), fontSize = 14.sp, fontWeight = FontWeight.Bold), modifier = GlanceModifier.defaultWeight(), maxLines = 1)
            Text("$score", style = TextStyle(color = ColorProvider(Palette.text), fontSize = 26.sp, fontWeight = FontWeight.Bold))
        }
    }
}

class LeagueWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = LeagueWidget()
}
