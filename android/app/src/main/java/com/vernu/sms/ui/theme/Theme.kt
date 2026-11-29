package com.vernu.sms.ui.theme

import android.app.Activity
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

private val LightColorScheme = lightColorScheme(
    primary = Emerald500,
    onPrimary = Color.White,
    primaryContainer = EmeraldLight,
    onPrimaryContainer = Emerald900,
    secondary = Teal700,
    onSecondary = Color.White,
    secondaryContainer = Teal100,
    onSecondaryContainer = Teal700,
    tertiary = Lime500,
    onTertiary = Color(0xFF1A2E05),
    tertiaryContainer = Lime100,
    onTertiaryContainer = Color(0xFF365314),
    background = Gray50,
    onBackground = Gray900,
    surface = Color.White,
    onSurface = Gray900,
    surfaceVariant = Gray100,
    onSurfaceVariant = Gray600,
    outline = Gray200,
    error = Red500,
)

private val DarkColorScheme = darkColorScheme(
    primary = Emerald400,
    onPrimary = Color(0xFF00382A),
    primaryContainer = Emerald900,
    onPrimaryContainer = Emerald100,
    secondary = Teal500,
    onSecondary = Color(0xFF00201C),
    secondaryContainer = Teal700,
    onSecondaryContainer = Teal100,
    tertiary = Lime500,
    onTertiary = Color(0xFF1A2E05),
    tertiaryContainer = Color(0xFF365314),
    onTertiaryContainer = Lime100,
    background = Gray900,
    onBackground = Gray100,
    surface = Color(0xFF10231C),
    onSurface = Gray100,
    surfaceVariant = Color(0xFF1B3730),
    onSurfaceVariant = Gray400,
    outline = Color(0xFF2F4A43),
    error = Red500,
)

@Composable
fun EcoTextTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit
) {
    val colorScheme = when {
        dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> {
            val context = LocalContext.current
            if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        }
        darkTheme -> DarkColorScheme
        else -> LightColorScheme
    }

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as Activity).window
            window.statusBarColor = colorScheme.background.toArgb()
            WindowCompat.getInsetsController(window, view).isAppearanceLightStatusBars = !darkTheme
        }
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = Typography,
        content = content
    )
}
