package com.newexchangehouse.presentation.screens.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.common.ValidationReason
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.core.validation.Validators
import com.newexchangehouse.data.session.SessionManager
import com.newexchangehouse.data.session.SessionState
import com.newexchangehouse.domain.model.AppLanguage
import com.newexchangehouse.domain.model.Business
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.domain.model.SyncStatus
import com.newexchangehouse.domain.model.ThemeMode
import com.newexchangehouse.domain.model.UserPreferences
import com.newexchangehouse.domain.repository.AuthRepository
import com.newexchangehouse.domain.repository.BusinessRepository
import com.newexchangehouse.domain.repository.PreferencesRepository
import com.newexchangehouse.domain.repository.SyncRepository
import com.newexchangehouse.domain.usecase.SignOutUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class SettingsMessage { PROFILE_SAVED, BUSINESS_SAVED, SYNC_STARTED }

data class SettingsUiState(
    val displayName: String = "",
    val businessForm: Business? = null,
    val businessErrors: Map<String, ValidationReason> = emptyMap(),
    val nameError: ValidationReason? = null,
    val saving: Boolean = false,
    val error: AppError? = null,
    val message: SettingsMessage? = null,
    /** Non-null while the sign-out confirmation is shown: number of unsynced changes. */
    val signOutPending: Int? = null,
)

@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val sessionManager: SessionManager,
    private val prefsRepo: PreferencesRepository,
    private val auth: AuthRepository,
    private val businessRepo: BusinessRepository,
    private val sync: SyncRepository,
    private val signOutUseCase: SignOutUseCase,
) : ViewModel() {

    val session: StateFlow<Session?> = sessionManager.state.filterIsInstance<SessionState.Active>()
        .map { it.session }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), sessionManager.current)

    private val uid = sessionManager.current?.user?.uid

    val preferences: StateFlow<UserPreferences> = (uid?.let { prefsRepo.observe(it) } ?: flowOf(UserPreferences()))
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), UserPreferences())

    val syncStatus: StateFlow<SyncStatus?> = sync.observeStatus()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    private val _state = MutableStateFlow(
        SettingsUiState(
            displayName = sessionManager.current?.profile?.displayName ?: sessionManager.current?.user?.displayName.orEmpty(),
            businessForm = sessionManager.current?.business,
        )
    )
    val state: StateFlow<SettingsUiState> = _state.asStateFlow()

    val isOwner: Boolean get() = sessionManager.current?.role == Role.OWNER

    fun setTheme(t: ThemeMode) { uid?.let { viewModelScope.launch { prefsRepo.setTheme(it, t) } } }
    fun setLanguage(l: AppLanguage) { uid?.let { viewModelScope.launch { prefsRepo.setLanguage(it, l) } } }

    fun onDisplayName(v: String) = _state.update { it.copy(displayName = v, nameError = null, message = null) }

    fun saveProfile() {
        val name = _state.value.displayName
        Validators.requiredText(name, 80)?.let { r -> _state.update { it.copy(nameError = r) }; return }
        launchSaving(SettingsMessage.PROFILE_SAVED) { auth.updateDisplayName(name.trim()) }
    }

    fun onBusiness(transform: (Business) -> Business) =
        _state.update { s -> s.copy(businessForm = s.businessForm?.let(transform), businessErrors = emptyMap(), message = null) }

    fun saveBusiness() {
        val b = _state.value.businessForm ?: return
        val errors = buildMap {
            Validators.requiredText(b.name, 80)?.let { put("name", it) }
            Validators.phone(b.phone)?.let { put("phone", it) }
            if (b.email.isNotBlank()) Validators.email(b.email)?.let { put("email", it) }
            Validators.gstin(b.gstin)?.let { put("gstin", it) }
            Validators.requiredText(b.invoicePrefix, 8)?.let { put("prefix", it) }
            if (b.lowStockThreshold !in 0..9999) put("lowStock", ValidationReason.INVALID_FORMAT)
        }
        if (errors.isNotEmpty()) { _state.update { it.copy(businessErrors = errors) }; return }
        launchSaving(SettingsMessage.BUSINESS_SAVED) {
            businessRepo.updateBusinessProfile(
                b.copy(name = b.name.trim(), phone = b.phone.trim(), email = b.email.trim(), gstin = b.gstin.trim().uppercase(),
                    invoicePrefix = b.invoicePrefix.trim().uppercase(), address = b.address.trim())
            )
        }
    }

    fun syncNow() {
        val bid = sessionManager.current?.businessId ?: return
        viewModelScope.launch {
            sync.retryFailedAndSync(bid)
            _state.update { it.copy(message = SettingsMessage.SYNC_STARTED) }
        }
    }

    fun requestSignOut() {
        viewModelScope.launch { _state.update { it.copy(signOutPending = sync.pendingCount()) } }
    }

    fun dismissSignOut() = _state.update { it.copy(signOutPending = null) }

    fun signOut() {
        _state.update { it.copy(signOutPending = null) }
        viewModelScope.launch { signOutUseCase() }
    }

    fun consumeMessage() = _state.update { it.copy(message = null) }

    private fun launchSaving(success: SettingsMessage, block: suspend () -> AppResult<Unit>) {
        if (_state.value.saving) return
        _state.update { it.copy(saving = true, error = null, message = null) }
        viewModelScope.launch {
            when (val r = block()) {
                is AppResult.Success -> _state.update { it.copy(saving = false, message = success) }
                is AppResult.Failure -> _state.update { it.copy(saving = false, error = r.error) }
            }
        }
    }
}
