package com.newexchangehouse.data.repository

import com.newexchangehouse.core.common.IoDispatcher
import com.newexchangehouse.data.local.AppDatabase
import com.newexchangehouse.data.local.dao.SyncDao
import com.newexchangehouse.data.sync.SyncScheduler
import com.newexchangehouse.data.sync.SyncStatusStore
import com.newexchangehouse.domain.model.SyncStatus
import com.newexchangehouse.domain.repository.SyncRepository
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SyncRepositoryImpl @Inject constructor(
    private val database: AppDatabase,
    private val syncDao: SyncDao,
    private val scheduler: SyncScheduler,
    private val statusStore: SyncStatusStore,
    @IoDispatcher private val io: CoroutineDispatcher,
) : SyncRepository {

    override fun observeStatus(): Flow<SyncStatus> = combine(
        syncDao.observePendingCount(),
        syncDao.observeFailedCount(),
        statusStore.lastSuccessMillis,
        combine(statusStore.lastErrorText, syncDao.observeLastError()) { a, b -> b ?: a },
        scheduler.observeRunning(),
    ) { pending, failed, last, error, running ->
        SyncStatus(pending, failed, last, error, running)
    }

    override fun requestSync(businessId: String) {
        scheduler.requestSync(businessId)
    }

    override suspend fun retryFailedAndSync(businessId: String) {
        syncDao.resetPermanentFailures()
        scheduler.requestSync(businessId)
    }

    override fun schedulePeriodic(businessId: String) = scheduler.schedulePeriodic(businessId)

    override fun cancelAll() = scheduler.cancelAll()

    override suspend fun pendingCount(): Int = syncDao.totalCount()

    override suspend fun clearLocalData() {
        withContext(io) {
            database.clearAllTables()
            statusStore.clear()
        }
    }
}
