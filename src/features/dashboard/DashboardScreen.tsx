import React, { useEffect, useMemo, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Button, Dialog, Icon, Portal, Text } from 'react-native-paper';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import Svg, { Circle } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, DivisionChip, DivisionSwitcher, ListRow, useSyncRefresh } from '@/components/kit';
import { CountUp, FadeInItem, PressableScale, PulseDot, Rise, SegmentedSlider } from '@/components/motion';
import { AreaChart, BarChart, DonutChart, Legend, Meter, SplitMeter, Sparkline } from '@/components/charts';
import { EmptyState, ErrorBanner, InfoCard, LoadingView } from '@/components/ui';
import { LinearGradientBand } from '@/components/LinearGradientBand';
import { alertTarget, alertText, useAlerts } from '@/features/admin/screens';
import { useBiz } from '@/hooks/useBiz';
import { useLedgerQuery } from '@/hooks/useLedgerQuery';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository, getLedgerRepository } from '@/repositories';
import { notifyDaily } from '@/services/notifications';
import { useSyncStatus } from '@/services/sync/syncService';
import { can } from '@/types/roles';
import { formatCompact, formatINR, type Paise } from '@/utils/money';
import { formatDay, toParts, todayEpochDay, toUtcDate } from '@/utils/dates';
import { elevation, radius, space, useAppTheme } from '@/theme/theme';
import { type DashboardData, type DashboardPeriod, PERIODS, loadDashboard } from './dashboardData';
import type { TranslationKey } from '@/localization/i18n';

const periodLabel: Record<DashboardPeriod, TranslationKey> = { today: 'period_today', week: 'period_week', month: 'period_month', year: 'period_year' };
const fmt = (v: number) => formatINR(v);
const MAX = 1100;

/**
 * The dashboard: a brand hero with the greeting, division switcher and the period's headline figure;
 * a KPI panel; alerts; animated analytics (period trend + last 6 months); New vs Old; inventory and
 * money overviews; quick actions and recent activity. Every figure comes from the ledger / stock of
 * the selected view (Combined, New or Old furniture) — nothing is hard-coded.
 */
