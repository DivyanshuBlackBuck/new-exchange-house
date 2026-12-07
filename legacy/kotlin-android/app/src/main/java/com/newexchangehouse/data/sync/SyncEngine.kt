package com.newexchangehouse.data.sync

import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.core.constants.FirestorePaths
import com.newexchangehouse.core.security.Permission
import com.newexchangehouse.core.security.RolePermissions.can
import com.newexchangehouse.data.local.dao.LedgerDao
import com.newexchangehouse.data.local.dao.SyncDao
import com.newexchangehouse.data.local.entity.SyncCursorEntity
import com.newexchangehouse.data.local.entity.SyncOpStatus
import com.newexchangehouse.data.remote.AuditLogDto
import com.newexchangehouse.data.remote.JournalEntryDto
import com.newexchangehouse.data.remote.isPermanentSyncFailure
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import javax.inject.Inject

sealed interface SyncOutcome {
    data object Success : SyncOutcome
    /** Some operations failed with a temporary error (network etc.) → retry with backoff. */
    data class Retry(val reason: String) : SyncOutcome
    /** Nothing can be done until the user signs in / joins a business. */
    data class Stopped(val reason: String) : SyncOutcome
}

/**
 * Room ⇄ Firestore synchronisation.
 *
 * PUSH: the outbox (sync_operations) is uploaded oldest-first. Each upload is "create if absent",
 *   so retries after a crash/network drop are idempotent. Success deletes the outbox row.
 *   Permission/validation errors are parked as FAILED_PERMANENT (shown to the user, retryable
 *   manually); transient errors stay retryable and WorkManager backs off exponentially.
 * PULL: journal entries other devices created are downloaded incrementally using a
 *   (syncedAt, documentId) cursor, and inserted with INSERT-OR-IGNORE. Because journal entries
 *   are immutable there are no edit conflicts to resolve; every entry is verified to balance
 *   before import.
 */
class SyncEngine @Inject constructor(
    private val remote: RemoteSyncDataSource,
    private val syncDao: SyncDao,
    private val ledgerDao: LedgerDao,
    private val json: Json,
    private val time: TimeProvider,
) {
    suspend fun run(businessId: String, uid: String): SyncOutcome {
        val pushProblem = push(businessId)
        val pullProblem = try {
            pull(businessId, uid)
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            e.javaClass.simpleName
        }
        val problem = pushProblem ?: pullProblem
        return if (problem == null) SyncOutcome.Success else SyncOutcome.Retry(problem)
    }

    /** @return a description of the first transient failure, or null if the queue drained. */
    internal suspend fun push(businessId: String): String? {
        var transient: String? = null
        val attempted = mutableSetOf<String>()
        while (true) {
            val batch = syncDao.nextBatch(businessId, PUSH_BATCH).filterNot { it.id in attempted }
            if (batch.isEmpty()) break
            for (op in batch) {
                attempted += op.id
                try {
                    val data = payloadFor(op.collection, op.payloadJson)
                    remote.createIfAbsent(op.businessId, op.collection, op.documentId, data)
                    syncDao.delete(op.id)
                    if (op.collection == FirestorePaths.JOURNAL_ENTRIES) ledgerDao.markSynced(op.documentId)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    val permanent = e.isPermanentSyncFailure() || e is IllegalArgumentException
                    val status = if (permanent) SyncOpStatus.FAILED_PERMANENT else SyncOpStatus.FAILED_RETRYABLE
                    syncDao.markFailed(op.id, status.name, e.javaClass.simpleName + (e.message?.let { ": ${it.take(120)}" } ?: ""), time.now().toEpochMilli())
                    if (!permanent) {
                        transient = transient ?: e.javaClass.simpleName
                        // Network is likely down: stop hammering, WorkManager will back off.
                        return transient
                    }
                }
            }
        }
        return transient
    }

    internal suspend fun pull(businessId: String, uid: String) {
        val role = remote.memberRole(businessId, uid) ?: return
        // Staff without financial permission may only read their own entries (enforced by rules too).
        val onlyMine = if (role.can(Permission.VIEW_FINANCIAL_SUMMARY)) null else uid
        val collection = if (onlyMine == null) FirestorePaths.JOURNAL_ENTRIES else "${FirestorePaths.JOURNAL_ENTRIES}#$uid"
        val saved = syncDao.cursor(businessId, collection)
        var cursor = saved?.let { RemoteCursor(it.lastSyncedAtSeconds, it.lastSyncedAtNanos, it.lastDocumentId) }
        repeat(MAX_PAGES) {
            val page = remote.pullJournal(businessId, cursor, onlyMine, PULL_PAGE)
            for (dto in page.entries) {
                if (dto.businessId != businessId || !dto.isBalanced()) continue // never import corrupt data
                val (entry, lines) = dto.toEntities(synced = true)
                if (!ledgerDao.insertRemote(entry, lines)) ledgerDao.markSynced(entry.id)
            }
            val last = page.last ?: return
            cursor = last
            syncDao.saveCursor(SyncCursorEntity(businessId, collection, last.seconds, last.nanos, last.documentId))
            if (page.rawCount < PULL_PAGE) return
        }
    }

    private fun payloadFor(collection: String, payload: String): Map<String, Any?> = when (collection) {
        FirestorePaths.JOURNAL_ENTRIES -> json.decodeFromString(JournalEntryDto.serializer(), payload).toFirestore()
        FirestorePaths.AUDIT_LOGS -> json.decodeFromString(AuditLogDto.serializer(), payload).toFirestore()
        else -> throw IllegalArgumentException("No sync codec for $collection")
    }

    companion object {
        const val PUSH_BATCH = 25
        const val PULL_PAGE = 200
        const val MAX_PAGES = 10
    }
}
