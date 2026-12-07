package com.newexchangehouse.presentation

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.core.os.LocaleListCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.newexchangehouse.NewExchangeHouseApp
import com.newexchangehouse.domain.model.ThemeMode
import com.newexchangehouse.presentation.navigation.AppNavHost
import com.newexchangehouse.presentation.screens.common.FirebaseNotConfiguredScreen
import com.newexchangehouse.presentation.theme.NewExchangeHouseTheme
import dagger.hilt.android.AndroidEntryPoint

/**
 * Single activity hosting Compose navigation. Extends AppCompatActivity so the per-user language
 * can be applied with AppCompatDelegate.setApplicationLocales (works on all supported Android
 * versions and keeps resource-based translations).
 */
@AndroidEntryPoint
class MainActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        if (!NewExchangeHouseApp.isFirebaseConfigured(application)) {
            setContent { NewExchangeHouseTheme { FirebaseNotConfiguredScreen() } }
            return
        }

        val viewModel: AppViewModel by viewModels()
        // Keep the splash briefly while the session resolves (from cache this is near-instant),
        // capped so a slow network never blocks the UI; a loading screen takes over after that.
        val splashStart = System.currentTimeMillis()
        splash.setKeepOnScreenCondition {
            viewModel.uiState.value is AppUiState.Loading && System.currentTimeMillis() - splashStart < 1_500
        }

        setContent {
            val uiState by viewModel.uiState.collectAsStateWithLifecycle()
            val prefs by viewModel.preferences.collectAsStateWithLifecycle()

            // Apply the signed-in user's language. Changing locales recreates the activity once.
            LaunchedEffect(prefs?.language) {
                val tag = prefs?.language?.tag ?: return@LaunchedEffect
                val current = AppCompatDelegate.getApplicationLocales().toLanguageTags()
                if (current != tag) AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(tag))
            }

            NewExchangeHouseTheme(themeMode = prefs?.theme ?: ThemeMode.SYSTEM) {
                AppNavHost(uiState = uiState)
            }
        }
    }
}
