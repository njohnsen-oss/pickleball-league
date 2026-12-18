package com.njohnsen.pickleballers

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** Chrome Arena colors (theme/tokens/tokens.json in the web repo). */
object Palette {
    val bg = Color(0xFF0A0A0C)
    val surface = Color(0xFF1A1B20)
    val surface2 = Color(0xFF23252B)
    val border = Color(0xFF2E3038)
    val text = Color(0xFFF4F6FA)
    val text2 = Color(0xFFAEB6C6)
    val text3 = Color(0xFF8A92A3)
    val lime = Color(0xFFC8FF2E)
    val cyan = Color(0xFF2EE6FF)
    val danger = Color(0xFFFF4D5E)
    val gold = Color(0xFFF2C14E)
}

fun hexColor(hex: String?, fallback: Color = Palette.lime): Color {
    val clean = hex?.removePrefix("#") ?: return fallback
    val value = clean.toLongOrNull(16) ?: return fallback
    return if (clean.length == 6) Color(0xFF000000 or value) else fallback
}

fun teamColor(setup: LiveSetup, side: Side): Color =
    hexColor(setup.colorHex(side), if (side == Side.A) Palette.lime else Palette.cyan)

@Composable
fun PickleballersTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Palette.lime,
            onPrimary = Palette.bg,
            secondary = Palette.cyan,
            background = Palette.bg,
            onBackground = Palette.text,
            surface = Palette.bg,
            onSurface = Palette.text,
            surfaceVariant = Palette.surface,
            onSurfaceVariant = Palette.text2,
            surfaceContainer = Palette.surface,
            error = Palette.danger,
        ),
        content = content,
    )
}
