package com.newexchangehouse.data.repository

import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.core.constants.FirestorePaths
import com.newexchangehouse.core.utils.DateRange
import com.newexchangehouse.core.utils.IdGenerator
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.data.local.dao.LedgerDao
import com.newexchangehouse.data.local.entity.AuditLogEntity
import com.newexchangehouse.data.local.entity.SyncOpStatus
import com.newexchangehouse.data.local.entity.SyncOperationEntity
import com.newexchangehouse.data.remote.AuditLogDto
import com.newexchangehouse.data.remote.JournalEntryDto
import com.newexchangehouse.data.sync.SyncRequester
import com.newexchangehouse.domain.accounting.AccountNet
import com.newexchangehouse.domain.accounting.EntryType
import com.newexchangehouse.domain.accounting.JournalEntry
import com.newexchangehouse.domain.accounting.JournalValidator
import com.newexchangehouse.domain.accounting.LedgerAccount
import com.newexchangehouse.domain.accounting.UnbalancedEntryException
import com.newexchangehouse.domain.model.RecentEntry
import com.newexchangehouse.domain.repository.LedgerRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.Json
import java.time.LocalDate
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class LedgerRepositoryImpl @Inject constructor(
    private val dao: LedgerDao,
    private val json: Json,
    private val time: TimeProvider,
    private val scheduler: SyncRequester,
) : LedgerRepository {

    override suspend fun post(entry: JournalEntry, auditAction: String): AppResult<Unit> {
        try {
            JournalValidator.validate(entry)
        } catch (e: UnbalancedEntryException) {
            return AppResult.Failure(AppError.Unknown(e.message))
        }
        val dto = JournalEntryDto.from(entry)
        val (entryEntity, lineEntities) = dto.toEntities(synced = false)
        val now = time.now().toEpochMilli()
        val audit = AuditLogEntity(
            id = IdGenerator.newId(),
            businessId = entry.businessId,
            userId = entry.createdBy,
            action = auditAction,
            recordType = FirestorePaths.JOURNAL_ENTRIES,
            recordId = entry.id,
            timestampMillis = now,
            beforeJson = null,
            // Only non-sensitive summary values are logged; full detail lives in the entry itself.
            afterJson = """{"type":"${entry.type.code}","amountPaise":${entry.amount.paise}}""",
            reason = entry.reversesEntryId?.let { "reverses:$it" },
        )
        val ops = listOf(
            SyncOperationEntity(
                id = "je_${entry.id}",
                businessId = entry.businessId,
                collection = FirestorePaths.JOURNAL_ENTRIES,
                documentId = entry.id,
                payloadJson = json.encodeToString(JournalEntryDto.serializer(), dto),
                status = SyncOpStatus.PENDING, attempts = 0, lastError = null,
                createdAtMillis = now, updatedAtMillis = now,
            ),
            SyncOperationEntity(
                id = "al_${audit.id}",
                businessId = entry.businessId,
                collection = FirestorePaths.AUDIT_LOGS,
                documentId = audit.id,
                payloadJson = json.encodeToString(AuditLogDto.serializer(), AuditLogDto.from(audit)),
                status = SyncOpStatus.PENDING, attempts = 0, lastError = null,
                createdAtMillis = now + 1, updatedAtMillis = now,
            ),
        )
        // Idempotent: a repeated post with the same entry id is a no-op (and still a success).
        dao.postLocal(entryEntity, lineEntities, audit, ops)
        scheduler.requestSync(entry.businessId)
        return AppResult.Success(Unit)
    }

    override fun observeNets(businessId: String, range: DateRange?, upTo: LocalDate?, createdBy: String?): Flow<List<AccountNet>> {
        val from = range?.startEpochDay ?: MIN_DAY
        val to = range?.endEpochDay ?: upTo?.toEpochDay() ?: MAX_DAY
        return dao.observeNets(businessId, from, to, createdBy).map { rows ->
            rows.mapNotNull { r -> accountOf(r.accountCode)?.let { AccountNet(it, Money(r.netPaise), r.partyId) } }
        }
    }

    override fun observeAmountByType(businessId: String, range: DateRange, createdBy: String?): Flow<Map<EntryType, Money>> =
        dao.observeAmountByType(businessId, range.startEpochDay, range.endEpochDay, createdBy).map { rows ->
            rows.mapNotNull { r -> runCatching { EntryType.fromCode(r.type) }.getOrNull()?.let { it to Money(r.amountPaise) } }.toMap()
        }

    override fun observeMoneyReceived(businessId: String, range: DateRange, createdBy: String?): Flow<Money> =
        dao.observeMoneyReceived(businessId, range.startEpochDay, range.endEpochDay, createdBy).map { Money(it) }

    override fun observeDailyNets(businessId: String, range: DateRange, createdBy: String?): Flow<Map<LocalDate, List<AccountNet>>> =
        dao.observeDailyNets(businessId, range.startEpochDay, range.endEpochDay, createdBy).map { rows ->
            rows.groupBy { LocalDate.ofEpochDay(it.entryEpochDay) }.mapValues { (_, list) ->
                list.mapNotNull { r -> accountOf(r.accountCode)?.let { AccountNet(it, Money(r.netPaise)) } }
            }
        }

    override fun observeRecent(businessId: String, limit: Int, createdBy: String?): Flow<List<RecentEntry>> =
        dao.observeRecent(businessId, limit, createdBy).map { rows ->
            rows.mapNotNull { r ->
                val type = runCatching { EntryType.fromCode(r.type) }.getOrNull() ?: return@mapNotNull null
                RecentEntry(r.id, type, LocalDate.ofEpochDay(r.entryEpochDay), Money(r.amountPaise), r.narration, r.reversed)
            }
        }

    override fun observeEntryCount(businessId: String, range: DateRange, createdBy: String?): Flow<Int> =
        dao.observeEntryCount(businessId, range.startEpochDay, range.endEpochDay, createdBy)

    override fun observeHasEntryOfType(businessId: String, type: EntryType): Flow<Boolean> =
        dao.observeHasActiveEntryOfType(businessId, type.code)

    /** Unknown codes (from a newer app version) are skipped rather than crashing older clients. */
    private fun accountOf(code: String): LedgerAccount? = runCatching { LedgerAccount.fromCode(code) }.getOrNull()

    private companion object {
        const val MIN_DAY = -1_000_000L
        const val MAX_DAY = 1_000_000L
    }
}
