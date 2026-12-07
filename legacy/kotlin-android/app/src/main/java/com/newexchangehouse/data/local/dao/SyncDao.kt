package com.newexchangehouse.data.local.dao

import androidx.room.Dao
import androidx.room.Query
import androidx.room.Upsert
import com.newexchangehouse.data.local.entity.SyncCursorEntity
import com.newexchangehouse.data.local.entity.SyncOperationEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface SyncDao {
    @Query(
        """
        SELECT * FROM sync_operations
        WHERE businessId = :businessId AND status IN ('PENDING', 'FAILED_RETRYABLE')
        ORDER BY createdAtMillis ASC LIMIT :limit
        """
    )
    suspend fun nextBatch(businessId: String, limit: Int): List<SyncOperationEntity>

    @Query("DELETE FROM sync_operations WHERE id = :id")
    suspend fun delete(id: String)

    @Query(
        """
        UPDATE sync_operations SET status = :status, attempts = attempts + 1, lastError = :error,
        updatedAtMillis = :now WHERE id = :id
        """
    )
    suspend fun markFailed(id: String, status: String, error: String?, now: Long)

    /** Manual retry: give permanently-failed operations another chance (e.g. after a role fix). */
    @Query("UPDATE sync_operations SET status = 'PENDING' WHERE status = 'FAILED_PERMANENT'")
    suspend fun resetPermanentFailures()

    @Query("SELECT COUNT(*) FROM sync_operations WHERE status IN ('PENDING', 'FAILED_RETRYABLE')")
    fun observePendingCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM sync_operations WHERE status = 'FAILED_PERMANENT'")
    fun observeFailedCount(): Flow<Int>

    @Query("SELECT lastError FROM sync_operations WHERE lastError IS NOT NULL ORDER BY updatedAtMillis DESC LIMIT 1")
    fun observeLastError(): Flow<String?>

    @Query("SELECT COUNT(*) FROM sync_operations")
    suspend fun totalCount(): Int

    @Query("SELECT * FROM sync_cursors WHERE businessId = :businessId AND collection = :collection")
    suspend fun cursor(businessId: String, collection: String): SyncCursorEntity?

    @Upsert
    suspend fun saveCursor(cursor: SyncCursorEntity)
}