export function DashboardScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const biz = useBiz();
  const { role, session, bid, uid } = biz;
  const sync = useSyncStatus();
  const [period, setPeriod] = useState<DashboardPeriod>('month');
  const [help, setHelp] = useState(false);
  const [refreshing, refresh] = useSyncRefresh();
  const fin = can(role, 'view_financial_summary');
  const division = biz.division;
  const { data, error, reload } = useLedgerQuery(
    async () => loadDashboard(await getLedgerRepository(), bid, period, fin ? null : uid, todayEpochDay(), division),
    [bid, period, fin, uid, division],
  );
  const { data: alerts } = useAlerts();
  const owner = role === 'owner' && biz.both;
  const { data: unclassified } = useLedgerQuery(async () => {
    if (!owner) return 0;
    const u = await (await getBusinessRepository()).unclassified(bid);
    return u.products.length + u.documents.length + u.entries.length;
  }, [bid, owner]);
  // Once a day, a local reminder summarising what needs attention (if the user switched it on).
  useEffect(() => {
    if (!alerts?.length) return;
    notifyDaily(uid, todayEpochDay(), alerts, (a) => ({
      title: t('notif_title', { arg1: session.business!.name }),
      body: a.slice(0, 3).map((x) => alertText(x, t, formatINR, (d) => formatDay(d, i18n.language))).join('\n') + (a.length > 3 ? `\n${t('notif_more', { arg1: a.length - 3 })}` : ''),
    })).catch(() => undefined);
  }, [alerts, uid, t, i18n.language, session.business]);

  const lang = i18n.language;
  const name = session.profile?.displayName || session.user.displayName || session.user.email;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'greeting_morning' : hour < 17 ? 'greeting_afternoon' : 'greeting_evening';
  const headline = data ? (fin ? data.periodPnl.netProfit : data.periodActivity.salesValue) : 0;
  const spark = useMemo(() => (data ? data.trend.map((p) => Math.max(0, p.revenue)) : []), [data]);
  const attention = alerts?.length ?? 0;
  // The hero is navy in both themes: light status-bar icons while the dashboard is showing.
  useFocusEffect(React.useCallback(() => {
    setStatusBarStyle('light');
  }, []));

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={insets.top} colors={[theme.colors.primary]} progressBackgroundColor={theme.colors.surface} />}>
        {/* ---------- Hero ---------- */}
        <View style={[styles.hero, { paddingTop: insets.top + space.sm }]}>
          <LinearGradientBand height={460} />
          <HeroDecor />
          <View style={styles.wrap}>
            <View style={styles.row}>
              <PressableScale onPress={() => router.push('/settings')} scaleTo={0.94} accessibilityLabel={t('nav_settings')}
                style={[styles.avatarRing, { borderColor: 'rgba(255,255,255,0.35)' }]}>
                <Avatar name={name} size={38} />
              </PressableScale>
              <View style={{ flex: 1, marginLeft: space.md }}>
                <Text variant="labelMedium" style={{ color: theme.ext.onHeroMuted }} numberOfLines={1}>{t(greet, { arg1: name.split(' ')[0] })}</Text>
                <Text variant="titleLarge" numberOfLines={1} style={{ color: theme.ext.onHero, fontWeight: '800' }}>{session.business!.name}</Text>
              </View>
              <SyncPill sync={sync} t={t} />
              <PressableScale onPress={() => router.push('/alerts')} scaleTo={0.9} accessibilityLabel={t('alerts_title')} style={styles.heroIcon}>
                <Icon source="bell-outline" size={20} color="#FFFFFF" />
                {attention ? <View style={[styles.badge, { backgroundColor: theme.colors.error }]}><Text style={styles.badgeText}>{attention > 9 ? '9+' : attention}</Text></View> : null}
              </PressableScale>
            </View>

            <View style={{ marginTop: space.lg }}>
              <DivisionSwitcher value={biz.view} views={biz.views} onChange={biz.setView} onDark compact />
              {biz.views.length === 1 ? <View style={{ alignSelf: 'flex-start' }}><DivisionChip division={biz.allowed[0]} /></View> : null}
            </View>

            <View style={[styles.row, { marginTop: space.lg, alignItems: 'flex-end' }]}>
              <View style={{ flex: 1 }}>
                <Text variant="labelLarge" style={{ color: theme.ext.onHeroMuted }}>
                  {t(fin ? 'hero_net_profit' : 'hero_sales', { arg1: t(periodLabel[period]) })}
                </Text>
                {data ? (
                  <CountUp value={headline} format={fmt} variant="displayMedium" style={{ color: theme.ext.onHero, marginTop: 2 }} />
                ) : <View style={{ height: 46 }} />}
                {data && fin ? (
                  <Text variant="labelMedium" style={{ color: theme.ext.onHeroMuted, marginTop: 2 }}>
                    {t('hero_margin', { arg1: data.periodPnl.revenue > 0 ? `${Math.round((data.periodPnl.netProfit / data.periodPnl.revenue) * 100)}%` : '—', arg2: formatCompact(data.periodPnl.revenue) })}
                  </Text>
                ) : null}
              </View>
              {spark.some((v) => v > 0) ? <Sparkline values={spark} color={theme.ext.accent} width={96} height={40} /> : null}
            </View>

            <View style={{ marginTop: space.lg, marginBottom: space.xxl + space.xl }}>
              <SegmentedSlider compact onDark value={period} onChange={setPeriod} options={PERIODS.map((pp) => ({ value: pp, label: t(periodLabel[pp]) }))} />
            </View>
          </View>
        </View>

        <View style={[styles.wrap, { marginTop: -(space.xxl + space.md) }]}>
          {!data ? (error ? <ErrorBanner message={t('error_unknown')} onRetry={reload} /> : <LoadingView tiles />) : (
            <Body data={data} fin={fin} period={period} lang={lang} t={t} biz={biz} alerts={alerts ?? []} unclassified={unclassified ?? 0} wide={width >= 720} onHelp={() => setHelp(true)} />
          )}
        </View>
      </ScrollView>

      <Portal>
        <Dialog visible={help} onDismiss={() => setHelp(false)} style={{ backgroundColor: theme.colors.surface }}>
          <Dialog.Icon icon="information-outline" color={theme.colors.secondary} />
          <Dialog.Title style={{ textAlign: 'center', fontWeight: '700' }}>{t('metrics_help_title')}</Dialog.Title>
          <Dialog.ScrollArea><ScrollView><Text variant="bodyMedium" style={{ paddingVertical: space.md }}>{t('metrics_help_body')}</Text></ScrollView></Dialog.ScrollArea>
          <Dialog.Actions><Button onPress={() => setHelp(false)}>{t('action_close')}</Button></Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

/** Soft translucent circles behind the hero text (depth without another gradient). */
function HeroDecor() {
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Circle cx="92%" cy="8%" r="120" fill="rgba(255,255,255,0.06)" />
      <Circle cx="102%" cy="38%" r="70" fill="rgba(54,198,188,0.12)" />
      <Circle cx="-6%" cy="72%" r="110" fill="rgba(255,255,255,0.045)" />
    </Svg>
  );
}

function SyncPill({ sync, t }: { sync: ReturnType<typeof useSyncStatus.getState>; t: TFunction }) {
  const s = sync.running ? { icon: 'cloud-sync-outline', label: t('sync_short_running'), dot: '#FBBF24' }
    : sync.failed > 0 ? { icon: 'cloud-alert-outline', label: String(sync.failed), dot: '#F87171' }
      : sync.pending > 0 ? { icon: 'cloud-upload-outline', label: String(sync.pending), dot: '#FBBF24' }
        : { icon: 'cloud-check-outline', label: t('sync_short_ok'), dot: '#34D399' };
  return (
    <PressableScale onPress={() => router.push('/settings')} scaleTo={0.94} style={styles.syncPill} accessibilityLabel={s.label}>
      <PulseDot color={s.dot} size={7} active={sync.running || sync.pending > 0} />
      <Text variant="labelMedium" style={{ color: '#FFFFFF', marginLeft: 6, fontWeight: '600' }} numberOfLines={1}>{s.label}</Text>
    </PressableScale>
  );
}

