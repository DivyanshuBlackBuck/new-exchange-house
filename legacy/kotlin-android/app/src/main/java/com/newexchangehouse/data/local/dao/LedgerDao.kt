package com.newexchangehouse.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import com.newexchangehouse.data.local.entity.AccountNetRow
import com.newexchangehouse.data.local.entity.AuditLogEntity
import com.newexchangehouse.data.local.entity.DailyAccountNetRow
import com.newexchangehouse.data.local.entity.JournalEntryEntity
import com.newexchangehouse.data.local.entity.JournalLineEntity
import com.newexchangehouse.data.local.entity.RecentEntryRow
import com.newexchangehouse.data.local.entity.SyncOperationEntity
import com.newexchangehouse.data.local.entity.TypeAmountRow
import kotlinx.coroutines.flow.Flow

/**
 * All ledger queries take an optional `createdBy`: NULL means "all users" (financial roles),
 * a uid limits results to that user's own entries (staff roles).
 */
@Dao
interface LedgerDao {

    /** Returns -1 when the id already exists (idempotent re-post). */
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertEntry(entry: JournalEntryEntity): Long

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertLines(lines: List<JournalLineEntity>)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertAudit(log: AuditLogEntity)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertSyncOp(op: SyncOperationEntity)

    /**
     * Local post: entry + lines + audit + outbox ops in ONE transaction. If the entry id already
     * exists nothing is written (prevents duplicates from double taps / retries).
     * @return true if newly inserted.
     */
    @Transaction
    suspend fun postLocal(
        entry: JournalEntryEntity,
        lines: List<JournalLineEntity>,
        audit: AuditLogEntity,
        ops: List<SyncOperationEntity>,
    ): Boolean {
        if (insertEntry(entry) == -1L) return false
        insertLines(lines)
        insertAudit(audit)
        ops.forEach { insertSyncOp(it) }
        return true
    }

    /** Store an entry downloaded from Firestore (already synced). Ignored if present. */
    @Transaction
    suspend fun insertRemote(entry: JournalEntryEntity, lines: List<JournalLineEntity>): Boolean {
        if (insertEntry(entry) == -1L) return false
        insertLines(lines)
        return true
    }

    @Query("UPDATE journal_entries SET synced = 1 WHERE id = :id")
    suspend fun markSynced(id: String)

    @Query(
        """
        SELECT accountCode, NULL AS partyId, SUM(debitPaise) - SUM(creditPaise) AS netPaise
        FROM journal_lines
        WHERE businessId = :businessId
          AND entryEpochDay BETWEEN :fromDay AND :toDay
          AND (:createdBy IS NULL OR createdBy = :createdBy)
        GROUP BY accountCode
        """
    )
    fun observeNets(businessId: String, fromDay: Long, toDay: Long, createdBy: String?): Flow<List<AccountNetRow>>

    @Query(
        """
        SELECT accountCode, partyId, SUM(debitPaise) - SUM(creditPaise) AS netPaise
        FROM journal_lines
        WHERE businessId = :businessId AND accountCode = :accountCode
        GROUP BY partyId
        """
    )
    fun observePartyNets(businessId: String, accountCode: String): Flow<List<AccountNetRow>>

    @Query(
        """
        SELECT entryEpochDay, accountCode, SUM(debitPaise) - SUM(creditPaise) AS netPaise
        FROM journal_lines
        WHERE businessId = :businessId
          AND entryEpochDay BETWEEN :fromDay AND :toDay
          AND (:createdBy IS NULL OR createdBy = :createdBy)
        GROUP BY entryEpochDay, accountCode
        """
    )
    fun observeDailyNets(businessId: String, fromDay: Long, toDay: Long, createdBy: String?): Flow<List<DailyAccountNetRow>>

    /** Document amounts per entry type, excluding entries that have been reversed (cancelled). */
    @Query(
        """
        SELECT e.type AS type, SUM(e.amountPaise) AS amountPaise FROM journal_entries e
        WHERE e.businessId = :businessId
          AND e.entryEpochDay BETWEEN :fromDay AND :toDay
          AND (:createdBy IS NULL OR e.createdBy = :createdBy)
          AND NOT EXISTS(SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = e.id)
        GROUP BY e.type
        """
    )
    fun observeAmountByType(businessId: String, fromDay: Long, toDay: Long, createdBy: String?): Flow<List<TypeAmountRow>>

    /**
     * Money actually received from customers = debits to Cash/Bank/UPI on sale and customer-receipt
     * entries, minus any of those that were later reversed.
     */
    @Query(
        """
        SELECT COALESCE(SUM(l.debitPaise), 0)
        FROM journal_lines l
        WHERE l.businessId = :businessId
          AND l.entryEpochDay BETWEEN :fromDay AND :toDay
          AND l.accountCode IN ('1000', '1010', '1020')
          AND l.entryType IN ('sale', 'customer_receipt')
          AND (:createdBy IS NULL OR l.createdBy = :createdBy)
          AND NOT EXISTS(SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = l.entryId)
        """
    )
    fun observeMoneyReceived(businessId: String, fromDay: Long, toDay: Long, createdBy: String?): Flow<Long>

    @Query(
        """
        SELECT e.id, e.type, e.entryEpochDay, e.amountPaise, e.narration,
               EXISTS(SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = e.id) AS reversed
        FROM journal_entries e
        WHERE e.businessId = :businessId AND (:createdBy IS NULL OR e.createdBy = :createdBy)
        ORDER BY e.entryEpochDay DESC, e.createdAtMillis DESC
        LIMIT :limit
        """
    )
    fun observeRecent(businessId: String, limit: Int, createdBy: String?): Flow<List<RecentEntryRow>>

    @Query(
        """
        SELECT COUNT(*) FROM journal_entries
        WHERE businessId = :businessId AND entryEpochDay BETWEEN :fromDay AND :toDay
          AND (:createdBy IS NULL OR createdBy = :createdBy)
        """
    )
    fun observeEntryCount(businessId: String, fromDay: Long, toDay: Long, createdBy: String?): Flow<Int>

    @Query(
        """
        SELECT EXISTS(SELECT 1 FROM journal_entries e WHERE e.businessId = :businessId AND e.type = :type
          AND NOT EXISTS(SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = e.id))
        """
    )
    fun observeHasActiveEntryOfType(businessId: String, type: String): Flow<Boolean>
}
