package com.newexchangehouse.core.security

import com.google.firebase.FirebaseApp
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory

/**
 * Debug builds use the App Check debug provider. On first run it logs a debug token
 * ("DebugAppCheckProvider: Enter this debug secret…") that you register in Firebase Console →
 * App Check → Apps → Manage debug tokens. See FIREBASE_SETUP.md.
 */
object AppCheckInstaller {
    fun install(app: FirebaseApp) {
        FirebaseAppCheck.getInstance(app).installAppCheckProviderFactory(DebugAppCheckProviderFactory.getInstance())
    }
}
