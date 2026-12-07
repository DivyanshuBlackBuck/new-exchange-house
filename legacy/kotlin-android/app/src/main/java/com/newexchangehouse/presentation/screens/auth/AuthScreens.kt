package com.newexchangehouse.presentation.screens.auth

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.newexchangehouse.R
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.ValidationReason
import com.newexchangehouse.presentation.components.ErrorBanner
import com.newexchangehouse.presentation.components.InfoCard
import com.newexchangehouse.presentation.components.NehTextField
import com.newexchangehouse.presentation.components.PasswordField
import com.newexchangehouse.presentation.components.PrimaryButton
import com.newexchangehouse.presentation.components.messageRes
import com.newexchangehouse.presentation.screens.common.BrandedFormScaffold

/** Field-level validation error for [field], or null. */
private fun AppError?.fieldError(field: String): ValidationReason? =
    (this as? AppError.Validation)?.takeIf { it.field == field }?.reason

/** Non-field error message resource (network, credentials…), or null. */
private fun AppError?.bannerRes(): Int? = this?.takeIf { it !is AppError.Validation }?.messageRes()

@Composable
fun LoginScreen(
    onRegister: () -> Unit,
    onForgotPassword: () -> Unit,
    viewModel: LoginViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val focus = LocalFocusManager.current
    BrandedFormScaffold(stringResource(R.string.login_title), stringResource(R.string.login_subtitle)) {
        ErrorBanner(state.error.bannerRes()?.let { stringResource(it) })
        NehTextField(
            value = state.email, onValueChange = viewModel::onEmail,
            label = stringResource(R.string.field_email),
            error = state.error.fieldError("email"),
            keyboardType = KeyboardType.Email, leadingIcon = Icons.Outlined.Email,
        )
        PasswordField(
            value = state.password, onValueChange = viewModel::onPassword,
            label = stringResource(R.string.field_password),
            error = state.error.fieldError("password"),
            onImeAction = { focus.clearFocus(); viewModel.submit() },
        )
        TextButton(onClick = onForgotPassword, modifier = Modifier.align(Alignment.End)) {
            Text(stringResource(R.string.action_forgot_password))
        }
        PrimaryButton(stringResource(R.string.action_sign_in), onClick = { focus.clearFocus(); viewModel.submit() }, loading = state.loading)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.no_account_prompt), style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = onRegister) { Text(stringResource(R.string.action_create_account)) }
        }
    }
}

@Composable
fun RegisterScreen(onBack: () -> Unit, viewModel: RegisterViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val focus = LocalFocusManager.current
    BrandedFormScaffold(stringResource(R.string.register_title), stringResource(R.string.register_subtitle)) {
        ErrorBanner(state.error.bannerRes()?.let { stringResource(it) })
        NehTextField(
            value = state.name, onValueChange = viewModel::onName,
            label = stringResource(R.string.field_full_name),
            error = state.error.fieldError("name"), leadingIcon = Icons.Outlined.Person,
        )
        NehTextField(
            value = state.email, onValueChange = viewModel::onEmail,
            label = stringResource(R.string.field_email),
            error = state.error.fieldError("email"),
            keyboardType = KeyboardType.Email, leadingIcon = Icons.Outlined.Email,
        )
        PasswordField(
            value = state.password, onValueChange = viewModel::onPassword,
            label = stringResource(R.string.field_password),
            errorText = state.error.fieldError("password")?.let { stringResource(R.string.error_password_rule) },
            imeAction = ImeAction.Next,
        )
        PasswordField(
            value = state.confirm, onValueChange = viewModel::onConfirm,
            label = stringResource(R.string.field_confirm_password),
            error = state.error.fieldError("confirm"),
            onImeAction = { focus.clearFocus(); viewModel.submit() },
        )
        PrimaryButton(stringResource(R.string.action_create_account), onClick = { focus.clearFocus(); viewModel.submit() }, loading = state.loading)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.have_account_prompt), style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = onBack) { Text(stringResource(R.string.action_sign_in)) }
        }
    }
}

@Composable
fun ForgotPasswordScreen(onBack: () -> Unit, viewModel: ForgotPasswordViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BrandedFormScaffold(stringResource(R.string.forgot_title), stringResource(R.string.forgot_subtitle)) {
        if (state.sent) {
            InfoCard(
                title = stringResource(R.string.forgot_title),
                body = stringResource(R.string.forgot_sent),
                icon = Icons.Outlined.MarkEmailRead,
            )
        } else {
            ErrorBanner(state.error.bannerRes()?.let { stringResource(it) })
            NehTextField(
                value = state.email, onValueChange = viewModel::onEmail,
                label = stringResource(R.string.field_email),
                error = state.error.fieldError("email"),
                keyboardType = KeyboardType.Email, imeAction = ImeAction.Done,
                onImeAction = viewModel::submit, leadingIcon = Icons.Outlined.Email,
            )
            PrimaryButton(stringResource(R.string.action_send_reset_link), onClick = viewModel::submit, loading = state.loading)
        }
        TextButton(onClick = onBack, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.action_back)) }
    }
}
