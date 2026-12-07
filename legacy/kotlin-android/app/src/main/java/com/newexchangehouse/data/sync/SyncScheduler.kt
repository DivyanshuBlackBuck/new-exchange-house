package com.newexchangehouse.data.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.workDataOf
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * WorkManager scheduling. Work survives app restarts and device reboots, so queued offline
 * transactions are uploaded as soon as a network is available — even if the app is never reopened.
 */
/** What the data layer needs from the scheduler (lets repositories be tested without WorkManager). */
interface SyncRequester {
    fun requestSync(businessId: String)
}

@Singleton
class SyncScheduler @Inject constructor(@ApplicationContext private val context: Context) : SyncRequester {

    private val workManager get() = WorkManager.getInstance(context)

    private val constraints = Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED)
        .build()

    /** Sync soon (debounced by REPLACE-free KEEP semantics: one pending run at a time). */
    override fun requestSync(businessId: String) {
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setConstraints(constraints)
            .setInputData(workDataOf(SyncWorker.KEY_BUSINESS_ID to businessId))
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag(TAG)
            .build()
        // APPEND_OR_REPLACE: a request made while a sync is running queues one more run, so
        // writes made during a sync are not missed.
        workManager.enqueueUniqueWork(ONE_TIME_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }

    /** Background safety net: pull other devices' changes and retry failures every few hours. */
    fun schedulePeriodic(businessId: String) {
        val request = PeriodicWorkRequestBuilder<SyncWorker>(PERIODIC_HOURS, TimeUnit.HOURS)
            .setConstraints(constraints)
            .setInputData(workDataOf(SyncWorker.KEY_BUSINESS_ID to businessId))
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 60, TimeUnit.SECONDS)
            .addTag(TAG)
            .build()
        workManager.enqueueUniquePeriodicWork(PERIODIC_NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
    }

    fun cancelAll() {
        workManager.cancelAllWorkByTag(TAG)
    }

    fun observeRunning(): Flow<Boolean> =
        workManager.getWorkInfosByTagFlow(TAG).map { infos -> infos.any { it.state == WorkInfo.State.RUNNING } }

    companion object {
        const val TAG = "neh-sync"
        const val ONE_TIME_NAME = "neh-sync-now"
        const val PERIODIC_NAME = "neh-sync-periodic"
        /** Every 6 h keeps Firestore reads low (each empty pull costs ~1 read). */
        const val PERIODIC_HOURS = 6L
    }
}
