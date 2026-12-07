import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Button, Chip, Dialog, Divider, Icon, IconButton, Portal, Surface, Text, TouchableRipple } from 'react-native-paper';
import { ListRow } from '@/components/kit';
import { alertTarget, alertText, useAlerts } from '@/features/admin/screens';
import { notifyDaily } from '@/services/notifications';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, ErrorBanner, InfoCard, LoadingView, SectionHeader, StatCard, type Tone } from '@/components/ui';
import { GroupedBarChart } from '@/components/BarChart';
import { LinearGradientBand } from '@/components/LinearGradientBand';
import { useLedgerQuery } from '@/hooks/useLedgerQuery';
import { getLedgerRepository } from '@/repositories';
import { useSession, useRole } from '@/stores/sessionStore';
import { retryFailedAndSync, useSyncStatus } from '@/services/sync/syncService';
import { can } from '@/types/roles';
import { formatINR, type Paise } from '@/utils/money';
import { formatDay, toParts, todayEpochDay, toUtcDate } from '@/utils/dates';
import { palette } from '@/theme/colors';
import { radius, space, useAppTheme } from '@/theme/theme';
import { type ActivityTotals, type DashboardData, type DashboardPeriod, PERIODS, loadDashboard } from './dashboardData';
import type { ProfitAndLoss } from '@/features/accounting/calculator';
import type { TranslationKey } from '@/localization/i18n';

interface Metric { key: string; label: TranslationKey; value: Paise; icon: string; tone?: Tone }
const periodLabel: Record<DashboardPeriod, TranslationKey> = { today: 'period_today', week: 'period_week', month: 'period_month', year: 'period_year' };
const toneOf = (v: Paise): Tone => (v < 0 ? 'negative' : v > 0 ? 'positive' : 'neutral');

function activityMetrics(p: string, a: ActivityTotals, pnl: ProfitAndLoss, fin: boolean, extended = false): Metric[] {
  const m: Metric[] = [
    { key: `${p}-sales`, label: 'metric_sales_value', value: a.salesValue, icon: 'point-of-sale' },
    { key: `${p}-recv`, label: 'metric_cash_received', value: a.cashReceived, icon: 'cash', tone: 'positive' },
  ];
  if (!fin) return m;
  m.push(
    { key: `${p}-rev`, label: 'metric_revenue', value: pnl.revenue, icon: 'trending-up' },
    { key: `${p}-gp`, label: 'metric_gross_profit', value: pnl.grossProfit, icon: 'piggy-bank-outline', tone: toneOf(pnl.grossProfit) },
    { key: `${p}-np`, label: 'metric_net_profit', value: pnl.netProfit, icon: 'piggy-bank-outline', tone: toneOf(pnl.netProfit) },
    { key: `${p}-exp`, label: 'metric_expenses', value: a.expenses, icon: 'trending-down' },
    { key: `${p}-pur`, label: 'metric_purchases', value: a.purchasesValue, icon: 'cart-outline' },
  );
  if (extended) {
    m.push(
      { key: `${p}-cogs`, label: 'metric_cogs', value: pnl.costOfGoodsSold, icon: 'package-variant-closed' },
      { key: `${p}-cm`, label: 'metric_consignment_margin', value: pnl.consignmentCommission, icon: 'handshake-outline' },
    );
  }
  return m;
}

