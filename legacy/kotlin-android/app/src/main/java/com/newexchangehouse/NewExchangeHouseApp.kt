package com.newexchangehouse

import android.app.Application
import androidx.hilt.work.HiltWorkerFactory
import androidx.work.Configuration
import com.google.firebase.FirebaseApp
import com.newexchangehouse.core.security.AppCheckInstaller
import dagger.hilt.android.HiltAndroidApp
import javax.inject.Inject

@HiltAndroidApp
class NewExchangeHouseApp : Application(), Configuration.Provider {

    @Inject lateinit var workerFactory: HiltWorkerFactory

    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().setWorkerFactory(workerFactory).build()

    override fun onCreate() {
        super.onCreate()
        // Returns null when app/google-services.json was missing at build time.
        val app = FirebaseApp.initializeApp(this)
        if (app != null) AppCheckInstaller.install(app)
    }

    companion object {
        fun isFirebaseConfigured(application: Application): Boolean =
            FirebaseApp.getApps(application).isNotEmpty()
    }
}
