package com.newexchangehouse.presentation.screens.team

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role as SemanticsRole
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.newexchangehouse.R
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.domain.model.Invite
import com.newexchangehouse.domain.model.Member
import com.newexchangehouse.presentation.components.ConfirmDialog
import com.newexchangehouse.presentation.components.EmptyState
import com.newexchangehouse.presentation.components.ErrorBanner
import com.newexchangehouse.presentation.components.LoadingScreen
import com.newexchangehouse.presentation.components.SectionHeader
import com.newexchangehouse.presentation.components.display
import com.newexchangehouse.presentation.components.labelRes
import com.newexchangehouse.presentation.components.messageRes
import com.newexchangehouse.presentation.theme.Spacing
import java.time.Instant
import java.time.ZoneId

@Composable
fun TeamScreen(openInviteOnStart: Boolean = false, viewModel: TeamViewModel = hiltViewModel()) {
    val members by viewModel.members.collectAsStateWithLifecycle()
    val invites by viewModel.invites.collectAsStateWithLifecycle()
    val state by viewModel.state.collectAsStateWithLifecycle()
    var choosingRole by rememberSaveable { mutableStateOf(false) }
    var revokeCode by rememberSaveable { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<Member?>(null) }

    LaunchedEffect(openInviteOnStart) { if (openInviteOnStart && viewModel.canInvite) choosingRole = true }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        floatingActionButton = {
            if (viewModel.canInvite) {
                ExtendedFloatingActionButton(
                    onClick = { choosingRole = true },
                    icon = { Icon(Icons.Outlined.PersonAdd, null) },
                    text = { Text(stringResource(R.string.action_invite)) },
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary,
                )
            }
        },
    ) { padding ->
        val list = members
        if (list == null) {
            LoadingScreen(Modifier.padding(padding))
            return@Scaffold
        }
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
                contentPadding = PaddingValues(start = Spacing.lg, end = Spacing.lg, top = Spacing.lg, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                item { Text(stringResource(R.string.team_title), style = MaterialTheme.typography.headlineMedium) }
                item { ErrorBanner(state.error?.let { stringResource(it.messageRes()) }) }
                item { SectionHeader(stringResource(R.string.team_members)) }
                items(list, key = { it.uid }) { m ->
                    MemberRow(
                        member = m,
                        isMe = m.uid == viewModel.myUid,
                        onClick = if (viewModel.canEditMembers && m.role != Role.OWNER && m.uid != viewModel.myUid) {
                            { editing = m }
                        } else null,
                    )
                }
                if (viewModel.canInvite) {
                    item { SectionHeader(stringResource(R.string.team_invites)) }
                    if (invites.isEmpty()) {
                        item { EmptyState(stringResource(R.string.team_no_invites), stringResource(R.string.join_help), icon = Icons.Outlined.PersonAdd) }
                    } else {
                        items(invites, key = { it.code }) { inv -> InviteRow(inv, onRevoke = { revokeCode = inv.code }, businessName = viewModel.businessName) }
                    }
                }
            }
            if (state.busy) CircularProgressIndicator(Modifier.align(Alignment.Center))
        }
    }

    if (choosingRole) {
        RolePickerDialog(
            roles = viewModel.invitableRoles,
            onPick = { role -> choosingRole = false; viewModel.invite(role) },
            onDismiss = { choosingRole = false },
        )
    }
    state.createdInvite?.let { inv ->
        InviteCreatedDialog(inv, viewModel.businessName, onDismiss = viewModel::dismissInvite)
    }
    revokeCode?.let { code ->
        ConfirmDialog(
            title = stringResource(R.string.revoke_confirm_title),
            body = stringResource(R.string.revoke_confirm_body, code),
            confirmText = stringResource(R.string.action_revoke),
            destructive = true,
            onConfirm = { viewModel.revoke(code); revokeCode = null },
            onDismiss = { revokeCode = null },
        )
    }
    editing?.let { m ->
        EditMemberDialog(
            member = m,
            onSave = { role, active -> viewModel.updateMember(m, role, active); editing = null },
            onDismiss = { editing = null },
        )
    }
}

