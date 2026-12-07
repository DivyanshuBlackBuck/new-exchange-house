package com.newexchangehouse.data.repository

import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.core.constants.FirestorePaths
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.core.utils.IdGenerator
import com.newexchangehouse.data.remote.AppErrorException
import com.newexchangehouse.data.remote.snapshotFlow
import com.newexchangehouse.data.remote.toAppError
import com.newexchangehouse.domain.model.AuthUser
import com.newexchangehouse.domain.model.Business
import com.newexchangehouse.domain.model.Invite
import com.newexchangehouse.domain.model.InviteStatus
import com.newexchangehouse.domain.model.Member
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.domain.model.UserProfile
import com.newexchangehouse.domain.repository.BusinessRepository
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await
import java.util.Date
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Business setup and membership. These operations are online-only on purpose: they create the
 * documents that firestore.rules use to decide who may access a business, and the rules verify
 * each write atomically (see "business creation" and "invite redemption" in firestore.rules).
 */
@OptIn(ExperimentalCoroutinesApi::class)
@Singleton
class BusinessRepositoryImpl @Inject constructor(
    private val db: FirebaseFirestore,
    private val time: TimeProvider,
) : BusinessRepository {

    private fun userRef(uid: String) = db.collection(FirestorePaths.USERS).document(uid)
    private fun businessRef(bid: String) = db.collection(FirestorePaths.BUSINESSES).document(bid)
    private fun memberRef(bid: String, uid: String) = businessRef(bid).collection(FirestorePaths.MEMBERS).document(uid)
    private fun inviteRef(code: String) = db.collection(FirestorePaths.INVITES).document(code)

    override fun observeSession(user: AuthUser): Flow<Session> =
        userRef(user.uid).snapshotFlow().filter(::isAuthoritative).flatMapLatest { userDoc ->
            val profile = userDoc?.takeIf { it.exists() }?.let {
                UserProfile(
                    uid = user.uid,
                    email = it.getString("email") ?: user.email,
                    displayName = it.getString("displayName") ?: user.displayName.orEmpty(),
                    activeBusinessId = it.getString("activeBusinessId"),
                )
            }
            val bid = profile?.activeBusinessId
            if (bid == null) {
                flowOf(Session(user, profile, null, null))
            } else {
                combine(
                    businessRef(bid).snapshotFlow().filter(::isAuthoritative),
                    memberRef(bid, user.uid).snapshotFlow().filter(::isAuthoritative),
                ) { b, m ->
                    Session(user, profile, b?.toBusiness(), m?.toMember(bid))
                }
            }
        }

    override suspend fun createBusiness(user: AuthUser, business: Business): AppResult<String> = try {
        val bid = IdGenerator.newId()
        val batch = db.batch()
        batch.set(
            businessRef(bid), mapOf(
                "id" to bid,
                "name" to business.name,
                "ownerUid" to user.uid,
                "address" to business.address,
                "phone" to business.phone,
                "email" to business.email,
                "gstin" to business.gstin,
                "currency" to "INR",
                "invoicePrefix" to business.invoicePrefix,
                "lowStockThreshold" to business.lowStockThreshold.toLong(),
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp(),
            )
        )
        batch.set(memberRef(bid, user.uid), memberDoc(bid, user, Role.OWNER, inviteCode = null))
        batch.set(
            businessRef(bid).collection(FirestorePaths.BRANCHES).document(FirestorePaths.MAIN_BRANCH_ID), mapOf(
                "id" to FirestorePaths.MAIN_BRANCH_ID,
                "businessId" to bid,
                "name" to "Main",
                "address" to business.address,
                "createdAt" to FieldValue.serverTimestamp(),
            )
        )
        batch.set(userRef(user.uid), userDoc(user, bid), SetOptions.merge())
        batch.commit().await()
        AppResult.Success(bid)
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    override suspend fun joinWithInvite(user: AuthUser, code: String): AppResult<String> = try {
        val bid = db.runTransaction { tx ->
            val inviteSnap = tx.get(inviteRef(code))
            if (!inviteSnap.exists()) throw AppErrorException(AppError.InviteInvalid)
            val invite = inviteSnap.toInvite() ?: throw AppErrorException(AppError.InviteInvalid)
            if (invite.status != InviteStatus.PENDING) throw AppErrorException(AppError.InviteInvalid)
            if (invite.expiresAtMillis < time.now().toEpochMilli()) throw AppErrorException(AppError.InviteExpired)
            val existing = tx.get(memberRef(invite.businessId, user.uid))
            if (existing.exists()) throw AppErrorException(AppError.AlreadyMember)

            tx.update(
                inviteRef(code), mapOf(
                    "status" to "used",
                    "usedBy" to user.uid,
                    "usedAt" to FieldValue.serverTimestamp(),
                )
            )
            tx.set(memberRef(invite.businessId, user.uid), memberDoc(invite.businessId, user, invite.role, code))
            tx.set(userRef(user.uid), userDoc(user, invite.businessId), SetOptions.merge())
            invite.businessId
        }.await()
        AppResult.Success(bid)
    } catch (e: Exception) {
        AppResult.Failure(unwrap(e).toAppError())
    }

    override suspend fun createInvite(businessId: String, businessName: String, role: Role, createdBy: String): AppResult<Invite> = try {
        val code = IdGenerator.newInviteCode()
        val expires = time.now().toEpochMilli() + TimeUnit.DAYS.toMillis(INVITE_VALID_DAYS)
        inviteRef(code).set(
            mapOf(
                "code" to code,
                "businessId" to businessId,
                "businessName" to businessName,
                "role" to role.code,
                "createdBy" to createdBy,
                "createdAt" to FieldValue.serverTimestamp(),
                "expiresAt" to Timestamp(Date(expires)),
                "status" to "pending",
                "usedBy" to null,
            )
        ).await()
        AppResult.Success(Invite(code, businessId, businessName, role, createdBy, expires, InviteStatus.PENDING, null))
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    override suspend fun revokeInvite(code: String): AppResult<Unit> = try {
        inviteRef(code).update(mapOf("status" to "revoked")).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    override fun observeMembers(businessId: String): Flow<List<Member>> =
        businessRef(businessId).collection(FirestorePaths.MEMBERS).snapshotFlow().map { snap ->
            snap?.documents?.mapNotNull { it.toMember(businessId) }?.sortedBy { it.role.ordinal }.orEmpty()
        }

    override fun observeInvites(businessId: String): Flow<List<Invite>> =
        db.collection(FirestorePaths.INVITES)
            .whereEqualTo("businessId", businessId)
            .whereEqualTo("status", "pending")
            .snapshotFlow()
            .map { snap -> snap?.documents?.mapNotNull { it.toInvite() }?.sortedByDescending { it.expiresAtMillis }.orEmpty() }

    override suspend fun updateMember(businessId: String, uid: String, role: Role, active: Boolean): AppResult<Unit> = try {
        memberRef(businessId, uid).update(
            mapOf("role" to role.code, "active" to active, "updatedAt" to FieldValue.serverTimestamp())
        ).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    override suspend fun updateBusinessProfile(business: Business): AppResult<Unit> = try {
        businessRef(business.id).update(
            mapOf(
                "name" to business.name,
                "address" to business.address,
                "phone" to business.phone,
                "email" to business.email,
                "gstin" to business.gstin,
                "invoicePrefix" to business.invoicePrefix,
                "lowStockThreshold" to business.lowStockThreshold.toLong(),
                "updatedAt" to FieldValue.serverTimestamp(),
            )
        ).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    /**
     * Offline with an empty cache, Firestore reports "document missing" from cache. Treating that
     * as real would send a signed-in user to business setup, so cache-only "missing" results are
     * ignored until the server answers.
     */
    private fun isAuthoritative(doc: DocumentSnapshot?): Boolean =
        doc == null || doc.exists() || !doc.metadata.isFromCache

    // --- mapping -------------------------------------------------------------------------------

    private fun memberDoc(bid: String, user: AuthUser, role: Role, inviteCode: String?) = mapOf(
        "uid" to user.uid,
        "businessId" to bid,
        "role" to role.code,
        "displayName" to (user.displayName ?: user.email),
        "email" to user.email,
        "active" to true,
        "inviteCode" to inviteCode,
        "joinedAt" to FieldValue.serverTimestamp(),
    )

    private fun userDoc(user: AuthUser, bid: String) = mapOf(
        "uid" to user.uid,
        "email" to user.email,
        "displayName" to (user.displayName ?: user.email),
        "activeBusinessId" to bid,
    )

    private fun DocumentSnapshot.toBusiness(): Business? = if (!exists()) null else Business(
        id = id,
        name = getString("name").orEmpty(),
        ownerUid = getString("ownerUid").orEmpty(),
        address = getString("address").orEmpty(),
        phone = getString("phone").orEmpty(),
        email = getString("email").orEmpty(),
        gstin = getString("gstin").orEmpty(),
        currency = getString("currency") ?: "INR",
        invoicePrefix = getString("invoicePrefix") ?: "NEH",
        lowStockThreshold = (getLong("lowStockThreshold") ?: 2L).toInt(),
    )

    private fun DocumentSnapshot.toMember(bid: String): Member? {
        if (!exists()) return null
        val role = Role.fromCode(getString("role")) ?: return null
        return Member(
            uid = id,
            businessId = bid,
            role = role,
            displayName = getString("displayName").orEmpty(),
            email = getString("email").orEmpty(),
            active = getBoolean("active") ?: false,
            joinedAtMillis = getTimestamp("joinedAt")?.toDate()?.time,
        )
    }

    private fun DocumentSnapshot.toInvite(): Invite? {
        val role = Role.fromCode(getString("role")) ?: return null
        val status = when (getString("status")) {
            "pending" -> InviteStatus.PENDING
            "used" -> InviteStatus.USED
            "revoked" -> InviteStatus.REVOKED
            else -> InviteStatus.EXPIRED
        }
        return Invite(
            code = id,
            businessId = getString("businessId") ?: return null,
            businessName = getString("businessName").orEmpty(),
            role = role,
            createdBy = getString("createdBy").orEmpty(),
            expiresAtMillis = getTimestamp("expiresAt")?.toDate()?.time ?: 0L,
            status = status,
            usedBy = getString("usedBy"),
        )
    }

    private fun unwrap(e: Throwable): Throwable {
        var t: Throwable = e
        while (t !is AppErrorException && t.cause != null && t.cause !== t) t = t.cause!!
        return if (t is AppErrorException) t else e
    }

    companion object {
        const val INVITE_VALID_DAYS = 7L
    }
}
