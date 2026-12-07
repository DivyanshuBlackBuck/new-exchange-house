package com.newexchangehouse.presentation.screens.dashboard

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.CloudSync
import androidx.compose.material.icons.outlined.Handshake
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.PointOfSale
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.RequestQuote
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.automirrored.outlined.TrendingDown
import androidx.compose.material.icons.automirrored.outlined.TrendingUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.newexchangehouse.R
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.core.utils.MoneyFormatter
import com.newexchangehouse.domain.accounting.ProfitAndLoss
import com.newexchangehouse.domain.model.ActivityTotals
import com.newexchangehouse.domain.model.DashboardData
import com.newexchangehouse.domain.model.DashboardPeriod
import com.newexchangehouse.domain.model.RecentEntry
import com.newexchangehouse.domain.model.SyncStatus
import com.newexchangehouse.presentation.components.BarGroup
import com.newexchangehouse.presentation.components.EmptyState
import com.newexchangehouse.presentation.components.GroupedBarChart
import com.newexchangehouse.presentation.components.InfoCard
import com.newexchangehouse.presentation.components.LoadingScreen
import com.newexchangehouse.presentation.components.SectionHeader
import com.newexchangehouse.presentation.components.StatCard
import com.newexchangehouse.presentation.components.Tone
import com.newexchangehouse.presentation.components.display
import com.newexchangehouse.presentation.components.labelRes
import com.newexchangehouse.presentation.theme.ChampagneGold
import com.newexchangehouse.presentation.theme.Spacing
import com.newexchangehouse.presentation.theme.WalnutBrown
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

@Composable
fun DashboardScreen(
    onOpeningBalance: () -> Unit,
    onInviteStaff: () -> Unit,
    viewModel: DashboardViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val period by viewModel.selectedPeriod.collectAsStateWithLifecycle()
    val sync by viewModel.syncStatus.collectAsStateWithLifecycle()
    var showHelp by rememberSaveable { mutableStateOf(false) }

    when (val s = state) {
        DashboardUiState.Loading -> LoadingScreen()
        is DashboardUiState.Content -> DashboardContent(
            content = s,
            period = period,
            sync = sync,
            onPeriod = viewModel::selectPeriod,
            onSync = viewModel::syncNow,
            onHelp = { showHelp = true },
            onOpeningBalance = onOpeningBalance,
            onInviteStaff = onInviteStaff,
        )
    }
    if (showHelp) {
        AlertDialog(
            onDismissRequest = { showHelp = false },
            title = { Text(stringResource(R.string.metrics_help_title)) },
            text = { Text(stringResource(R.string.metrics_help_body)) },
            confirmButton = { TextButton(onClick = { showHelp = false }) { Text(stringResource(R.string.action_close)) } },
        )
    }
}

private fun LazyGridScope.fullWidth(key: String, content: @Composable () -> Unit) =
    item(key = key, span = { GridItemSpan(maxLineSpan) }) { content() }

private data class Metric(val key: String, val label: Int, val value: Money, val icon: ImageVector, val tone: Tone = Tone.NEUTRAL)