function Body({ data, fin, period, lang, t, biz, alerts, unclassified, wide, onHelp }: {
  data: DashboardData; fin: boolean; period: DashboardPeriod; lang: string; t: TFunction; biz: ReturnType<typeof useBiz>;
  alerts: NonNullable<ReturnType<typeof useAlerts>['data']>; unclassified: number; wide: boolean; onHelp: () => void;
}) {
  const theme = useAppTheme();
  const a = data.periodActivity, p = data.position;
  const col = (children: ReactNode, key: string, order: number) => <Rise key={key} order={order} style={wide ? { width: '48.8%' } : undefined}>{children}</Rise>;
  let order = 0;
  return (
    <View style={{ gap: space.lg }}>
      {/* KPI panel: one surface, four figures with different weights (not four identical cards). */}
      <Rise order={order++}>
        <View style={[styles.panel, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow, borderColor: theme.colors.outlineVariant, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0 }, elevation[2]]}>
          <View style={styles.row}>
            <Text variant="titleSmall" style={{ flex: 1, color: theme.colors.onSurfaceVariant }}>{t('section_period_summary', { arg1: t(periodLabel[period]) })}</Text>
            <PressableScale onPress={onHelp} scaleTo={0.9} accessibilityLabel={t('metrics_help_title')} hapticOnPress={false}>
              <Icon source="information-outline" size={18} color={theme.colors.onSurfaceVariant} />
            </PressableScale>
          </View>
          <View style={styles.kpiGrid}>
            <Kpi label={t('metric_sales_value')} value={a.salesValue} icon="trending-up" color={theme.ext.chart[0]} big
              onPress={() => router.push('/sales')} />
            {fin ? <Kpi label={t('metric_purchases')} value={a.purchasesValue} icon="cart-outline" color={theme.ext.chart[1]} big onPress={() => router.push('/purchases')} />
              : <Kpi label={t('metric_cash_received')} value={a.cashReceived} icon="cash-check" color={theme.ext.success} big />}
          </View>
          <View style={[styles.hair, { backgroundColor: theme.colors.outlineVariant }]} />
          <View style={styles.kpiGrid}>
            {fin ? <Kpi label={t('metric_expenses')} value={a.expenses} icon="trending-down" color={theme.ext.chart[2]} onPress={() => router.push('/expenses')} />
              : <Kpi label={t('metric_transactions')} value={a.transactionCount} icon="swap-horizontal" color={theme.ext.chart[3]} count />}
            {fin ? <Kpi label={t('metric_outstanding')} value={p.receivables} icon="account-clock-outline" color={theme.colors.error}
              caption={t('label_payable_caption', { arg1: formatCompact(p.payables) })} onPress={() => router.push({ pathname: '/report', params: { type: 'customer_dues' } })} />
              : <Kpi label={t('label_received_today')} value={data.todayActivity.cashReceived} icon="calendar-today" color={theme.ext.chart[1]} />}
          </View>
        </View>
      </Rise>

      {!fin ? <Rise order={order++}><InfoCard tone="muted" title={t('metrics_help_title')} body={t('restricted_dashboard_note')} icon="eye-outline" /></Rise> : null}

      {unclassified ? (
        <Rise order={order++}>
          <InfoCard title={t('classify_title')} body={t('classify_prompt', { arg1: unclassified })} icon="call-split">
            <Button mode="text" compact onPress={() => router.push('/classify')}>{t('action_review')}</Button>
          </InfoCard>
        </Rise>
      ) : null}
      {can(biz.role, 'manage_opening_balances') && !data.hasOpeningBalance && biz.both ? (
        <Rise order={order++}>
          <InfoCard title={t('opening_prompt_title')} body={t('opening_prompt_body')} icon="piggy-bank-outline">
            <Button mode="text" compact onPress={() => router.push('/opening-balances')}>{t('qa_opening_balance')}</Button>
          </InfoCard>
        </Rise>
      ) : null}

      {alerts.length ? <Rise order={order++}><Notifications alerts={alerts} t={t} lang={lang} /></Rise> : null}

      <Rise order={order++}><QuickActions data={data} biz={biz} t={t} /></Rise>

      <View style={wide ? { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg } : { gap: space.lg }}>
        {fin ? col(<Analytics data={data} period={period} lang={lang} t={t} />, 'an', order++) : null}
        {fin ? col(<Monthly data={data} lang={lang} t={t} />, 'mo', order++) : null}
        {fin && data.comparison ? col(<Compare data={data} t={t} />, 'cmp', order++) : null}
        {biz.can('view_inventory') ? col(<Inventory data={data} fin={fin} t={t} biz={biz} alerts={alerts} />, 'inv', order++) : null}
        {fin ? col(<Money data={data} t={t} division={biz.division} />, 'money', order++) : null}
      </View>

      <Rise order={order++}>
        <Panel title={t('section_recent')} right={fin ? <SeeAll label={t('daybook_title')} onPress={() => router.push('/daybook')} /> : undefined} flush>
          {data.recent.length === 0 ? <EmptyState title={t('empty_recent_title')} body={t('empty_recent_body')} icon="receipt-text-outline" /> : data.recent.map((e, i) => (
            <FadeInItem key={e.id} index={i}>
              {i > 0 ? <View style={[styles.hair, { marginLeft: 68, backgroundColor: theme.colors.outlineVariant }]} /> : null}
              <ListRow icon={entryIcon(e.type)} iconTone={entryTone(e.type)} title={t(`entry_${e.type}`)}
                subtitle={`${formatDay(e.date, lang)}${e.isReversed ? ` · ${t('reversed_label')}` : ''}`}
                right={formatINR(e.amount)} strike={e.isReversed} onPress={() => router.push({ pathname: '/entry/[id]', params: { id: e.id } })}
                below={!biz.division ? <DivisionChip division={e.division} /> : undefined} />
            </FadeInItem>
          ))}
        </Panel>
      </Rise>
    </View>
  );
}

