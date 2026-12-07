package com.newexchangehouse.presentation.screens.opening

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.core.utils.IdGenerator
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.data.session.SessionManager
import com.newexchangehouse.domain.accounting.EntryType
import com.newexchangehouse.domain.accounting.PaymentMethod
import com.newexchangehouse.domain.repository.LedgerRepository
import com.newexchangehouse.domain.usecase.PostOpeningBalancesUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

data class OpeningUiState(
    val date: LocalDate,
    val cash: String = "",
    val bank: String = "",
    val upi: String = "",
    val invalidFields: Set<PaymentMethod> = emptySet(),
    val needOne: Boolean = false,
    val futureDate: Boolean = false,
    val confirming: Boolean = false,
    val saving: Boolean = false,
    val done: Boolean = false,
    val error: AppError? = null,
) {
    fun parsed(method: PaymentMethod): Money? {
        val raw = when (method) {
            PaymentMethod.CASH -> cash
            PaymentMethod.BANK -> bank
            PaymentMethod.UPI -> upi
        }
        return if (raw.isBlank()) Money.ZERO else Money.parse(raw)
    }

    val total: Money
        get() = PaymentMethod.entries.mapNotNull { parsed(it) }.fold(Money.ZERO) { a, m -> a + m }
}

@HiltViewModel
class OpeningBalancesViewModel @Inject constructor(
    private val savedState: SavedStateHandle,
    private val sessionManager: SessionManager,
    private val postOpening: PostOpeningBalancesUseCase,
    ledger: LedgerRepository,
    private val time: TimeProvider,
) : ViewModel() {

    /**
     * Created once per form and kept across process death. Every submit of this form uses the same
     * id, so double taps, retries or a crash mid-save can never create two opening entries.
     */
    private val operationId: String = savedState.get<String>(KEY_OP) ?: IdGenerator.newId().also { savedState[KEY_OP] = it }

    private val _state = MutableStateFlow(OpeningUiState(date = time.today()))
    val state: StateFlow<OpeningUiState> = _state.asStateFlow()

    val alreadyRecorded: StateFlow<Boolean> = (sessionManager.current?.businessId?.let {
        ledger.observeHasEntryOfType(it, EntryType.OPENING_BALANCE)
    } ?: flowOf(false)).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), false)

    fun onCash(v: String) = _state.update { it.copy(cash = v, invalidFields = it.invalidFields - PaymentMethod.CASH, needOne = false) }
    fun onBank(v: String) = _state.update { it.copy(bank = v, invalidFields = it.invalidFields - PaymentMethod.BANK, needOne = false) }
    fun onUpi(v: String) = _state.update { it.copy(upi = v, invalidFields = it.invalidFields - PaymentMethod.UPI, needOne = false) }
    fun onDate(d: LocalDate) = _state.update { it.copy(date = d, futureDate = false) }

    fun requestConfirm() {
        val s = _state.value
        val invalid = PaymentMethod.entries.filter { s.parsed(it) == null }.toSet()
        val future = s.date.isAfter(time.today())
        val needOne = invalid.isEmpty() && !s.total.isPositive
        _state.update { it.copy(invalidFields = invalid, futureDate = future, needOne = needOne, error = null) }
        if (invalid.isEmpty() && !future && !needOne) _state.update { it.copy(confirming = true) }
    }

    fun dismissConfirm() = _state.update { it.copy(confirming = false) }

    fun save() {
        val s = _state.value
        if (s.saving) return
        val session = sessionManager.current ?: return
        _state.update { it.copy(saving = true, confirming = false) }
        viewModelScope.launch {
            val balances = PaymentMethod.entries.associateWith { s.parsed(it) ?: Money.ZERO }
            when (val r = postOpening(session, operationId, s.date, balances)) {
                is AppResult.Success -> _state.update { it.copy(saving = false, done = true) }
                is AppResult.Failure -> _state.update { it.copy(saving = false, error = r.error) }
            }
        }
    }

    private companion object {
        const val KEY_OP = "opening_operation_id"
    }
}