@Composable
private fun MemberRow(member: Member, isMe: Boolean, onClick: (() -> Unit)?) {
    Card(
        modifier = Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
        shape = MaterialTheme.shapes.medium,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Row(Modifier.padding(Spacing.lg), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(42.dp).background(MaterialTheme.colorScheme.secondaryContainer, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text(member.displayName.take(1).uppercase().ifEmpty { "?" }, style = MaterialTheme.typography.titleMedium)
            }
            Spacer(Modifier.width(Spacing.md))
            Column(Modifier.weight(1f)) {
                Text(
                    member.displayName + if (isMe) " (" + stringResource(R.string.member_you) + ")" else "",
                    style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(member.email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(stringResource(member.role.labelRes()), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                if (!member.active) {
                    Text(stringResource(R.string.member_inactive), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}

@Composable
private fun InviteRow(invite: Invite, businessName: String, onRevoke: () -> Unit) {
    val context = LocalContext.current
    val expires = expiryText(invite)
    val shareText = stringResource(R.string.invite_share_text, businessName, invite.code, stringResource(invite.role.labelRes()), expires)
    Card(
        shape = MaterialTheme.shapes.medium,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Row(Modifier.padding(start = Spacing.lg, end = Spacing.xs, top = Spacing.sm, bottom = Spacing.sm), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(invite.code, style = MaterialTheme.typography.titleMedium, fontFamily = FontFamily.Monospace)
                Text(
                    stringResource(invite.role.labelRes()) + " • " + stringResource(R.string.invite_expires, expires),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            IconButton(onClick = { shareText(context, shareText) }) { Icon(Icons.Outlined.Share, stringResource(R.string.action_share)) }
            TextButton(onClick = onRevoke) { Text(stringResource(R.string.action_revoke), color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
private fun RolePickerDialog(roles: List<Role>, onPick: (Role) -> Unit, onDismiss: () -> Unit) {
    var selected by rememberSaveable { mutableStateOf(roles.firstOrNull()) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.action_invite)) },
        text = {
            Column {
                Text(stringResource(R.string.invite_choose_role), style = MaterialTheme.typography.bodyMedium)
                roles.forEach { r ->
                    Row(
                        Modifier.fillMaxWidth().selectable(selected = r == selected, onClick = { selected = r }, role = SemanticsRole.RadioButton).padding(vertical = Spacing.xs),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = r == selected, onClick = null)
                        Spacer(Modifier.width(Spacing.sm))
                        Text(stringResource(r.labelRes()))
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { selected?.let(onPick) }, enabled = selected != null) { Text(stringResource(R.string.action_continue)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_cancel)) } },
    )
}

@Composable
private fun InviteCreatedDialog(invite: Invite, businessName: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val expires = expiryText(invite)
    val shareText = stringResource(R.string.invite_share_text, businessName, invite.code, stringResource(invite.role.labelRes()), expires)
    val copiedLabel = stringResource(R.string.copied)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.invite_created_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
                Text(
                    invite.code,
                    style = MaterialTheme.typography.headlineMedium,
                    fontFamily = FontFamily.Monospace,
                    modifier = Modifier.background(MaterialTheme.colorScheme.secondaryContainer, MaterialTheme.shapes.small).padding(Spacing.md),
                )
                Text(stringResource(R.string.invite_created_body, expires), style = MaterialTheme.typography.bodyMedium)
            }
        },
        confirmButton = {
            TextButton(onClick = { shareText(context, shareText) }) {
                Icon(Icons.Outlined.Share, null, Modifier.size(18.dp)); Spacer(Modifier.width(Spacing.xs)); Text(stringResource(R.string.action_share))
            }
        },
        dismissButton = {
            Row {
                TextButton(onClick = {
                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText(copiedLabel, invite.code))
                }) { Icon(Icons.Outlined.ContentCopy, null, Modifier.size(18.dp)); Spacer(Modifier.width(Spacing.xs)); Text(stringResource(R.string.action_copy)) }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_close)) }
            }
        },
    )
}

@Composable
private fun EditMemberDialog(member: Member, onSave: (Role, Boolean) -> Unit, onDismiss: () -> Unit) {
    var role by rememberSaveable { mutableStateOf(member.role) }
    var active by rememberSaveable { mutableStateOf(member.active) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.member_edit_title)) },
        text = {
            Column {
                Text(member.displayName, style = MaterialTheme.typography.titleMedium)
                Text(member.email, style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.size(Spacing.sm))
                Role.invitable.forEach { r ->
                    Row(
                        Modifier.fillMaxWidth().selectable(selected = r == role, onClick = { role = r }, role = SemanticsRole.RadioButton).padding(vertical = Spacing.xs),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = r == role, onClick = null)
                        Spacer(Modifier.width(Spacing.sm))
                        Text(stringResource(r.labelRes()))
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.member_active_switch), Modifier.weight(1f))
                    Switch(checked = active, onCheckedChange = { active = it })
                }
            }
        },
        confirmButton = { TextButton(onClick = { onSave(role, active) }) { Text(stringResource(R.string.action_save)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_cancel)) } },
    )
}

private fun expiryText(invite: Invite): String =
    Instant.ofEpochMilli(invite.expiresAtMillis).atZone(ZoneId.systemDefault()).toLocalDate().display()

/** Opens the Android Sharesheet (WhatsApp, SMS, email… whatever is installed). */
private fun shareText(context: Context, text: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text)
    }
    context.startActivity(Intent.createChooser(send, null))
}