function Kpi({ label, value, icon, color, big, caption, count, onPress }: {
  label: string; value: number; icon: string; color: string; big?: boolean; caption?: string; count?: boolean; onPress?: () => void;
}) {
  const theme = useAppTheme();
  const body = (
    <View style={{ paddingVertical: space.sm }}>
      <View style={styles.row}>
        <View style={[styles.kpiIcon, { backgroundColor: color + '1C' }]}><Icon source={icon} size={15} color={color} /></View>
        <Text variant="labelMedium" numberOfLines={1} style={{ flex: 1, color: theme.colors.onSurfaceVariant, marginLeft: space.sm }}>{label}</Text>
      </View>
      <CountUp value={value} format={count ? (v) => String(Math.round(v)) : fmt} variant={big ? 'headlineSmall' : 'titleLarge'}
        style={{ marginTop: space.sm, color: theme.colors.onSurface, fontWeight: big ? '800' : '700' }} />
      {caption ? <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{caption}</Text> : null}
    </View>
  );
  return <View style={{ flex: 1 }}>{onPress ? <PressableScale onPress={onPress} scaleTo={0.97} hapticOnPress={false}>{body}</PressableScale> : body}</View>;
}

function Panel({ title, caption, right, children, flush }: { title: string; caption?: string; right?: ReactNode; children: ReactNode; flush?: boolean }) {
  const theme = useAppTheme();
  return (
    <View style={[styles.panel, { padding: flush ? 0 : space.lg, backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow, borderColor: theme.colors.outlineVariant, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0 }, elevation[1]]}>
      <View style={[styles.row, { marginBottom: space.md, padding: flush ? space.lg : 0, paddingBottom: 0 }]}>
        <View style={{ flex: 1 }}>
          <Text variant="titleMedium" style={{ fontWeight: '800', letterSpacing: -0.2 }}>{title}</Text>
          {caption ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{caption}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

function SeeAll({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useAppTheme();
  return (
    <PressableScale onPress={onPress} scaleTo={0.94} hapticOnPress={false} style={{ flexShrink: 0, marginLeft: space.sm }} accessibilityLabel={label}>
      <View style={[styles.seeAll, { backgroundColor: theme.ext.infoContainer }]}>
        <Text variant="labelMedium" numberOfLines={1} style={{ color: theme.colors.secondary, fontWeight: '700', paddingRight: 2 }}>{label}</Text>
        <Icon source="chevron-right" size={16} color={theme.colors.secondary} />
      </View>
    </PressableScale>
  );
}

/** Important business notifications: the most urgent alerts as tappable rows. */
function Notifications({ alerts, t, lang }: { alerts: NonNullable<ReturnType<typeof useAlerts>['data']>; t: TFunction; lang: string }) {
  const theme = useAppTheme();
  const critical = alerts.filter((a) => a.severity === 'critical').length;
  return (
    <Panel title={t('section_attention')} caption={critical ? t('attention_critical', { arg1: critical }) : undefined}
      right={<SeeAll label={t('action_see_all', { arg1: alerts.length })} onPress={() => router.push('/alerts')} />}>
      <View style={{ gap: space.sm }}>
        {alerts.slice(0, 3).map((al) => {
          const c = al.severity === 'critical' ? theme.colors.error : al.severity === 'warning' ? theme.ext.warning : theme.colors.secondary;
          return (
            <PressableScale key={`${al.kind}-${al.targetId}`} onPress={() => router.push(alertTarget(al))} scaleTo={0.98} hapticOnPress={false}
              style={[styles.alertRow, { backgroundColor: c + '12' }]}>
              <View style={[styles.alertBar, { backgroundColor: c }]} />
              <Icon source={al.kind.includes('stock') ? 'package-variant' : al.kind.includes('delivery') ? 'truck-alert-outline' : 'account-clock-outline'} size={18} color={c} />
              <Text variant="bodyMedium" numberOfLines={2} style={{ flex: 1, marginLeft: space.sm, color: theme.colors.onSurface }}>
                {alertText(al, t, formatINR, (d) => formatDay(d, lang))}
              </Text>
              <Icon source="chevron-right" size={18} color={theme.colors.outline} />
            </PressableScale>
          );
        })}
      </View>
    </Panel>
  );
}

function QuickActions({ data, biz, t }: { data: DashboardData; biz: ReturnType<typeof useBiz>; t: TFunction }) {
  const theme = useAppTheme();
  const items = quickActions(biz.role, biz, data, t).slice(0, 8);
  const tints = theme.ext.chart;
  return (
    <View>
      <Text variant="titleMedium" style={{ fontWeight: '800', marginBottom: space.sm, letterSpacing: -0.2 }}>{t('section_quick_actions')}</Text>
      <View style={styles.qaGrid}>
        {items.map((q, i) => (
          <PressableScale key={q.key} onPress={q.onPress} scaleTo={0.92} style={styles.qa} accessibilityLabel={q.label}>
            <View style={[styles.qaIcon, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow }, elevation[1]]}>
              <Icon source={q.icon} size={22} color={tints[i % tints.length]} />
            </View>
            <Text variant="labelMedium" numberOfLines={2} style={{ textAlign: 'center', marginTop: 6, color: theme.colors.onSurface, fontWeight: '600' }}>{q.label}</Text>
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

/** Revenue vs expenses over the selected period (line draws in). */
function Analytics({ data, period, lang, t }: { data: DashboardData; period: DashboardPeriod; lang: string; t: TFunction }) {
  const theme = useAppTheme();
  const empty = data.trend.every((x) => x.revenue <= 0 && x.expenses <= 0);
  const rev = data.trend.reduce((s, x) => s + Math.max(0, x.revenue), 0);
  const exp = data.trend.reduce((s, x) => s + Math.max(0, x.expenses), 0);
  return (
    <Panel title={t('section_analytics')} caption={t('analytics_caption', { arg1: t(periodLabel[period]) })}>
      <Legend items={[{ label: t('chart_legend_revenue'), color: theme.ext.chart[0], value: formatCompact(rev) }, { label: t('chart_legend_expenses'), color: theme.ext.chart[2], value: formatCompact(exp) }]} />
      {empty ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.md }}>{t('chart_empty')}</Text> : null}
      <AreaChart style={{ marginTop: space.md }} labels={data.trend.map((x) => trendLabel(period, x.date, lang))} formatAxis={formatCompact}
        description={t('chart_description', { arg1: t(periodLabel[period]) })}
        series={[
          { key: 'rev', label: t('chart_legend_revenue'), color: theme.ext.chart[0], values: data.trend.map((x) => Math.max(0, x.revenue)) },
          { key: 'exp', label: t('chart_legend_expenses'), color: theme.ext.chart[2], values: data.trend.map((x) => Math.max(0, x.expenses)) },
        ]} />
    </Panel>
  );
}

/** Sales vs purchases, last 6 calendar months (current month highlighted). */
function Monthly({ data, lang, t }: { data: DashboardData; lang: string; t: TFunction }) {
  const theme = useAppTheme();
  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const m = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
  const cur = data.monthly[data.monthly.length - 1];
  return (
    <Panel title={t('section_monthly')} caption={t('monthly_caption')}>
      <View style={[styles.row, { gap: space.xl, marginBottom: space.md }]}>
        <View>
          <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t('label_this_month_sales')}</Text>
          <Text variant="titleLarge" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{formatCompact(cur?.sales ?? 0)}</Text>
        </View>
        <View>
          <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t('label_this_month_purchases')}</Text>
          <Text variant="titleLarge" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{formatCompact(cur?.purchases ?? 0)}</Text>
        </View>
      </View>
      <BarChart highlightLast groups={data.monthly.map((x) => m.format(toUtcDate(x.start)))} description={t('monthly_caption')}
        series={[
          { key: 's', label: t('metric_sales_value'), color: theme.ext.chart[0], values: data.monthly.map((x) => Math.max(0, x.sales)) },
          { key: 'p', label: t('metric_purchases'), color: theme.ext.chart[1], values: data.monthly.map((x) => Math.max(0, x.purchases)) },
        ]} />
      <View style={{ marginTop: space.md }}>
        <Legend items={[{ label: t('metric_sales_value'), color: theme.ext.chart[0] }, { label: t('metric_purchases'), color: theme.ext.chart[1] }]} />
      </View>
    </Panel>
  );
}

/** New vs Old furniture (Combined view): figures side by side with proportion bars. */
function Compare({ data, t }: { data: DashboardData; t: TFunction }) {
  const theme = useAppTheme();
  const c = data.comparison!;
  const rows: { label: string; key: keyof typeof c.NEW }[] = [
    { label: t('metric_sales_value'), key: 'sales' }, { label: t('metric_net_profit'), key: 'netProfit' },
    { label: t('metric_inventory_value'), key: 'stockValue' }, { label: t('metric_receivables'), key: 'receivables' },
  ];
  return (
    <Panel title={t('section_compare')} caption={t('compare_caption')}>
      <View style={[styles.row, { marginBottom: space.md }]}>
        {(['NEW', 'OLD'] as const).map((d) => (
          <View key={d} style={[styles.divHead, { backgroundColor: theme.ext.division[d] + '14' }]}>
            <Icon source={d === 'NEW' ? 'sofa-outline' : 'history'} size={16} color={theme.ext.division[d]} />
            <Text variant="labelLarge" style={{ color: theme.ext.division[d], marginLeft: 6, fontWeight: '700' }}>{t(`division_${d}`)}</Text>
          </View>
        ))}
      </View>
      {rows.map((r) => (
        <View key={r.key} style={{ marginBottom: space.md }}>
          <View style={styles.row}>
            <Text variant="bodySmall" style={{ flex: 1, color: theme.colors.onSurfaceVariant }}>{r.label}</Text>
            <Text variant="labelLarge" style={{ color: theme.ext.division.NEW, fontVariant: ['tabular-nums'], fontWeight: '700' }}>{formatCompact(c.NEW[r.key])}</Text>
            <Text variant="labelLarge" style={{ color: theme.colors.outline }}>{'  /  '}</Text>
            <Text variant="labelLarge" style={{ color: theme.ext.division.OLD, fontVariant: ['tabular-nums'], fontWeight: '700' }}>{formatCompact(c.OLD[r.key])}</Text>
          </View>
          <View style={{ marginTop: 6 }}>
            <SplitMeter height={8} parts={[{ key: 'n', value: c.NEW[r.key], color: theme.ext.division.NEW }, { key: 'o', value: c.OLD[r.key], color: theme.ext.division.OLD }]} />
          </View>
        </View>
      ))}
    </Panel>
  );
}

/** Inventory overview: stock value split, items and units in stock, and the items running low. */
function Inventory({ data, fin, t, biz, alerts }: { data: DashboardData; fin: boolean; t: TFunction; biz: ReturnType<typeof useBiz>; alerts: NonNullable<ReturnType<typeof useAlerts>['data']> }) {
  const theme = useAppTheme();
  const { data: inv } = useLive(async () => {
    const repo = await getBusinessRepository();
    const [products, stock] = await Promise.all([repo.listRecords(biz.bid, 'product', { activeOnly: true, division: biz.division }), repo.stockMap(biz.bid)]);
    let items = 0, units = 0, low = 0;
    const byOwnership = { new: 0, second_hand: 0, consignment: 0 };
    for (const p of products) {
      const q = stock.get(p.id) ?? 0;
      if (q > 0) { items++; units += q; byOwnership[p.data.ownership as keyof typeof byOwnership] += q; }
      if (p.data.ownership === 'new' && q <= (p.data.lowStock ?? biz.business.lowStockThreshold)) low++;
    }
    return { items, units, low, byOwnership };
  }, [biz.bid, biz.division]);
  const lows = alerts.filter((a) => a.kind === 'low_stock' || a.kind === 'out_of_stock').slice(0, 3);
  const c = data.comparison;
  const slices = c && fin
    ? [{ key: 'n', label: t('division_NEW'), value: c.NEW.stockValue, color: theme.ext.division.NEW }, { key: 'o', label: t('division_OLD'), value: c.OLD.stockValue, color: theme.ext.division.OLD }]
    : inv ? [
      { key: 'new', label: t('ownership_new'), value: inv.byOwnership.new, color: theme.ext.chart[0] },
      { key: 'sh', label: t('ownership_second_hand'), value: inv.byOwnership.second_hand, color: theme.ext.division.OLD },
      { key: 'con', label: t('ownership_consignment'), value: inv.byOwnership.consignment, color: theme.ext.chart[1] },
    ] : [];
  return (
    <Panel title={t('section_inventory')} right={<SeeAll label={t('nav_stock')} onPress={() => router.push('/inventory')} />}>
      <View style={styles.row}>
        <DonutChart slices={slices} size={124} thickness={14} description={t('section_inventory')}
          center={<View style={{ alignItems: 'center' }}>
            <Text variant="titleMedium" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{fin ? formatCompact(data.position.inventoryValue) : String(inv?.units ?? 0)}</Text>
            <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{fin ? t('label_stock_value') : t('metric_units_in_stock')}</Text>
          </View>} />
        <View style={{ flex: 1, marginLeft: space.lg, gap: space.md }}>
          <Stat label={t('metric_items_in_stock')} value={String(inv?.items ?? '—')} />
          <Stat label={t('metric_units_in_stock')} value={String(inv?.units ?? '—')} />
          <Stat label={t('metric_low_stock_items')} value={String(inv?.low ?? '—')} tone={inv?.low ? theme.ext.warning : undefined} />
        </View>
      </View>
      <View style={{ marginTop: space.md }}><Legend items={slices.map((s) => ({ label: s.label, color: s.color }))} /></View>
      {lows.length ? (
        <View style={{ marginTop: space.lg, gap: space.md }}>
          <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant }}>{t('section_low_stock')}</Text>
          {lows.map((l) => (
            <PressableScale key={l.targetId} onPress={() => router.push(alertTarget(l))} scaleTo={0.98} hapticOnPress={false}>
              <View style={styles.row}>
                <Text variant="bodyMedium" numberOfLines={1} style={{ flex: 1 }}>{l.name}</Text>
                <Text variant="labelLarge" style={{ color: (l.qty ?? 0) <= 0 ? theme.colors.error : theme.ext.warning, fontWeight: '700' }}>
                  {(l.qty ?? 0) <= 0 ? t('status_out_of_stock') : t('label_in_stock', { arg1: l.qty })}
                </Text>
              </View>
              <Meter style={{ marginTop: 6 }} height={6} value={Math.max(0, l.qty ?? 0)} max={Math.max(biz.business.lowStockThreshold, 1) * 2}
                color={(l.qty ?? 0) <= 0 ? theme.colors.error : theme.ext.warning} />
            </PressableScale>
          ))}
        </View>
      ) : null}
    </Panel>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  const theme = useAppTheme();
  return (
    <View>
      <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{label}</Text>
      <Text variant="titleMedium" style={{ fontWeight: '800', color: tone ?? theme.colors.onSurface, fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}

/** Where the money is (cash / bank / UPI as shares) and who owes whom. */
function Money({ data, t, division }: { data: DashboardData; t: TFunction; division: string | null }) {
  const theme = useAppTheme();
  const p = data.position;
  const total = Math.max(1, Math.max(0, p.cash) + Math.max(0, p.bank) + Math.max(0, p.upi));
  const rows = [
    { key: 'cash', icon: 'cash', label: t('metric_cash'), value: p.cash, color: theme.ext.success, account: 'CASH' },
    { key: 'bank', icon: 'bank-outline', label: t('metric_bank'), value: p.bank, color: theme.ext.chart[0], account: 'BANK' },
    { key: 'upi', icon: 'cellphone', label: t('metric_upi'), value: p.upi, color: theme.ext.chart[4], account: 'UPI' },
  ];
  return (
    <Panel title={t('section_balances')} caption={division ? t('division_money_note') : undefined}>
      <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t('metric_total_money')}</Text>
      <CountUp value={p.totalMoney} format={fmt} variant="headlineSmall" style={{ fontWeight: '800', color: p.totalMoney < 0 ? theme.colors.error : theme.colors.onSurface }} />
      <View style={{ marginTop: space.md }}>
        <SplitMeter height={10} parts={rows.map((r) => ({ key: r.key, value: Math.max(0, r.value), color: r.color }))} />
      </View>
      <View style={{ marginTop: space.md, gap: 2 }}>
        {rows.map((r) => (
          <PressableScale key={r.key} onPress={() => router.push({ pathname: '/account-book', params: { account: r.account } })} scaleTo={0.98} hapticOnPress={false}>
            <View style={[styles.row, { paddingVertical: 7 }]}>
              <View style={[styles.dot, { backgroundColor: r.color }]} />
              <Text variant="bodyMedium" style={{ flex: 1, marginLeft: space.sm }}>{r.label}</Text>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginRight: space.md }}>{Math.round((Math.max(0, r.value) / total) * 100)}%</Text>
              <Text variant="titleSmall" style={{ fontWeight: '700', fontVariant: ['tabular-nums'], color: r.value < 0 ? theme.colors.error : theme.colors.onSurface }}>{formatINR(r.value)}</Text>
            </View>
          </PressableScale>
        ))}
      </View>
      <View style={[styles.hair, { backgroundColor: theme.colors.outlineVariant, marginVertical: space.md }]} />
      <View style={[styles.row, { gap: space.md }]}>
        <Owe label={t('metric_receivables')} value={p.receivables} color={theme.ext.success} icon="arrow-bottom-left" onPress={() => router.push({ pathname: '/report', params: { type: 'customer_dues' } })} />
        <Owe label={t('metric_payables')} value={p.payables} color={theme.colors.error} icon="arrow-top-right" onPress={() => router.push({ pathname: '/report', params: { type: 'supplier_dues' } })} />
      </View>
      {p.ownerPayable || p.gstPayable ? (
        <View style={[styles.row, { gap: space.md, marginTop: space.md }]}>
          {p.ownerPayable ? <Owe label={t('metric_owner_payable')} value={p.ownerPayable} color={theme.ext.warning} icon="handshake-outline" /> : null}
          {p.gstPayable ? <Owe label={t('metric_gst_payable')} value={p.gstPayable} color={theme.ext.chart[3]} icon="file-percent-outline" /> : null}
        </View>
      ) : null}
    </Panel>
  );
}

function Owe({ label, value, color, icon, onPress }: { label: string; value: Paise; color: string; icon: string; onPress?: () => void }) {
  const theme = useAppTheme();
  const body = (
    <View style={[styles.owe, { backgroundColor: color + '12' }]}>
      <View style={styles.row}>
        <Icon source={icon} size={15} color={color} />
        <Text variant="labelMedium" numberOfLines={1} style={{ marginLeft: 4, color: theme.colors.onSurfaceVariant, flex: 1 }}>{label}</Text>
      </View>
      <Text variant="titleMedium" numberOfLines={1} adjustsFontSizeToFit style={{ fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] }}>{formatINR(value)}</Text>
    </View>
  );
  return <View style={{ flex: 1 }}>{onPress ? <PressableScale onPress={onPress} scaleTo={0.97} hapticOnPress={false}>{body}</PressableScale> : body}</View>;
}

function quickActions(role: ReturnType<typeof useBiz>['role'], biz: ReturnType<typeof useBiz>, data: DashboardData, t: TFunction) {
  const go = (pathname: string, params?: Record<string, string>) => () => router.push({ pathname: pathname as never, params });
  const old = biz.view === 'OLD', neu = biz.view === 'NEW';
  return [
    { key: 'sale', show: can(role, 'manage_sales'), icon: 'point-of-sale', label: t('qa_new_sale'), onPress: go('/pos') },
    { key: 'recv', show: can(role, 'receive_payments'), icon: 'cash-plus', label: t('qa_receive'), onPress: go('/payment', { mode: 'receive' }) },
    { key: 'pur', show: can(role, 'manage_purchases') && !old, icon: 'cart-arrow-down', label: t('qa_purchase'), onPress: go('/purchase-new') },
    { key: 'used', show: can(role, 'manage_purchases') && !neu && biz.allowed.includes('OLD'), icon: 'recycle', label: t('action_buy_used'), onPress: go('/second-hand-new') },
    { key: 'exp', show: can(role, 'manage_expenses'), icon: 'cash-minus', label: t('qa_expense'), onPress: go('/expense-new') },
    { key: 'prod', show: can(role, 'manage_inventory'), icon: 'sofa-outline', label: t('action_add_product'), onPress: go('/product-edit') },
    { key: 'order', show: can(role, 'manage_orders'), icon: 'truck-delivery-outline', label: t('action_new_order'), onPress: go('/order-edit') },
    { key: 'cons', show: can(role, 'manage_consignment'), icon: 'handshake-outline', label: t('action_accept_consignment'), onPress: go('/consignment-new') },
    { key: 'rep', show: can(role, 'view_reports'), icon: 'chart-box-outline', label: t('reports_title'), onPress: go('/reports') },
    { key: 'open', show: can(role, 'manage_opening_balances') && !data.hasOpeningBalance && biz.both, icon: 'piggy-bank-outline', label: t('qa_opening_balance'), onPress: go('/opening-balances') },
    { key: 'team', show: can(role, 'manage_members'), icon: 'account-group-outline', label: t('nav_team'), onPress: go('/team') },
  ].filter((q) => q.show);
}

const entryIcon = (type: string) => ({
  sale: 'receipt-text-outline', sale_return: 'keyboard-return', purchase: 'cart-arrow-down', second_hand_purchase: 'recycle', refurbishment: 'hammer-wrench',
  expense: 'cash-minus', customer_receipt: 'cash-plus', supplier_payment: 'cash-minus', consignment_payout: 'handshake-outline', transfer: 'bank-transfer',
  reversal: 'undo-variant', opening_balance: 'piggy-bank-outline', capital: 'bank-plus', drawings: 'bank-minus', stock_adjustment: 'tune-vertical', refund: 'cash-refund',
  purchase_return: 'cart-arrow-up',
} as Record<string, string>)[type] ?? 'receipt-text-outline';
const entryTone = (type: string) => (['sale', 'customer_receipt', 'capital'].includes(type) ? 'positive' as const
  : ['expense', 'supplier_payment', 'drawings', 'refund', 'consignment_payout'].includes(type) ? 'negative' as const
    : ['reversal', 'sale_return', 'purchase_return'].includes(type) ? 'warning' as const : 'info' as const);

function trendLabel(period: DashboardPeriod, day: number, lang: string): string {
  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  if (period === 'year') return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(toUtcDate(day));
  if (period === 'month') return String(toParts(day).day);
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(toUtcDate(day));
}

const styles = StyleSheet.create({
  hero: { overflow: 'hidden', borderBottomLeftRadius: 34, borderBottomRightRadius: 34 },
  wrap: { width: '100%', maxWidth: MAX, alignSelf: 'center', paddingHorizontal: space.lg },
  row: { flexDirection: 'row', alignItems: 'center' },
  avatarRing: { borderWidth: 2, borderRadius: 18, padding: 1 },
  heroIcon: { width: 40, height: 40, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center', marginLeft: space.sm },
  badge: { position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  syncPill: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: radius.pill, paddingHorizontal: 12, height: 32, maxWidth: 120 },
  panel: { borderRadius: radius.lg, padding: space.lg },
  kpiGrid: { flexDirection: 'row', gap: space.lg },
  kpiIcon: { width: 26, height: 26, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  hair: { height: StyleSheet.hairlineWidth },
  seeAll: { flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 6, height: 30, borderRadius: radius.pill },
  alertRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.sm, paddingVertical: space.md, paddingRight: space.sm, paddingLeft: space.md, overflow: 'hidden' },
  alertBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
  qaGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.md },
  qa: { width: '25%', alignItems: 'center', paddingHorizontal: 2 },
  qaIcon: { width: 56, height: 56, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  divHead: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 34, borderRadius: radius.sm, marginHorizontal: 3 },
  dot: { width: 10, height: 10, borderRadius: 4 },
  owe: { borderRadius: radius.sm + 2, padding: space.md },
});
