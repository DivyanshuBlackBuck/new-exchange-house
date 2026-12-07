package com.newexchangehouse.presentation.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp
import com.newexchangehouse.domain.model.ThemeMode

private val LightColors = lightColorScheme(
    primary = WalnutBrown,
    onPrimary = White,
    primaryContainer = WalnutContainer,
    onPrimaryContainer = PrimaryText,
    secondary = ChampagneGold,
    onSecondary = PrimaryText,
    secondaryContainer = GoldContainer,
    onSecondaryContainer = PrimaryText,
    tertiary = Success,
    onTertiary = White,
    background = WarmIvory,
    onBackground = PrimaryText,
    surface = White,
    onSurface = PrimaryText,
    surfaceVariant = IvoryVariant,
    onSurfaceVariant = SecondaryText,
    surfaceContainerLowest = White,
    surfaceContainerLow = Color(0xFFFBF8F2),
    surfaceContainer = White,
    surfaceContainerHigh = Color(0xFFF3ECE0),
    surfaceContainerHighest = IvoryVariant,
    outline = OutlineLight,
    outlineVariant = IvoryVariant,
    error = ErrorRed,
    onError = White,
)

private val DarkColors = darkColorScheme(
    primary = ChampagneGold,
    onPrimary = DarkBackground,
    primaryContainer = Color(0xFF4A3A1A),
    onPrimaryContainer = GoldContainer,
    secondary = WalnutLight,
    onSecondary = DarkBackground,
    secondaryContainer = Color(0xFF4A3426),
    onSecondaryContainer = WalnutContainer,
    tertiary = Success,
    onTertiary = White,
    background = DarkBackground,
    onBackground = WarmIvory,
    surface = DarkCard,
    onSurface = WarmIvory,
    surfaceVariant = DarkCardHigh,
    onSurfaceVariant = DarkSecondaryText,
    surfaceContainerLowest = DarkBackground,
    surfaceContainerLow = Color(0xFF222121),
    surfaceContainer = DarkCard,
    surfaceContainerHigh = DarkCardHigh,
    surfaceContainerHighest = Color(0xFF3A3634),
    outline = OutlineDark,
    outlineVariant = DarkCardHigh,
    error = ErrorRed,
    onError = White,
)

/** Semantic colours Material3 doesn't define. */
@Immutable
data class ExtendedColors(
    val success: Color,
    val warning: Color,
    val gold: Color,
    val positiveContainer: Color,
    val negativeContainer: Color,
)

val LocalExtendedColors = staticCompositionLocalOf {
    ExtendedColors(Success, Warning, ChampagneGold, Color(0xFFDCFCE7), Color(0xFFFEE2E2))
}

private val NehShapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp),
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(22.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

@Composable
fun NewExchangeHouseTheme(themeMode: ThemeMode = ThemeMode.SYSTEM, content: @Composable () -> Unit) {
    val dark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }
    val extended = if (dark) {
        ExtendedColors(Success, Warning, ChampagneGold, Color(0xFF14361F), Color(0xFF3F1D1D))
    } else {
        ExtendedColors(Success, Warning, ChampagneGold, Color(0xFFDCFCE7), Color(0xFFFEE2E2))
    }
    CompositionLocalProvider(LocalExtendedColors provides extended) {
        MaterialTheme(
            colorScheme = if (dark) DarkColors else LightColors,
            typography = NehTypography,
            shapes = NehShapes,
            content = content,
        )
    }
}

object NehTheme {
    val extended: ExtendedColors
        @Composable get() = LocalExtendedColors.current
}

/** Spacing scale used across all screens for consistent rhythm. */
object Spacing {
    val xs = 4.dp
    val sm = 8.dp
    val md = 12.dp
    val lg = 16.dp
    val xl = 24.dp
    val xxl = 32.dp
}
