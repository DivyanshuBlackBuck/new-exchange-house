package com.newexchangehouse.presentation.screens.opening

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.newexchangehouse.R
import com.newexchangehouse.core.utils.MoneyFormatter
import com.newexchangehouse.domain.accounting.PaymentMethod
import com.newexchangehouse.presentation.components.ConfirmDialog
import com.newexchangehouse.presentation.components.ErrorBanner
import com.newexchangehouse.presentation.components.InfoCard
import com.newexchangehouse.presentation.components.MoneyField
import com.newexchangehouse.presentation.components.NehTextField
import com.newexchangehouse.presentation.components.PrimaryButton
import com.newexchangehouse.presentation.components.display
import com.newexchangehouse.presentation.components.messageRes
import com.newexchangehouse.presentation.theme.Spacing
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OpeningBalancesScreen(onDone: () -> Unit, viewModel: OpeningBalancesViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val exists by viewModel.alreadyRecorded.collectAsStateWithLifecycle()
    var pickDate by rememberSaveable { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.opening_title)) },
                navigationIcon = {
                    IconButton(onClick = onDone) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = stringResource(R.string.action_back))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 560.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(Spacing.lg),
                verticalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                when {
                    state.done -> InfoCard(
                        title = stringResource(R.string.opening_done),
                        body = MoneyFormatter.format(state.total),
                        icon = Icons.Outlined.CheckCircle,
                    ) { TextButton(onClick = onDone) { Text(stringResource(R.string.action_close)) } }

                    exists -> InfoCard(
                        title = stringResource(R.string.opening_title),
                        body = stringResource(R.string.opening_exists),
                        icon = Icons.Outlined.Info,
                    )

                    else -> {
                        Text(stringResource(R.string.opening_subtitle), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        ErrorBanner(state.error?.let { stringResource(it.messageRes()) })
                        Box {
                            NehTextField(
                                value = state.date.display(),
                                onValueChange = {},
                                label = stringResource(R.string.field_date),
                                leadingIcon = Icons.Outlined.CalendarMonth,
                                errorText = if (state.futureDate) stringResource(R.string.opening_future_date) else null,
                                enabled = false,
                            )
                            // Overlay to open the picker (disabled text fields don't receive clicks).
                            Box(Modifier.matchParentSize().clickable { pickDate = true })
                        }
                        val invalidText = stringResource(R.string.error_invalid_amount)
                        MoneyField(state.cash, viewModel::onCash, stringResource(R.string.field_cash),
                            errorText = invalidText.takeIf { PaymentMethod.CASH in state.invalidFields })
                        MoneyField(state.bank, viewModel::onBank, stringResource(R.string.field_bank),
                            errorText = invalidText.takeIf { PaymentMethod.BANK in state.invalidFields })
                        MoneyField(state.upi, viewModel::onUpi, stringResource(R.string.field_upi),
                            errorText = invalidText.takeIf { PaymentMethod.UPI in state.invalidFields },
                            imeAction = ImeAction.Done, onImeAction = viewModel::requestConfirm)
                        Text(
                            stringResource(R.string.opening_total, MoneyFormatter.format(state.total)),
                            style = MaterialTheme.typography.titleMedium,
                            modifier = Modifier.background(MaterialTheme.colorScheme.secondaryContainer, MaterialTheme.shapes.small).padding(Spacing.md).fillMaxWidth(),
                        )
                        if (state.needOne) {
                            Text(stringResource(R.string.opening_need_one), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        }
                        PrimaryButton(stringResource(R.string.action_save), onClick = viewModel::requestConfirm, loading = state.saving)
                    }
                }
            }
        }
    }

    if (state.confirming) {
        ConfirmDialog(
            title = stringResource(R.string.opening_confirm_title),
            body = stringResource(
                R.string.opening_confirm_body,
                MoneyFormatter.format(state.parsed(PaymentMethod.CASH) ?: com.newexchangehouse.core.utils.Money.ZERO),
                MoneyFormatter.format(state.parsed(PaymentMethod.BANK) ?: com.newexchangehouse.core.utils.Money.ZERO),
                MoneyFormatter.format(state.parsed(PaymentMethod.UPI) ?: com.newexchangehouse.core.utils.Money.ZERO),
                state.date.display(),
            ),
            onConfirm = viewModel::save,
            onDismiss = viewModel::dismissConfirm,
        )
    }

    if (pickDate) {
        val todayMillis = remember { LocalDate.now().atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli() }
        val pickerState = rememberDatePickerState(
            initialSelectedDateMillis = state.date.atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis <= todayMillis
            },
        )
        DatePickerDialog(
            onDismissRequest = { pickDate = false },
            confirmButton = {
                TextButton(onClick = {
                    pickerState.selectedDateMillis?.let {
                        viewModel.onDate(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate())
                    }
                    pickDate = false
                }) { Text(stringResource(R.string.action_confirm)) }
            },
            dismissButton = { TextButton(onClick = { pickDate = false }) { Text(stringResource(R.string.action_cancel)) } },
        ) { DatePicker(state = pickerState) }
    }
}
