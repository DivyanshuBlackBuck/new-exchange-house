package com.newexchangehouse.presentation.screens.business

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.Receipt
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.newexchangehouse.R
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.presentation.components.ErrorBanner
import com.newexchangehouse.presentation.components.InfoCard
import com.newexchangehouse.presentation.components.NehTextField
import com.newexchangehouse.presentation.components.PrimaryButton
import com.newexchangehouse.presentation.components.messageRes
import com.newexchangehouse.presentation.screens.common.BrandedFormScaffold

private fun AppError?.field(name: String) = (this as? AppError.Validation)?.takeIf { it.field == name }?.reason

@Composable
fun BusinessSetupScreen(viewModel: BusinessSetupViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BrandedFormScaffold(stringResource(R.string.setup_title), stringResource(R.string.setup_subtitle)) {
        PrimaryTabRow(selectedTabIndex = state.tab, containerColor = MaterialTheme.colorScheme.surface) {
            Tab(selected = state.tab == 0, onClick = { viewModel.onTab(0) }, text = { Text(stringResource(R.string.setup_tab_create)) })
            Tab(selected = state.tab == 1, onClick = { viewModel.onTab(1) }, text = { Text(stringResource(R.string.setup_tab_join)) })
        }
        ErrorBanner(state.error?.takeIf { it !is AppError.Validation }?.let { stringResource(it.messageRes()) })
        if (state.tab == 0) {
            NehTextField(state.name, viewModel::onName, stringResource(R.string.field_business_name), error = state.error.field("name"), leadingIcon = Icons.Outlined.Business)
            NehTextField(state.phone, viewModel::onPhone, stringResource(R.string.field_phone), error = state.error.field("phone"), keyboardType = KeyboardType.Phone, leadingIcon = Icons.Outlined.Phone, supportingText = stringResource(R.string.optional))
            NehTextField(state.email, viewModel::onEmail, stringResource(R.string.field_email), error = state.error.field("email"), keyboardType = KeyboardType.Email, leadingIcon = Icons.Outlined.Email, supportingText = stringResource(R.string.optional))
            NehTextField(state.address, viewModel::onAddress, stringResource(R.string.field_address), error = state.error.field("address"), singleLine = false, minLines = 2, leadingIcon = Icons.Outlined.LocationOn, supportingText = stringResource(R.string.optional))
            NehTextField(state.gstin, viewModel::onGstin, stringResource(R.string.field_gstin), error = state.error.field("gstin"), imeAction = ImeAction.Done, onImeAction = viewModel::create, leadingIcon = Icons.Outlined.Receipt, supportingText = stringResource(R.string.optional))
            PrimaryButton(stringResource(R.string.action_create_business), onClick = viewModel::create, loading = state.loading)
        } else {
            InfoCard(title = stringResource(R.string.setup_tab_join), body = stringResource(R.string.join_help), icon = Icons.Outlined.Key)
            NehTextField(state.code, viewModel::onCode, stringResource(R.string.field_invite_code), error = state.error.field("code"), imeAction = ImeAction.Done, onImeAction = viewModel::join, leadingIcon = Icons.Outlined.Key)
            PrimaryButton(stringResource(R.string.action_join_business), onClick = viewModel::join, loading = state.loading)
        }
        Text(stringResource(R.string.setup_online_note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        TextButton(onClick = viewModel::logout, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.action_sign_out))
        }
    }
}

@Composable
fun InactiveMemberScreen(viewModel: BusinessSetupViewModel = hiltViewModel()) {
    BrandedFormScaffold(stringResource(R.string.membership_inactive_title), stringResource(R.string.membership_inactive_body)) {
        PrimaryButton(stringResource(R.string.action_sign_out), onClick = viewModel::logout, icon = Icons.AutoMirrored.Outlined.Logout)
    }
}