@Composable
private fun DashboardContent(
    content: DashboardUiState.Content,
    period: DashboardPeriod,
    sync: SyncStatus?,
    onPeriod: (DashboardPeriod) -> Unit,
    onSync: () -> Unit,
    onHelp: () -> Unit,
    onOpeningBalance: () -> Unit,
    onInviteStaff: () -> Unit,
) {
    val access = content.access
    val data = content.data
    val fin = access.canSeeFinancials

    LazyVerticalGrid(
        columns = GridCells.Adaptive(minSize = 165.dp),
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(Spacing.lg),
        horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        verticalArrangement = Arrangement.spacedBy(Spacing.md),
    ) {
        fullWidth("header") { Header(access, data, sync, onSync, onHelp) }

        if (access.canManageOpening && !data.hasOpeningBalance) {
            fullWidth("opening-prompt") {
                InfoCard(
                    title = stringResource(R.string.opening_prompt_title),
                    body = stringResource(R.string.opening_prompt_body),
                    icon = Icons.Outlined.Savings,
                ) { TextButton(onClick = onOpeningBalance) { Text(stringResource(R.string.qa_opening_balance)) } }
            }
        }
        if (!fin) {
            fullWidth("restricted") {
                InfoCard(
                    title = stringResource(R.string.metrics_help_title),
                    body = stringResource(R.string.restricted_dashboard_note),
                    icon = Icons.Outlined.Info,
                    container = MaterialTheme.colorScheme.surfaceVariant,
                )
            }
        }

        fullWidth("periods") { PeriodChips(period, onPeriod) }

        fullWidth("today-h") { SectionHeader(stringResource(R.string.section_today)) }
        items(activityMetrics("t", data.todayActivity, data.todayPnl, fin), key = { it.key }) { MetricCard(it) }

        if (period != DashboardPeriod.TODAY) {
            fullWidth("period-h") { SectionHeader(stringResource(periodLabel(period))) }
            items(activityMetrics("p", data.periodActivity, data.periodPnl, fin, extended = true), key = { it.key }) { MetricCard(it) }
        }

        if (fin) {
            fullWidth("trend-h") { SectionHeader(stringResource(R.string.section_trend)) }
            fullWidth("trend") { TrendCard(data, period) }

            fullWidth("bal-h") { SectionHeader(stringResource(R.string.section_balances)) }
            val p = data.position
            items(
                listOf(
                    Metric("cash", R.string.metric_cash, p.cash, Icons.Outlined.Payments),
                    Metric("bank", R.string.metric_bank, p.bank, Icons.Outlined.AccountBalance),
                    Metric("upi", R.string.metric_upi, p.upi, Icons.Outlined.PhoneAndroid),
                    Metric("money", R.string.metric_total_money, p.totalMoney, Icons.Outlined.AccountBalanceWallet, Tone.ACCENT),
                ),
                key = { it.key },
            ) { MetricCard(it) }

            fullWidth("pos-h") { SectionHeader(stringResource(R.string.section_position)) }
            items(
                listOf(
                    Metric("recv", R.string.metric_receivables, p.receivables, Icons.Outlined.RequestQuote),
                    Metric("pay", R.string.metric_payables, p.payables, Icons.Outlined.ReceiptLong),
                    Metric("owner", R.string.metric_owner_payable, p.ownerPayable, Icons.Outlined.Handshake),
                    Metric("inv", R.string.metric_inventory_value, p.inventoryValue, Icons.Outlined.Inventory2),
                    Metric("gst", R.string.metric_gst_payable, p.gstPayable, Icons.Outlined.ReceiptLong),
                ),
                key = { it.key },
            ) { MetricCard(it) }
        }

        fullWidth("qa-h") { SectionHeader(stringResource(R.string.section_quick_actions)) }
        fullWidth("qa") {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                if (access.canManageOpening && !data.hasOpeningBalance) {
                    AssistChip(onClick = onOpeningBalance, label = { Text(stringResource(R.string.qa_opening_balance)) },
                        leadingIcon = { Icon(Icons.Outlined.Savings, null, Modifier.size(18.dp)) })
                }
                if (access.canInvite) {
                    AssistChip(onClick = onInviteStaff, label = { Text(stringResource(R.string.qa_invite_staff)) },
                        leadingIcon = { Icon(Icons.Outlined.PersonAdd, null, Modifier.size(18.dp)) })
                }
                AssistChip(onClick = onSync, label = { Text(stringResource(R.string.qa_sync_now)) },
                    leadingIcon = { Icon(Icons.Outlined.Sync, null, Modifier.size(18.dp)) })
            }
        }

        fullWidth("recent-h") { SectionHeader(stringResource(R.string.section_recent)) }
        fullWidth("recent") { RecentCard(data.recent) }
    }
}

@Composable
private fun Header(access: DashboardAccess, data: DashboardData, sync: SyncStatus?, onSync: () -> Unit, onHelp: () -> Unit) {
    Card(
        shape = MaterialTheme.shapes.large,
        colors = CardDefaults.cardColors(containerColor = WalnutBrown),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .background(Brush.linearGradient(listOf(WalnutBrown, WalnutBrown.copy(alpha = 0.82f))))
                .padding(Spacing.xl)
        ) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            access.businessName,
                            style = MaterialTheme.typography.headlineSmall,
                            color = ChampagneGold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            stringResource(R.string.dashboard_greeting, access.userName),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.9f),
                        )
                    }
                    IconButton(onClick = onHelp) {
                        Icon(Icons.Outlined.Info, contentDescription = stringResource(R.string.metrics_help_title), tint = ChampagneGold)
                    }
                }
                Spacer(Modifier.height(Spacing.md))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        data.today.display(),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.85f),
                        modifier = Modifier.weight(1f),
                    )
                    SyncPill(sync, onSync)
                }
            }
        }
    }
}

@Composable
private fun SyncPill(sync: SyncStatus?, onSync: () -> Unit) {
    val (icon, text) = when {
        sync == null -> Icons.Outlined.CloudSync to ""
        sync.isRunning -> Icons.Outlined.CloudSync to stringResource(R.string.sync_running)
        sync.failedCount > 0 -> Icons.Outlined.CloudOff to stringResource(R.string.sync_failed, sync.failedCount)
        sync.pendingCount > 0 -> Icons.Outlined.CloudSync to stringResource(R.string.sync_pending, sync.pendingCount)
        else -> Icons.Outlined.CloudDone to stringResource(R.string.sync_all_done)
    }
    TextButton(onClick = onSync) {
        Icon(icon, contentDescription = null, tint = ChampagneGold, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(Spacing.xs))
        Text(text, color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelMedium, maxLines = 1)
    }
}

@Composable
private fun PeriodChips(selected: DashboardPeriod, onSelect: (DashboardPeriod) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        DashboardPeriod.entries.forEach { p ->
            FilterChip(selected = p == selected, onClick = { onSelect(p) }, label = { Text(stringResource(periodLabel(p))) })
        }
    }
}

