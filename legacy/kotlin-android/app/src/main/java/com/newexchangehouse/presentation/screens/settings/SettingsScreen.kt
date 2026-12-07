package com.newexchangehouse.presentation.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.newexchangehouse.BuildConfig
import com.newexchangehouse.R
import com.newexchangehouse.domain.model.AppLanguage
import com.newexchangehouse.domain.model.ThemeMode
import com.newexchangehouse.presentation.components.ErrorBanner
import com.newexchangehouse.presentation.components.NehTextField
import com.newexchangehouse.presentation.components.PrimaryButton
import com.newexchangehouse.presentation.components.SecondaryButton
import com.newexchangehouse.presentation.components.SectionHeader
import com.newexchangehouse.presentation.components.labelRes
import com.newexchangehouse.presentation.components.messageRes
import com.newexchangehouse.presentation.theme.Spacing
import java.text.DateFormat
import java.util.Date

@Composable
fun SettingsScreen(viewModel: SettingsViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val prefs by viewModel.preferences.collectAsStateWithLifecycle()
    val session by viewModel.session.collectAsStateWithLifecycle()
    val sync by viewModel.syncStatus.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }

    val messageText = state.message?.let {
        stringResource(
            when (it) {
                SettingsMessage.PROFILE_SAVED -> R.string.profile_saved
                SettingsMessage.BUSINESS_SAVED -> R.string.business_saved
                SettingsMessage.SYNC_STARTED -> R.string.sync_requested
            }
        )
    }
    LaunchedEffect(messageText) {
        if (messageText != null) {
            snackbar.showSnackbar(messageText)
            viewModel.consumeMessage()
        }
    }

    Scaffold(snackbarHost = { SnackbarHost(snackbar) }, containerColor = MaterialTheme.colorScheme.background) { padding ->
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 720.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(Spacing.lg),
                verticalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                Text(stringResource(R.string.settings_title), style = MaterialTheme.typography.headlineMedium)
                ErrorBanner(state.error?.let { stringResource(it.messageRes()) })

                // Profile
                SectionHeader(stringResource(R.string.settings_profile))
                SettingsCard {
                    Text(session?.user?.email.orEmpty(), style = MaterialTheme.typography.bodyMedium)
                    session?.role?.let {
                        Text(stringResource(R.string.field_role) + ": " + stringResource(it.labelRes()), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (session?.user?.emailVerified == false) {
                        Text(stringResource(R.string.email_not_verified), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    }
                    NehTextField(state.displayName, viewModel::onDisplayName, stringResource(R.string.field_display_name), error = state.nameError)
                    SecondaryButton(stringResource(R.string.action_save), onClick = viewModel::saveProfile, enabled = !state.saving)
                }

                // Appearance & language (per user)
                SectionHeader(stringResource(R.string.settings_appearance))
                SettingsCard {
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                        val options = listOf(ThemeMode.SYSTEM to R.string.theme_system, ThemeMode.LIGHT to R.string.theme_light, ThemeMode.DARK to R.string.theme_dark)
                        options.forEachIndexed { i, (mode, label) ->
                            SegmentedButton(
                                selected = prefs.theme == mode,
                                onClick = { viewModel.setTheme(mode) },
                                shape = SegmentedButtonDefaults.itemShape(i, options.size),
                            ) { Text(stringResource(label), maxLines = 1) }
                        }
                    }
                    Text(stringResource(R.string.preference_personal_note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                SectionHeader(stringResource(R.string.settings_language))
                SettingsCard {
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                        val options = listOf(AppLanguage.ENGLISH to R.string.language_english, AppLanguage.HINDI to R.string.language_hindi)
                        options.forEachIndexed { i, (lang, label) ->
                            SegmentedButton(
                                selected = prefs.language == lang,
                                onClick = { viewModel.setLanguage(lang) },
                                shape = SegmentedButtonDefaults.itemShape(i, options.size),
                            ) { Text(stringResource(label)) }
                        }
                    }
                    Text(stringResource(R.string.settings_language_note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                // Business profile (shared, owner-editable)
                state.businessForm?.let { b ->
                    SectionHeader(stringResource(R.string.settings_business))
                    SettingsCard {
                        val editable = viewModel.isOwner
                        if (!editable) Text(stringResource(R.string.business_owner_only), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        val e = state.businessErrors
                        NehTextField(b.name, { v -> viewModel.onBusiness { it.copy(name = v) } }, stringResource(R.string.field_business_name), error = e["name"], enabled = editable)
                        NehTextField(b.phone, { v -> viewModel.onBusiness { it.copy(phone = v) } }, stringResource(R.string.field_phone), error = e["phone"], keyboardType = KeyboardType.Phone, enabled = editable)
                        NehTextField(b.email, { v -> viewModel.onBusiness { it.copy(email = v) } }, stringResource(R.string.field_email), error = e["email"], keyboardType = KeyboardType.Email, enabled = editable)
                        NehTextField(b.address, { v -> viewModel.onBusiness { it.copy(address = v) } }, stringResource(R.string.field_address), singleLine = false, minLines = 2, enabled = editable)
                        NehTextField(b.gstin, { v -> viewModel.onBusiness { it.copy(gstin = v.uppercase()) } }, stringResource(R.string.field_gstin), error = e["gstin"], enabled = editable)
                        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                            NehTextField(b.invoicePrefix, { v -> viewModel.onBusiness { it.copy(invoicePrefix = v.uppercase().take(8)) } }, stringResource(R.string.field_invoice_prefix), error = e["prefix"], enabled = editable, modifier = Modifier.weight(1f))
                            NehTextField(
                                b.lowStockThreshold.toString(),
                                { v -> viewModel.onBusiness { it.copy(lowStockThreshold = v.filter(Char::isDigit).take(4).toIntOrNull() ?: 0) } },
                                stringResource(R.string.field_low_stock), error = e["lowStock"], keyboardType = KeyboardType.Number, enabled = editable,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        if (editable) PrimaryButton(stringResource(R.string.action_save), onClick = viewModel::saveBusiness, loading = state.saving)
                    }
                }

                // Sync
                SectionHeader(stringResource(R.string.settings_sync))
                SettingsCard {
                    sync?.let { s ->
                        Text(
                            when {
                                s.isRunning -> stringResource(R.string.sync_running)
                                s.pendingCount > 0 -> stringResource(R.string.sync_pending, s.pendingCount)
                                else -> stringResource(R.string.sync_all_done)
                            },
                            style = MaterialTheme.typography.titleSmall,
                        )
                        if (s.failedCount > 0) Text(stringResource(R.string.sync_failed, s.failedCount), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        Text(
                            s.lastSuccessMillis?.let { stringResource(R.string.sync_last, DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(it))) }
                                ?: stringResource(R.string.sync_never),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        s.lastError?.let { Text(stringResource(R.string.sync_last_error, it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                    Text(stringResource(R.string.sync_offline_note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    SecondaryButton(stringResource(R.string.qa_sync_now), onClick = viewModel::syncNow, icon = Icons.Outlined.Sync)
                }

                // About
                SectionHeader(stringResource(R.string.settings_about))
                SettingsCard {
                    Text(stringResource(R.string.about_version, BuildConfig.VERSION_NAME), style = MaterialTheme.typography.bodyMedium)
                    Text(stringResource(R.string.about_free_plan), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                Button(
                    onClick = viewModel::requestSignOut,
                    modifier = Modifier.fillMaxWidth().padding(top = Spacing.lg),
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.errorContainer, contentColor = MaterialTheme.colorScheme.onErrorContainer),
                ) {
                    androidx.compose.material3.Icon(Icons.AutoMirrored.Outlined.Logout, null)
                    Text("  " + stringResource(R.string.action_sign_out))
                }
            }
        }
    }

    state.signOutPending?.let { pending ->
        AlertDialog(
            onDismissRequest = viewModel::dismissSignOut,
            title = { Text(stringResource(R.string.signout_confirm_title)) },
            text = {
                Text(
                    if (pending > 0) stringResource(R.string.signout_pending_body, pending) else stringResource(R.string.signout_confirm_body),
                    color = if (pending > 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                )
            },
            confirmButton = {
                Button(
                    onClick = viewModel::signOut,
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                ) { Text(stringResource(if (pending > 0) R.string.action_sign_out_anyway else R.string.action_sign_out)) }
            },
            dismissButton = { TextButton(onClick = viewModel::dismissSignOut) { Text(stringResource(R.string.action_cancel)) } },
        )
    }
}

@Composable
private fun SettingsCard(content: @Composable () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(Modifier.padding(Spacing.lg), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) { content() }
    }
}
