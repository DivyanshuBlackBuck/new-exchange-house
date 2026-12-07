package com.newexchangehouse.data.remote

import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.newexchangehouse.data.local.entity.AuditLogEntity
import com.newexchangehouse.data.local.entity.JournalEntryEntity
import com.newexchangehouse.data.local.entity.JournalLineEntity
import com.newexchangehouse.domain.accounting.JournalEntry
import kotlinx.serialization.Serializable

/**
 * Wire formats stored in the outbox (as JSON) and in Firestore (as maps). Field names here are
 * validated by firestore.rules — change both together and bump [SCHEMA_VERSION].
 */
const val SCHEMA_VERSION = 1L

@Serializable
data class JournalLineDto(
    val a: String,        // account code
    val d: Long,          // debit paise
    val c: Long,          // credit paise
    val p: String? = null,// party id
    val t: String? = null,// tag
)

@Serializable
data class JournalEntryDto(
    val id: String,
    val businessId: String,
    val branchId: String,
    val type: String,
    val epochDay: Long,
    val amountPaise: Long,
    val sourceId: String? = null,
    val narration: String = "",
    val reversesEntryId: String? = null,
    val createdBy: String,
    val createdAtMillis: Long,
    val totalDebitPaise: Long,
    val totalCreditPaise: Long,
    val lines: List<JournalLineDto>,
) {
    fun toFirestore(): Map<String, Any?> = mapOf(
        "id" to id,
        "businessId" to businessId,
        "branchId" to branchId,
        "type" to type,
        "epochDay" to epochDay,
        "amountPaise" to amountPaise,
        "sourceId" to sourceId,
        "narration" to narration,
        "reversesEntryId" to reversesEntryId,
        "createdBy" to createdBy,
        "createdAtMillis" to createdAtMillis,
        "totalDebitPaise" to totalDebitPaise,
        "totalCreditPaise" to totalCreditPaise,
        "lines" to lines.map { mapOf("a" to it.a, "d" to it.d, "c" to it.c, "p" to it.p, "t" to it.t) },
        "schemaVersion" to SCHEMA_VERSION,
        "syncedAt" to FieldValue.serverTimestamp(),
    )

    fun toEntities(synced: Boolean): Pair<JournalEntryEntity, List<JournalLineEntity>> {
        val entry = JournalEntryEntity(
            id = id, businessId = businessId, branchId = branchId, type = type, entryEpochDay = epochDay,
            amountPaise = amountPaise, sourceId = sourceId, narration = narration,
            reversesEntryId = reversesEntryId, createdBy = createdBy, createdAtMillis = createdAtMillis,
            synced = synced,
        )
        val lineEntities = lines.mapIndexed { i, l ->
            JournalLineEntity(
                entryId = id, lineNo = i, businessId = businessId, entryEpochDay = epochDay, entryType = type,
                createdBy = createdBy, accountCode = l.a, debitPaise = l.d, creditPaise = l.c, partyId = l.p, tag = l.t,
            )
        }
        return entry to lineEntities
    }

    /** Integrity check for downloaded entries; malformed or unbalanced docs are never imported. */
    fun isBalanced(): Boolean =
        lines.size >= 2 && lines.all { it.d >= 0 && it.c >= 0 && ((it.d > 0) xor (it.c > 0)) } &&
            lines.sumOf { it.d } == lines.sumOf { it.c } && lines.sumOf { it.d } == totalDebitPaise

    companion object {
        fun from(e: JournalEntry) = JournalEntryDto(
            id = e.id,
            businessId = e.businessId,
            branchId = e.branchId,
            type = e.type.code,
            epochDay = e.date.toEpochDay(),
            amountPaise = e.amount.paise,
            sourceId = e.sourceId,
            narration = e.narration,
            reversesEntryId = e.reversesEntryId,
            createdBy = e.createdBy,
            createdAtMillis = e.createdAtMillis,
            totalDebitPaise = e.totalDebit.paise,
            totalCreditPaise = e.totalCredit.paise,
            lines = e.lines.map { JournalLineDto(it.account.code, it.debit.paise, it.credit.paise, it.partyId, it.tag) },
        )

        @Suppress("UNCHECKED_CAST")
        fun fromSnapshot(doc: DocumentSnapshot): JournalEntryDto? = runCatching {
            val rawLines = doc.get("lines") as? List<Map<String, Any?>> ?: return null
            JournalEntryDto(
                id = doc.id,
                businessId = doc.getString("businessId")!!,
                branchId = doc.getString("branchId")!!,
                type = doc.getString("type")!!,
                epochDay = doc.getLong("epochDay")!!,
                amountPaise = doc.getLong("amountPaise")!!,
                sourceId = doc.getString("sourceId"),
                narration = doc.getString("narration").orEmpty(),
                reversesEntryId = doc.getString("reversesEntryId"),
                createdBy = doc.getString("createdBy")!!,
                createdAtMillis = doc.getLong("createdAtMillis")!!,
                totalDebitPaise = doc.getLong("totalDebitPaise")!!,
                totalCreditPaise = doc.getLong("totalCreditPaise")!!,
                lines = rawLines.map {
                    JournalLineDto(
                        a = it["a"] as String,
                        d = (it["d"] as Number).toLong(),
                        c = (it["c"] as Number).toLong(),
                        p = it["p"] as String?,
                        t = it["t"] as String?,
                    )
                },
            )
        }.getOrNull()
    }
}

@Serializable
data class AuditLogDto(
    val id: String,
    val businessId: String,
    val userId: String,
    val action: String,
    val recordType: String,
    val recordId: String,
    val timestampMillis: Long,
    val before: String? = null,
    val after: String? = null,
    val reason: String? = null,
) {
    fun toFirestore(): Map<String, Any?> = mapOf(
        "id" to id,
        "businessId" to businessId,
        "userId" to userId,
        "action" to action,
        "recordType" to recordType,
        "recordId" to recordId,
        "timestampMillis" to timestampMillis,
        "before" to before,
        "after" to after,
        "reason" to reason,
        "schemaVersion" to SCHEMA_VERSION,
        "syncedAt" to FieldValue.serverTimestamp(),
    )

    companion object {
        fun from(e: AuditLogEntity) = AuditLogDto(
            e.id, e.businessId, e.userId, e.action, e.recordType, e.recordId, e.timestampMillis,
            e.beforeJson, e.afterJson, e.reason,
        )
    }
}
