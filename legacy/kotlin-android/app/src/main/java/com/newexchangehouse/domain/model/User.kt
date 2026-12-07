package com.newexchangehouse.domain.model

import com.newexchangehouse.core.security.Role

data class AuthUser(
    val uid: String,
    val email: String,
    val displayName: String?,
    val emailVerified: Boolean,
)

data class UserProfile(
    val uid: String,
    val email: String,
    val displayName: String,
    val activeBusinessId: String?,
)

data class Business(
    val id: String,
    val name: String,
    val ownerUid: String,
    val address: String,
    val phone: String,
    val email: String,
    val gstin: String,
    val currency: String = "INR",
    val invoicePrefix: String = "NEH",
    val lowStockThreshold: Int = 2,
)

data class Branch(val id: String, val businessId: String, val name: String, val address: String)

data class Member(
    val uid: String,
    val businessId: String,
    val role: Role,
    val displayName: String,
    val email: String,
    val active: Boolean,
    val joinedAtMillis: Long?,
)

enum class InviteStatus { PENDING, USED, REVOKED, EXPIRED }

data class Invite(
    val code: String,
    val businessId: String,
    val businessName: String,
    val role: Role,
    val createdBy: String,
    val expiresAtMillis: Long,
    val status: InviteStatus,
    val usedBy: String?,
)

/** Everything the app needs to know about "who am I, in which business, with which role". */
data class Session(
    val user: AuthUser,
    val profile: UserProfile?,
    val business: Business?,
    val member: Member?,
) {
    val role: Role? get() = member?.takeIf { it.active }?.role
    val businessId: String? get() = business?.id
    val branchId: String get() = com.newexchangehouse.core.constants.FirestorePaths.MAIN_BRANCH_ID
}
