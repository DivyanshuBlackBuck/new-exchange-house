package com.newexchangehouse.domain.repository

import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.core.utils.DateRange
import com.newexchangehouse.domain.accounting.AccountNet
import com.newexchangehouse.domain.accounting.EntryType
import com.newexchangehouse.domain.accounting.JournalEntry
import com.newexchangehouse.domain.model.AppLanguage
import com.newexchangehouse.domain.model.AuthUser
import com.newexchangehouse.domain.model.Business
import com.newexchangehouse.domain.model.Invite
import com.newexchangehouse.domain.model.Member
import com.newexchangehouse.domain.model.RecentEntry
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.domain.model.SyncStatus
import com.newexchangehouse.domain.model.ThemeMode
import com.newexchangehouse.domain.model.UserPreferences
import com.newexchangehouse.core.utils.Money
import kotlinx.coroutines.flow.Flow
import java.time.LocalDate

interface AuthRepository {
    val authState: Flow<AuthUser?>
    fun currentUser(): AuthUser?
    suspend fun signIn(email: String, password: String): AppResult<AuthUser>
    suspend fun register(name: String, email: String, password: String): AppResult<AuthUser>
    suspend fun sendPasswordReset(email: String): AppResult<Unit>
    suspend fun updateDisplayName(name: String): AppResult<Unit>
    suspend fun signOut()
}

/** Business membership & setup. Online-only operations (they create shared, access-controlling docs). */
interface BusinessRepository {
    /** Live session for [user]: profile → active business → own membership. */
    fun observeSession(user: AuthUser): Flow<Session>
    suspend fun createBusiness(user: AuthUser, business: Business): AppResult<String>
    suspend fun joinWithInvite(user: AuthUser, code: String): AppResult<String>
    suspend fun createInvite(businessId: String, businessName: String, role: Role, createdBy: String): AppResult<Invite>
    suspend fun revokeInvite(code: String): AppResult<Unit>
    fun observeMembers(businessId: String): Flow<List<Member>>
    fun observeInvites(businessId: String): Flow<List<Invite>>
    suspend fun updateMember(businessId: String, uid: String, role: Role, active: Boolean): AppResult<Unit>
    suspend fun updateBusinessProfile(business: Business): AppResult<Unit>
}

interface PreferencesRepository {
    fun observe(uid: String): Flow<UserPreferences>
    suspend fun setTheme(uid: String, theme: ThemeMode)
    suspend fun setLanguage(uid: String, language: AppLanguage)
    /** Pulls the user's preferences saved in the cloud (so they follow the user to new devices). */
    suspend fun restoreFromCloud(uid: String)
}

/** Ledger is local-first: writes land in Room immediately and sync in the background. */
interface LedgerRepository {
    /** Atomically stores the entry, its audit record and its sync operation. Idempotent by entry id. */
    suspend fun post(entry: JournalEntry, auditAction: String): AppResult<Unit>
    fun observeNets(businessId: String, range: DateRange?, upTo: LocalDate?, createdBy: String?): Flow<List<AccountNet>>
    fun observeAmountByType(businessId: String, range: DateRange, createdBy: String?): Flow<Map<EntryType, Money>>
    fun observeMoneyReceived(businessId: String, range: DateRange, createdBy: String?): Flow<Money>
    fun observeDailyNets(businessId: String, range: DateRange, createdBy: String?): Flow<Map<LocalDate, List<AccountNet>>>
    fun observeRecent(businessId: String, limit: Int, createdBy: String?): Flow<List<RecentEntry>>
    fun observeEntryCount(businessId: String, range: DateRange, createdBy: String?): Flow<Int>
    fun observeHasEntryOfType(businessId: String, type: EntryType): Flow<Boolean>
}

interface SyncRepository {
    fun observeStatus(): Flow<SyncStatus>
    fun requestSync(businessId: String)
    /** Manual retry: re-queues operations that failed permanently, then syncs now. */
    suspend fun retryFailedAndSync(businessId: String)
    fun schedulePeriodic(businessId: String)
    fun cancelAll()
    suspend fun pendingCount(): Int
    /** Removes all locally cached business data (used on sign-out). */
    suspend fun clearLocalData()
}
