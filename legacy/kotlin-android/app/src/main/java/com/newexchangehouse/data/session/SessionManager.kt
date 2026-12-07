package com.newexchangehouse.data.session

import com.newexchangehouse.core.common.ApplicationScope
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.domain.repository.AuthRepository
import com.newexchangehouse.domain.repository.BusinessRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject
import javax.inject.Singleton

sealed interface SessionState {
    data object Loading : SessionState
    data object SignedOut : SessionState
    data class Active(val session: Session) : SessionState
}

/**
 * Single shared view of "who is signed in, which business, which role". ViewModels read the
 * current session from here instead of each opening their own Firestore listeners (saves reads).
 */
@OptIn(ExperimentalCoroutinesApi::class)
@Singleton
class SessionManager @Inject constructor(
    auth: AuthRepository,
    business: BusinessRepository,
    @ApplicationScope scope: CoroutineScope,
) {
    val state: StateFlow<SessionState> = auth.authState
        .flatMapLatest { user ->
            if (user == null) flowOf(SessionState.SignedOut)
            else business.observeSession(user).map { SessionState.Active(it) }
        }
        .stateIn(scope, SharingStarted.Eagerly, SessionState.Loading)

    val current: Session? get() = (state.value as? SessionState.Active)?.session
}
