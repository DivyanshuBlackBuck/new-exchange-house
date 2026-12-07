package com.newexchangehouse.data.sync

import com.google.firebase.Timestamp
import com.google.firebase.firestore.FieldPath
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.Source
import com.newexchangehouse.core.constants.FirestorePaths
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.data.remote.JournalEntryDto
import kotlinx.coroutines.tasks.await
import javax.inject.Inject
import javax.inject.Singleton

data class RemoteCursor(val seconds: Long, val nanos: Int, val documentId: String)

data class PulledPage(val entries: List<JournalEntryDto>, val last: RemoteCursor?, val rawCount: Int)

/** Abstraction over Firestore so the sync engine can be unit-tested with a fake. */
interface RemoteSyncDataSource {
    /**
     * Creates the document only if it does not already exist. Retrying after an interrupted
     * upload therefore never duplicates or overwrites anything (idempotent).
     * @return true if created now, false if it already existed.
     */
    suspend fun createIfAbsent(businessId: String, collection: String, documentId: String, data: Map<String, Any?>): Boolean

    suspend fun pullJournal(businessId: String, after: RemoteCursor?, onlyCreatedBy: String?, limit: Int): PulledPage

    suspend fun memberRole(businessId: String, uid: String): Role?
}

@Singleton
class FirestoreSyncDataSource @Inject constructor(private val db: FirebaseFirestore) : RemoteSyncDataSource {

    override suspend fun createIfAbsent(businessId: String, collection: String, documentId: String, data: Map<String, Any?>): Boolean {
        val ref = db.collection(FirestorePaths.BUSINESSES).document(businessId).collection(collection).document(documentId)
        return db.runTransaction { tx ->
            if (tx.get(ref).exists()) {
                false
            } else {
                tx.set(ref, data)
                true
            }
        }.await()
    }

    override suspend fun pullJournal(businessId: String, after: RemoteCursor?, onlyCreatedBy: String?, limit: Int): PulledPage {
        var query: Query = db.collection(FirestorePaths.BUSINESSES).document(businessId)
            .collection(FirestorePaths.JOURNAL_ENTRIES)
        if (onlyCreatedBy != null) query = query.whereEqualTo("createdBy", onlyCreatedBy)
        query = query.orderBy("syncedAt").orderBy(FieldPath.documentId())
        if (after != null) query = query.startAfter(Timestamp(after.seconds, after.nanos), after.documentId)
        // Source.SERVER: never treat the local Firestore cache as "already downloaded".
        val snap = query.limit(limit.toLong()).get(Source.SERVER).await()
        val docs = snap.documents
        val last = docs.lastOrNull()?.let { d ->
            d.getTimestamp("syncedAt")?.let { RemoteCursor(it.seconds, it.nanoseconds, d.id) }
        }
        return PulledPage(docs.mapNotNull { JournalEntryDto.fromSnapshot(it) }, last, docs.size)
    }

    override suspend fun memberRole(businessId: String, uid: String): Role? {
        val doc = db.collection(FirestorePaths.BUSINESSES).document(businessId)
            .collection(FirestorePaths.MEMBERS).document(uid).get().await()
        if (doc.getBoolean("active") != true) return null
        return Role.fromCode(doc.getString("role"))
    }
}