export function DashboardScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const session = useSession((s) => s.session)!;
  const role = useRole();
  const sync = useSyncStatus();
  const [period, setPeriod] = useState<DashboardPeriod>('today');
  const [help, setHelp] = useState(false);
  const fin = can(role, 'view_financial_summary');
  const bid = session.business!.id;
  const uid = session.user.uid;
  const { data, error, reload } = useLedgerQuery(
    async () => loadDashboard(await getLedgerRepository(), bid, period, fin ? null : uid, todayEpochDay()),
    [bid, period, fin, uid],
  );
  const { data: alerts } = useAlerts();
  // Once a day, a local reminder summarising what needs attention (if the user switched it on).
  useEffect(() => {
    if (!alerts?.length) return;
    notifyDaily(uid, todayEpochDay(), alerts, (a) => ({
      title: t('notif_title', { arg1: session.business!.name }),
      body: a.slice(0, 3).map((x) => alertText(x, t, formatINR, (d) => formatDay(d, i18n.language))).join('\n') + (a.length > 3 ? `\n${t('notif_more', { arg1: a.length - 3 })}` : ''),
    })).catch(() => undefined);
  }, [alerts, uid, t, i18n.language, session.business]);
  if (!data) return error ? <ErrorBanner message={t('error_unknown')} onRetry={reload} /> : <LoadingView />;

  const cols = width >= 1000 ? 4 : width >= 600 ? 3 : 2;
  const contentWidth = Math.min(width, 1200) - space.lg * 2;
  const cardW = (contentWidth - space.md * (cols - 1)) / cols;
  const grid = (items: Metric[]) => (
    <View style={styles.grid}>
      {items.map((m) => (
        <StatCard key={m.key} label={t(m.label)} value={formatINR(m.value)} icon={m.icon} tone={m.tone} style={{ width: cardW }} />
      ))}
    </View>
  );
  const p = data.position;
  const lang = i18n.language;

  return (
    <ScrollView style={{ backgroundColor: theme.colors.background }} contentContainerStyle={{ paddingBottom: space.xxl }}>
      <View style={{ alignSelf: 'center', width: contentWidth + space.lg * 2, paddingHorizontal: space.lg, paddingTop: insets.top + space.md }}>
        <Header data={data} businessName={session.business!.name} userName={session.profile?.displayName || session.user.displayName || session.user.email}
          syncText={syncLabel(sync, t)} onSync={() => retryFailedAndSync(bid)} onHelp={() => setHelp(true)} lang={lang} />

        {can(role, 'manage_opening_balances') && !data.hasOpeningBalance ? (
          <View style={{ marginTop: space.md }}>
            <InfoCard title={t('opening_prompt_title')} body={t('opening_prompt_body')} icon="piggy-bank-outline">
              <Button mode="text" onPress={() => router.push('/opening-balances')}>{t('qa_opening_balance')}</Button>
            </InfoCard>
          </View>
        ) : null}
        {!fin ? (
          <View style={{ marginTop: space.md }}>
            <InfoCard tone="muted" title={t('metrics_help_title')} body={t('restricted_dashboard_note')} icon="information-outline" />
          </View>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: space.md }} contentContainerStyle={{ gap: space.sm }}>
          {PERIODS.map((pp) => (
            <Chip key={pp} selected={pp === period} showSelectedCheck onPress={() => setPeriod(pp)} accessibilityState={{ selected: pp === period }}>
              {t(periodLabel[pp])}
            </Chip>
          ))}
        </ScrollView>

        <SectionHeader title={t('section_today')} />
        {grid(activityMetrics('t', data.todayActivity, data.todayPnl, fin))}

        {period !== 'today' ? (
          <>
            <SectionHeader title={t(periodLabel[period])} />
            {grid(activityMetrics('p', data.periodActivity, data.periodPnl, fin, true))}
          </>
        ) : null}

        {fin ? (
          <>
            <SectionHeader title={t('section_trend')} />
            <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={1}>
              {data.trend.every((x) => x.revenue <= 0 && x.expenses <= 0) ? (
                <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, marginBottom: space.sm }}>{t('chart_empty')}</Text>
              ) : null}
              <GroupedBarChart
                groups={data.trend.map((x) => ({ label: trendLabel(period, x.date, lang), first: Math.max(0, x.revenue), second: Math.max(0, x.expenses) }))}
                firstColor={palette.gold} secondColor={palette.walnut}
                firstLabel={t('chart_legend_revenue')} secondLabel={t('chart_legend_expenses')}
                description={t('chart_description', { arg1: t(periodLabel[period]) })}
              />
            </Surface>

            <SectionHeader title={t('section_balances')} />
            {grid([
              { key: 'cash', label: 'metric_cash', value: p.cash, icon: 'cash' },
              { key: 'bank', label: 'metric_bank', value: p.bank, icon: 'bank-outline' },
              { key: 'upi', label: 'metric_upi', value: p.upi, icon: 'cellphone' },
              { key: 'money', label: 'metric_total_money', value: p.totalMoney, icon: 'wallet-outline', tone: 'accent' },
            ])}

            <SectionHeader title={t('section_position')} />
            {grid([
              { key: 'recv', label: 'metric_receivables', value: p.receivables, icon: 'account-cash-outline' },
              { key: 'pay', label: 'metric_payables', value: p.payables, icon: 'receipt' },
              { key: 'owner', label: 'metric_owner_payable', value: p.ownerPayable, icon: 'handshake-outline' },
              { key: 'inv', label: 'metric_inventory_value', value: p.inventoryValue, icon: 'package-variant-closed' },
              { key: 'gst', label: 'metric_gst_payable', value: p.gstPayable, icon: 'file-percent-outline' },
            ])}
          </>
        ) : null}

        <SectionHeader title={t('section_quick_actions')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {can(role, 'manage_opening_balances') && !data.hasOpeningBalance ? (
            <Chip icon="piggy-bank-outline" onPress={() => router.push('/opening-balances')}>{t('qa_opening_balance')}</Chip>
          ) : null}
          {can(role, 'manage_sales') ? <Chip icon="point-of-sale" onPress={() => router.push('/pos')}>{t('qa_new_sale')}</Chip> : null}
          {can(role, 'receive_payments') ? <Chip icon="cash-plus" onPress={() => router.push({ pathname: '/payment', params: { mode: 'receive' } })}>{t('qa_receive')}</Chip> : null}
          {can(role, 'manage_purchases') ? <Chip icon="cart-outline" onPress={() => router.push('/purchase-new')}>{t('qa_purchase')}</Chip> : null}
          {can(role, 'manage_purchases') ? <Chip icon="recycle" onPress={() => router.push('/second-hand-new')}>{t('action_buy_used')}</Chip> : null}
          {can(role, 'manage_consignment') ? <Chip icon="handshake-outline" onPress={() => router.push('/consignment-new')}>{t('action_accept_consignment')}</Chip> : null}
          {can(role, 'manage_expenses') ? <Chip icon="cash-minus" onPress={() => router.push('/expense-new')}>{t('qa_expense')}</Chip> : null}
          {can(role, 'manage_inventory') ? <Chip icon="sofa-outline" onPress={() => router.push('/product-edit')}>{t('action_add_product')}</Chip> : null}
          {can(role, 'manage_orders') ? <Chip icon="truck-delivery-outline" onPress={() => router.push('/order-edit')}>{t('action_new_order')}</Chip> : null}
          {can(role, 'manage_members') ? <Chip icon="account-plus-outline" onPress={() => router.push({ pathname: '/team', params: { invite: '1' } })}>{t('qa_invite_staff')}</Chip> : null}
          <Chip icon="sync" onPress={() => retryFailedAndSync(bid)}>{t('qa_sync_now')}</Chip>
        </ScrollView>

        {alerts && alerts.length ? (
          <>
            <SectionHeader title={t('section_attention')} right={<Button compact onPress={() => router.push('/alerts')}>{t('action_see_all', { arg1: alerts.length })}</Button>} />
            <Surface style={[styles.card, { backgroundColor: theme.colors.surface, padding: 0 }]} elevation={1}>
              {alerts.slice(0, 4).map((a, i) => (
                <View key={`${a.kind}-${a.targetId}`}>
                  {i > 0 ? <Divider /> : null}
                  <ListRow icon={a.severity === 'critical' ? 'alert-circle-outline' : 'bell-outline'} title={alertText(a, t, formatINR, (d) => formatDay(d, lang))}
                    tone={a.severity === 'critical' ? 'negative' : a.severity === 'warning' ? 'warning' : undefined} onPress={() => router.push(alertTarget(a))} />
                </View>
              ))}
            </Surface>
          </>
        ) : null}

        <SectionHeader title={t('section_recent')} />
        <Surface style={[styles.card, { backgroundColor: theme.colors.surface, padding: 0 }]} elevation={1}>
          {data.recent.length === 0 ? (
            <EmptyState title={t('empty_recent_title')} body={t('empty_recent_body')} />
          ) : (
            data.recent.map((e, i) => (
              <View key={e.id}>
                {i > 0 ? <Divider /> : null}
                <TouchableRipple onPress={() => router.push({ pathname: '/entry/[id]', params: { id: e.id } })} accessibilityRole="button">
                <View style={styles.recentRow}>
                  <View style={[styles.bubble, { backgroundColor: theme.colors.secondaryContainer }]}>
                    <Icon source="receipt-text-outline" size={18} color={theme.colors.onSecondaryContainer} />
                  </View>
                  <View style={{ flex: 1, marginLeft: space.md }}>
                    <Text variant="titleSmall">{t(`entry_${e.type}` as TranslationKey)}</Text>
                    <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
                      {formatDay(e.date, lang)}{e.isReversed ? ` • ${t('reversed_label')}` : ''}
                    </Text>
                  </View>
                  <Text variant="titleSmall" style={{ textDecorationLine: e.isReversed ? 'line-through' : 'none' }}>{formatINR(e.amount)}</Text>
                </View>
                </TouchableRipple>
              </View>
            ))
          )}
        </Surface>
      </View>

      <Portal>
        <Dialog visible={help} onDismiss={() => setHelp(false)}>
          <Dialog.Title>{t('metrics_help_title')}</Dialog.Title>
          <Dialog.ScrollArea><ScrollView><Text variant="bodyMedium" style={{ paddingVertical: space.md }}>{t('metrics_help_body')}</Text></ScrollView></Dialog.ScrollArea>
          <Dialog.Actions><Button onPress={() => setHelp(false)}>{t('action_close')}</Button></Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

function Header({ data, businessName, userName, syncText, onSync, onHelp, lang }: {
  data: DashboardData; businessName: string; userName: string; syncText: { icon: string; text: string }; onSync: () => void; onHelp: () => void; lang: string;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.header}>
      <LinearGradientBand height={170} />
      <View style={{ padding: space.xl }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Text variant="headlineSmall" numberOfLines={1} style={{ color: palette.gold }}>{businessName}</Text>
            <Text variant="bodyMedium" style={{ color: '#FFFFFFE6' }}>{t('dashboard_greeting', { arg1: userName })}</Text>
          </View>
          <IconButton icon="information-outline" iconColor={palette.gold} onPress={onHelp} accessibilityLabel={t('metrics_help_title')} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.md }}>
          <Text variant="labelLarge" style={{ flex: 1, color: '#FFFFFFD9' }}>{formatDay(data.today, lang)}</Text>
          <Button icon={syncText.icon} textColor={palette.white} onPress={onSync} compact>{syncText.text}</Button>
        </View>
      </View>
    </View>
  );
}

function syncLabel(s: ReturnType<typeof useSyncStatus.getState>, t: TFunction) {
  if (s.running) return { icon: 'cloud-sync-outline', text: t('sync_running') };
  if (s.failed > 0) return { icon: 'cloud-off-outline', text: t('sync_failed', { arg1: s.failed }) };
  if (s.pending > 0) return { icon: 'cloud-upload-outline', text: t('sync_pending', { arg1: s.pending }) };
  return { icon: 'cloud-check-outline', text: t('sync_all_done') };
}

function trendLabel(period: DashboardPeriod, day: number, lang: string): string {
  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  if (period === 'year') return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(toUtcDate(day));
  if (period === 'month') return String(toParts(day).day);
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(toUtcDate(day));
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  card: { borderRadius: radius.md, padding: space.lg },
  header: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: palette.walnut },
  recentRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md },
  bubble: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
