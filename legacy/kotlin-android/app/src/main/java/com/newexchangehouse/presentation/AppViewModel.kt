package com.newexchangehouse.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.newexchangehouse.data.session.SessionManager
import com.newexchangehouse.data.session.SessionState
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.domain.model.UserPreferences
import com.newexchangehouse.domain.repository.PreferencesRepository
import com.newexchangehouse.domain.repository.SyncRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

sealed interface AppUiState {
    data object Loading : AppUiState
    data object SignedOut : AppUiState
    data class NeedsBusiness(val session: Session) : AppUiState
    data class Inactive(val session: Session) : AppUiState
    data class Ready(val session: Session) : AppUiState
}

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class AppViewModel @Inject constructor(
    sessionManager: SessionManager,
    preferences: PreferencesRepository,
    sync: SyncRepository,
) : ViewModel() {

    val uiState: StateFlow<AppUiState> = sessionManager.state.map { state ->
        when (state) {
            SessionState.Loading -> AppUiState.Loading
            SessionState.SignedOut -> AppUiState.SignedOut
            is SessionState.Active -> {
                val s = state.session
                when {
                    s.business == null -> AppUiState.NeedsBusiness(s)
                    s.member == null -> AppUiState.Loading // membership doc still loading
                    !s.member.active -> AppUiState.Inactive(s)
                    else -> AppUiState.Ready(s)
                }
            }
        }
    }.stateIn(viewModelScope, SharingStarted.Eagerly, AppUiState.Loading)

    /** Preferences of the CURRENT user only. Null while signed out (keeps the last applied look). */
    val preferences: StateFlow<UserPreferences?> = sessionManager.state
        .map { (it as? SessionState.Active)?.session?.user?.uid }
        .distinctUntilChanged()
        .flatMapLatest { uid -> if (uid == null) flowOf(null) else preferences.observe(uid) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    init {
        // Start background sync once per business the user is working in.
        uiState.filterIsInstance<AppUiState.Ready>()
            .mapNotNull { it.session.businessId }
            .distinctUntilChanged()
            .onEach { bid ->
                sync.schedulePeriodic(bid)
                sync.requestSync(bid)
            }
            .launchIn(viewModelScope)
    }
}
