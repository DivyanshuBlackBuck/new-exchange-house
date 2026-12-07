package com.newexchangehouse.core.constants

/**
 * Single source of truth for Firestore collection names. Must stay in sync with firestore.rules
 * and DATABASE_SCHEMA.md. All business data lives under businesses/{businessId}/... so security
 * rules can scope every read/write to members of that business.
 */
object FirestorePaths {
    const val USERS = "users"
    const val USER_PRIVATE = "private"          // users/{uid}/private/{doc}
    const val USER_PREFERENCES_DOC = "preferences"

    const val BUSINESSES = "businesses"
    const val MEMBERS = "members"               // businesses/{bid}/members/{uid}
    const val BRANCHES = "branches"             // businesses/{bid}/branches/{branchId}
    const val INVITES = "invites"               // invites/{code} (top level; looked up by code)
    const val JOURNAL_ENTRIES = "journal_entries"
    const val AUDIT_LOGS = "audit_logs"
    const val SETTINGS = "settings"             // businesses/{bid}/settings/{doc}

    const val MAIN_BRANCH_ID = "main"

    fun business(bid: String) = "$BUSINESSES/$bid"
    fun member(bid: String, uid: String) = "$BUSINESSES/$bid/$MEMBERS/$uid"
    fun businessCollection(bid: String, collection: String) = "$BUSINESSES/$bid/$collection"
}
