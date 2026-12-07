package com.newexchangehouse.presentation.screens.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.domain.usecase.RegisterUseCase
import com.newexchangehouse.domain.usecase.ResetPasswordUseCase
import com.newexchangehouse.domain.usecase.SignInUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class LoginUiState(
    val email: String = "",
    val password: String = "",
    val loading: Boolean = false,
    val error: AppError? = null,
)

@HiltViewModel
class LoginViewModel @Inject constructor(private val signIn: SignInUseCase) : ViewModel() {
    private val _state = MutableStateFlow(LoginUiState())
    val state: StateFlow<LoginUiState> = _state.asStateFlow()

    fun onEmail(v: String) = _state.update { it.copy(email = v, error = null) }
    fun onPassword(v: String) = _state.update { it.copy(password = v, error = null) }

    fun submit() {
        val s = _state.value
        if (s.loading) return
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            // On success the session flow switches the whole UI; nothing else to do here.
            val result = signIn(s.email, s.password)
            _state.update { it.copy(loading = false, error = (result as? AppResult.Failure)?.error) }
        }
    }
}

data class RegisterUiState(
    val name: String = "",
    val email: String = "",
    val password: String = "",
    val confirm: String = "",
    val loading: Boolean = false,
    val error: AppError? = null,
)

@HiltViewModel
class RegisterViewModel @Inject constructor(private val register: RegisterUseCase) : ViewModel() {
    private val _state = MutableStateFlow(RegisterUiState())
    val state: StateFlow<RegisterUiState> = _state.asStateFlow()

    fun onName(v: String) = _state.update { it.copy(name = v, error = null) }
    fun onEmail(v: String) = _state.update { it.copy(email = v, error = null) }
    fun onPassword(v: String) = _state.update { it.copy(password = v, error = null) }
    fun onConfirm(v: String) = _state.update { it.copy(confirm = v, error = null) }

    fun submit() {
        val s = _state.value
        if (s.loading) return
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            val result = register(s.name, s.email, s.password, s.confirm)
            _state.update { it.copy(loading = false, error = (result as? AppResult.Failure)?.error) }
        }
    }
}

data class ForgotUiState(
    val email: String = "",
    val loading: Boolean = false,
    val sent: Boolean = false,
    val error: AppError? = null,
)

@HiltViewModel
class ForgotPasswordViewModel @Inject constructor(private val reset: ResetPasswordUseCase) : ViewModel() {
    private val _state = MutableStateFlow(ForgotUiState())
    val state: StateFlow<ForgotUiState> = _state.asStateFlow()

    fun onEmail(v: String) = _state.update { it.copy(email = v, error = null) }

    fun submit() {
        if (_state.value.loading) return
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            when (val r = reset(_state.value.email)) {
                is AppResult.Success -> _state.update { it.copy(loading = false, sent = true) }
                is AppResult.Failure -> _state.update { it.copy(loading = false, error = r.error) }
            }
        }
    }
}
