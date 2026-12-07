package com.newexchangehouse.core.security

/**
 * Business roles. The string [code] is what is stored in Firestore (members/{uid}.role) and is
 * checked by firestore.rules — never rename a code without migrating data and rules together.
 */
enum class Role(val code: String) {
    OWNER("owner"),
    MANAGER("manager"),
    SALES_STAFF("sales"),
    INVENTORY_STAFF("inventory"),
    ACCOUNTANT("accountant");

    companion object {
        fun fromCode(code: String?): Role? = entries.firstOrNull { it.code == code }
        /** Roles an owner/manager may hand out through invites (nobody can invite a 2nd owner). */
        val invitable = listOf(MANAGER, SALES_STAFF, INVENTORY_STAFF, ACCOUNTANT)
    }
}

/** Granular permissions. UI uses these to hide/disable actions; firestore.rules enforces them server-side. */
enum class Permission {
    VIEW_DASHBOARD,
    VIEW_FINANCIAL_SUMMARY,   // profit, balances, receivables/payables
    MANAGE_OPENING_BALANCES,
    MANAGE_BUSINESS_SETTINGS,
    MANAGE_MEMBERS,
    VIEW_MEMBERS,
    MANAGE_INVENTORY,
    MANAGE_PURCHASES,
    MANAGE_SALES,
    MANAGE_EXPENSES,
    MANAGE_ACCOUNTING,
    VIEW_REPORTS,
    VIEW_AUDIT_LOG,
}

object RolePermissions {
    private val map: Map<Role, Set<Permission>> = mapOf(
        Role.OWNER to Permission.entries.toSet(),
        Role.MANAGER to Permission.entries.toSet() - Permission.MANAGE_BUSINESS_SETTINGS,
        Role.ACCOUNTANT to setOf(
            Permission.VIEW_DASHBOARD, Permission.VIEW_FINANCIAL_SUMMARY, Permission.MANAGE_OPENING_BALANCES,
            Permission.MANAGE_PURCHASES, Permission.MANAGE_EXPENSES, Permission.MANAGE_ACCOUNTING,
            Permission.VIEW_REPORTS, Permission.VIEW_MEMBERS, Permission.VIEW_AUDIT_LOG,
        ),
        Role.SALES_STAFF to setOf(Permission.VIEW_DASHBOARD, Permission.MANAGE_SALES),
        Role.INVENTORY_STAFF to setOf(Permission.VIEW_DASHBOARD, Permission.MANAGE_INVENTORY),
    )

    fun permissionsOf(role: Role): Set<Permission> = map.getValue(role)
    fun Role.can(permission: Permission): Boolean = permission in permissionsOf(this)
}
