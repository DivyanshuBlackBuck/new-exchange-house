package com.newexchangehouse.data.local.entity

import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * Journal entries are APPEND-ONLY. There is deliberately no UPDATE/DELETE DAO method for their
 * financial content: corrections are new REVERSAL entries. This also makes Room ⇄ Firestore sync
 * conflict-free for financial data (two devices can never edit the same entry).
 */
@Entity(
    tableName = "journal_entries",
    indices = [
        Index(value = ["businessId", "entryEpochDay"]),
        Index(value = ["businessId", "type"]),
        Index(value = ["reversesEntryId"]),
        Index(value = ["sourceId"]),
    ],
)
data class JournalEntryEntity(
    @PrimaryKey val id: String,
    val businessId: String,
    val branchId: String,
    val type: String,
    val entryEpochDay: Long,
    val amountPaise: Long,
    val sourceId: String?,
    val narration: String,
    val reversesEntryId: String?,
    val createdBy: String,
    val createdAtMillis: Long,
    /** True once the entry is confirmed in Firestore (pushed by this device or pulled). */
    val synced: Boolean,
)

@Entity(
    tableName = "journal_lines",
    primaryKeys = ["entryId", "lineNo"],
    foreignKeys = [ForeignKey(
        entity = JournalEntryEntity::class,
        parentColumns = ["id"],
        childColumns = ["entryId"],
        onDelete = ForeignKey.CASCADE,
    )],
    indices = [
        Index(value = ["businessId", "entryEpochDay", "accountCode"]),
        Index(value = ["businessId", "accountCode", "partyId"]),
        Index(value = ["entryId"]),
    ],
)
data class JournalLineEntity(
    val entryId: String,
    val lineNo: Int,
    // Denormalised from the entry for fast aggregate queries without joins.
    val businessId: String,
    val entryEpochDay: Long,
    val entryType: String,
    val createdBy: String,
    val accountCode: String,
    val debitPaise: Long,
    val creditPaise: Long,
    val partyId: String?,
    val tag: String?,
)

enum class SyncOpStatus { PENDING, FAILED_RETRYABLE, FAILED_PERMANENT }

/**
 * Outbox ("sync queue"). Written in the SAME Room transaction as the record it describes, so a
 * record can never exist locally without a pending upload — even if the app is killed right after.
 * Removed only after Firestore confirms the write.
 */
@Entity(
    tableName = "sync_operations",
    indices = [Index(value = ["status", "createdAtMillis"])],
)
data class SyncOperationEntity(
    @PrimaryKey val id: String,
    val businessId: String,
    /** Collection under businesses/{businessId}/ */
    val collection: String,
    val documentId: String,
    val payloadJson: String,
    val status: SyncOpStatus,
    val attempts: Int,
    val lastError: String?,
    val createdAtMillis: Long,
    val updatedAtMillis: Long,
)

/** Download position per collection: everything up to (syncedAt, documentId) has been pulled. */
@Entity(tableName = "sync_cursors", primaryKeys = ["businessId", "collection"])
data class SyncCursorEntity(
    val businessId: String,
    val collection: String,
    val lastSyncedAtSeconds: Long,
    val lastSyncedAtNanos: Int,
    val lastDocumentId: String,
)

@Entity(
    tableName = "audit_logs",
    indices = [Index(value = ["businessId", "timestampMillis"])],
)
data class AuditLogEntity(
    @PrimaryKey val id: String,
    val businessId: String,
    val userId: String,
    val action: String,
    val recordType: String,
    val recordId: String,
    val timestampMillis: Long,
    val beforeJson: String?,
    val afterJson: String?,
    val reason: String?,
)

/** Row types for aggregate queries. */
data class AccountNetRow(val accountCode: String, val partyId: String?, val netPaise: Long)
data class DailyAccountNetRow(val entryEpochDay: Long, val accountCode: String, val netPaise: Long)
data class TypeAmountRow(val type: String, val amountPaise: Long)
data class RecentEntryRow(
    val id: String,
    val type: String,
    val entryEpochDay: Long,
    val amountPaise: Long,
    val narration: String,
    val reversed: Boolean,
)
