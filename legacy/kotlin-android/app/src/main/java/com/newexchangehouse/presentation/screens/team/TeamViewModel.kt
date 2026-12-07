package com.newexchangehouse.presentation.screens.team

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.security.Permission
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.core.security.RolePermissions.can
import com.newexchangehouse.data.session.SessionManager
import com.newexchangehouse.domain.model.Invite
import com.newexchangehouse.domain.model.Member
import com.newexchangehouse.domain.repository.BusinessRepository
import com.newexchangehouse.domain.usecase.CreateInviteUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class TeamUiState(
    val busy: Boolean = false,
    val error: AppError? = null,
    val createdInvite: Invite? = null,
)

@HiltViewModel
class TeamViewModel @Inject constructor(
    private val sessionManager: SessionManager,
    private val repo: BusinessRepository,
    private val createInvite: CreateInviteUseCase,
) : ViewModel() {

    private val session = sessionManager.current
    val myUid: String? = session?.user?.uid
    val myRole: Role? = session?.role
    val businessName: String = session?.business?.name.orEmpty()
    val canInvite: Boolean = myRole?.can(Permission.MANAGE_MEMBERS) == true
    /** Only the owner changes roles or deactivates members (also enforced in firestore.rules). */
    val canEditMembers: Boolean = myRole == Role.OWNER

    val members: StateFlow<List<Member>?> = (session?.businessId?.let { repo.observeMembers(it) } ?: flowOf(emptyList()))
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    val invites: StateFlow<List<Invite>> = (session?.businessId?.takeIf { canInvite }?.let { repo.observeInvites(it) } ?: flowOf(emptyList()))
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private val _state = MutableStateFlow(TeamUiState())
    val state: StateFlow<TeamUiState> = _state.asStateFlow()

    /** Roles this user may hand out. */
    val invitableRoles: List<Role> = when (myRole) {
        Role.OWNER -> Role.invitable
        Role.MANAGER -> Role.invitable - Role.MANAGER
        else -> emptyList()
    }

    fun invite(role: Role) = launchBusy {
        val s = sessionManager.current ?: return@launchBusy AppResult.Failure(AppError.NotSignedIn)
        when (val r = createInvite(s, role)) {
            is AppResult.Success -> { _state.update { it.copy(createdInvite = r.data) }; AppResult.Success(Unit) }
            is AppResult.Failure -> r
        }
    }

    fun dismissInvite() = _state.update { it.copy(createdInvite = null) }

    fun revoke(code: String) = launchBusy { repo.revokeInvite(code) }

    fun updateMember(member: Member, role: Role, active: Boolean) = launchBusy {
        if (member.role == Role.OWNER || member.uid == myUid) AppResult.Failure(AppError.PermissionDenied)
        else repo.updateMember(member.businessId, member.uid, role, active)
    }

    fun clearError() = _state.update { it.copy(error = null) }

    private fun launchBusy(block: suspend () -> AppResult<Unit>) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            val r = block()
            _state.update { it.copy(busy = false, error = (r as? AppResult.Failure)?.error) }
        }
    }
}
