package com.newexchangehouse.presentation.screens.business

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.data.session.SessionManager
import com.newexchangehouse.domain.model.Business
import com.newexchangehouse.domain.usecase.CreateBusinessUseCase
import com.newexchangehouse.domain.usecase.JoinBusinessUseCase
import com.newexchangehouse.domain.usecase.SignOutUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class BusinessSetupUiState(
    val tab: Int = 0,
    val name: String = "",
    val phone: String = "",
    val email: String = "",
    val address: String = "",
    val gstin: String = "",
    val code: String = "",
    val loading: Boolean = false,
    val error: AppError? = null,
)

@HiltViewModel
class BusinessSetupViewModel @Inject constructor(
    private val sessionManager: SessionManager,
    private val createBusiness: CreateBusinessUseCase,
    private val joinBusiness: JoinBusinessUseCase,
    private val signOut: SignOutUseCase,
) : ViewModel() {
    private val _state = MutableStateFlow(BusinessSetupUiState())
    val state: StateFlow<BusinessSetupUiState> = _state.asStateFlow()

    fun onTab(i: Int) = _state.update { it.copy(tab = i, error = null) }
    fun onName(v: String) = _state.update { it.copy(name = v, error = null) }
    fun onPhone(v: String) = _state.update { it.copy(phone = v, error = null) }
    fun onEmail(v: String) = _state.update { it.copy(email = v, error = null) }
    fun onAddress(v: String) = _state.update { it.copy(address = v, error = null) }
    fun onGstin(v: String) = _state.update { it.copy(gstin = v.uppercase(), error = null) }
    fun onCode(v: String) = _state.update { it.copy(code = v.uppercase().filter { c -> c.isLetterOrDigit() }.take(10), error = null) }

    fun create() = submit { user ->
        val s = _state.value
        createBusiness(
            user,
            Business(id = "", name = s.name, ownerUid = user.uid, address = s.address, phone = s.phone, email = s.email, gstin = s.gstin),
        )
    }

    fun join() = submit { user -> joinBusiness(user, _state.value.code) }

    fun logout() {
        viewModelScope.launch { signOut() }
    }

    private fun submit(block: suspend (com.newexchangehouse.domain.model.AuthUser) -> AppResult<String>) {
        if (_state.value.loading) return
        val user = sessionManager.current?.user
        if (user == null) {
            _state.update { it.copy(error = AppError.NotSignedIn) }
            return
        }
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            // On success the session listener moves the app to the dashboard automatically.
            val result = block(user)
            _state.update { it.copy(loading = false, error = (result as? AppResult.Failure)?.error) }
        }
    }
}
