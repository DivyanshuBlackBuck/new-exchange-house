package com.newexchangehouse.data.sync

import android.content.Context
import androidx.hilt.work.HiltWorker
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.google.firebase.auth.FirebaseAuth
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject

@HiltWorker
class SyncWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val engine: SyncEngine,
    private val auth: FirebaseAuth,
    private val statusStore: SyncStatusStore,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val businessId = inputData.getString(KEY_BUSINESS_ID) ?: return Result.failure()
        val uid = auth.currentUser?.uid ?: return Result.failure()
        return when (val outcome = engine.run(businessId, uid)) {
            SyncOutcome.Success -> {
                statusStore.recordSuccess(System.currentTimeMillis())
                Result.success()
            }
            is SyncOutcome.Retry -> {
                statusStore.recordError(outcome.reason)
                if (runAttemptCount >= MAX_ATTEMPTS) Result.failure() else Result.retry()
            }
            is SyncOutcome.Stopped -> Result.failure()
        }
    }

    companion object {
        const val KEY_BUSINESS_ID = "businessId"
        const val MAX_ATTEMPTS = 10
    }
}