private fun periodLabel(p: DashboardPeriod) = when (p) {
    DashboardPeriod.TODAY -> R.string.period_today
    DashboardPeriod.WEEK -> R.string.period_week
    DashboardPeriod.MONTH -> R.string.period_month
    DashboardPeriod.YEAR -> R.string.period_year
}

private fun activityMetrics(prefix: String, a: ActivityTotals, pnl: ProfitAndLoss, fin: Boolean, extended: Boolean = false): List<Metric> {
    val base = mutableListOf(
        Metric("$prefix-sales", R.string.metric_sales_value, a.salesValue, Icons.Outlined.PointOfSale),
        Metric("$prefix-recv", R.string.metric_cash_received, a.cashReceived, Icons.Outlined.Payments, Tone.POSITIVE),
    )
    if (!fin) return base
    base += listOf(
        Metric("$prefix-rev", R.string.metric_revenue, pnl.revenue, Icons.AutoMirrored.Outlined.TrendingUp),
        Metric("$prefix-gp", R.string.metric_gross_profit, pnl.grossProfit, Icons.Outlined.Savings, tone(pnl.grossProfit)),
        Metric("$prefix-np", R.string.metric_net_profit, pnl.netProfit, Icons.Outlined.Savings, tone(pnl.netProfit)),
        Metric("$prefix-exp", R.string.metric_expenses, a.expenses, Icons.AutoMirrored.Outlined.TrendingDown),
        Metric("$prefix-pur", R.string.metric_purchases, a.purchasesValue, Icons.Outlined.ShoppingCart),
    )
    if (extended) {
        base += Metric("$prefix-cogs", R.string.metric_cogs, pnl.costOfGoodsSold, Icons.Outlined.Inventory2)
        base += Metric("$prefix-cm", R.string.metric_consignment_margin, pnl.consignmentCommission, Icons.Outlined.Handshake)
    }
    return base
}

private fun tone(m: Money) = when {
    m.isNegative -> Tone.NEGATIVE
    m.isPositive -> Tone.POSITIVE
    else -> Tone.NEUTRAL
}

@Composable
private fun MetricCard(m: Metric) {
    StatCard(label = stringResource(m.label), value = MoneyFormatter.format(m.value), icon = m.icon, tone = m.tone)
}

@Composable
private fun TrendCard(data: DashboardData, period: DashboardPeriod) {
    val locale = Locale.getDefault()
    val groups = data.trend.map { pt ->
        val label = when (period) {
            DashboardPeriod.YEAR -> pt.date.month.getDisplayName(TextStyle.SHORT, locale)
            DashboardPeriod.MONTH -> pt.date.dayOfMonth.toString()
            else -> pt.date.dayOfWeek.getDisplayName(TextStyle.SHORT, locale)
        }
        BarGroup(label, pt.revenue.paise.coerceAtLeast(0), pt.expenses.paise.coerceAtLeast(0))
    }
    Card(shape = MaterialTheme.shapes.medium, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Column(Modifier.padding(Spacing.lg)) {
            if (groups.all { it.first == 0L && it.second == 0L }) {
                Text(stringResource(R.string.chart_empty), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(Spacing.sm))
            }
            GroupedBarChart(
                groups = groups,
                firstColor = ChampagneGold,
                secondColor = WalnutBrown,
                firstLabel = stringResource(R.string.chart_legend_revenue),
                secondLabel = stringResource(R.string.chart_legend_expenses),
                description = stringResource(R.string.chart_description, stringResource(periodLabel(period))),
            )
        }
    }
}

@Composable
private fun RecentCard(recent: List<RecentEntry>) {
    Card(shape = MaterialTheme.shapes.medium, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        if (recent.isEmpty()) {
            EmptyState(stringResource(R.string.empty_recent_title), stringResource(R.string.empty_recent_body))
        } else {
            Column {
                recent.forEachIndexed { i, e ->
                    if (i > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Row(Modifier.fillMaxWidth().padding(horizontal = Spacing.lg, vertical = Spacing.md), verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier.size(36.dp).background(MaterialTheme.colorScheme.secondaryContainer, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) { Icon(Icons.Outlined.ReceiptLong, null, tint = MaterialTheme.colorScheme.onSecondaryContainer, modifier = Modifier.size(18.dp)) }
                        Spacer(Modifier.width(Spacing.md))
                        Column(Modifier.weight(1f)) {
                            Text(stringResource(e.type.labelRes()), style = MaterialTheme.typography.titleSmall)
                            Text(
                                e.date.format(DateTimeFormatter.ofPattern("dd MMM yyyy", Locale.getDefault())) +
                                    if (e.isReversed) " • " + stringResource(R.string.reversed_label) else "",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Text(
                            MoneyFormatter.format(e.amount),
                            style = MaterialTheme.typography.titleSmall,
                            textDecoration = if (e.isReversed) TextDecoration.LineThrough else null,
                        )
                    }
                }
            }
        }
    }
}
