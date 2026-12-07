package com.newexchangehouse.presentation.screens.dashboard

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.newexchangehouse.core.security.Permission
import com.newexchangehouse.core.security.RolePermissions.can
import com.newexchangehouse.data.session.SessionManager
import com.newexchangehouse.data.session.SessionState
import com.newexchangehouse.domain.model.DashboardData
import com.newexchangehouse.domain.model.DashboardPeriod
import com.newexchangehouse.domain.model.SyncStatus
import com.newexchangehouse.domain.repository.SyncRepository
import com.newexchangehouse.domain.usecase.ObserveDashboardUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

data class DashboardAccess(
    val businessId: String,
    val businessName: String,
    val userName: String,
    val uid: String,
    val canSeeFinancials: Boolean,
    val canManageOpening: Boolean,
    val canInvite: Boolean,
)

sealed interface DashboardUiState {
    data object Loading : DashboardUiState
    data class Content(val access: DashboardAccess, val data: DashboardData) : DashboardUiState
}

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class DashboardViewModel @Inject constructor(
    sessionManager: SessionManager,
    private val observeDashboard: ObserveDashboardUseCase,
    private val sync: SyncRepository,
) : ViewModel() {

    private val period = MutableStateFlow(DashboardPeriod.TODAY)
    val selectedPeriod: StateFlow<DashboardPeriod> = period

    private val access = sessionManager.state.filterIsInstance<SessionState.Active>().map { st ->
        val s = st.session
        val role = s.role
        val bid = s.businessId
        if (role == null || bid == null) null else DashboardAccess(
            businessId = bid,
            businessName = s.business?.name.orEmpty(),
            userName = s.profile?.displayName?.takeIf { it.isNotBlank() } ?: s.user.displayName ?: s.user.email,
            uid = s.user.uid,
            canSeeFinancials = role.can(Permission.VIEW_FINANCIAL_SUMMARY),
            canManageOpening = role.can(Permission.MANAGE_OPENING_BALANCES),
            canInvite = role.can(Permission.MANAGE_MEMBERS),
        )
    }.distinctUntilChanged()

    val state: StateFlow<DashboardUiState> = combine(access, period) { a, p -> a to p }
        .flatMapLatest { (a, p) ->
            if (a == null) kotlinx.coroutines.flow.flowOf(DashboardUiState.Loading)
            else observeDashboard(a.businessId, p, restrictToUser = if (a.canSeeFinancials) null else a.uid)
                .map { DashboardUiState.Content(a, it) }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), DashboardUiState.Loading)

    val syncStatus: StateFlow<SyncStatus?> = sync.observeStatus()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun selectPeriod(p: DashboardPeriod) {
        period.value = p
    }

    fun syncNow() {
        val bid = (state.value as? DashboardUiState.Content)?.access?.businessId ?: return
        viewModelScope.launch { sync.retryFailedAndSync(bid) }
    }
}
