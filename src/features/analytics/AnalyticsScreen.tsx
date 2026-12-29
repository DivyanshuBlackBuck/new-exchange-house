import React, { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Rect, Stop } from 'react-native-svg';
import { useTranslation } from 'react-i18next';
import { Banner, Card, ChipTabs, DateField, NoAccess, Screen, SummaryStrip } from '@/components/kit';
import { ErrorBanner, LoadingView } from '@/components/ui';
import { CountUp, Rise } from '@/components/motion';
import { Sparkline } from '@/components/charts';
import { useBiz } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository, getLedgerRepository } from '@/repositories';
import { ReportVisual } from '@/features/reports/screens';
import { useCategoryName } from '@/features/accounting/screens';
import { useLocalName } from '@/localization/dynamic';
import type { TranslationKey } from '@/localization/i18n';
import { type DateRange, dayRange, financialYearRange, formatDay, monthRange, todayEpochDay, weekRange } from '@/utils/dates';
import { formatCompact, formatINR, type Paise } from '@/utils/money';
import { radius, space, useAppTheme, tracking } from '@/theme/theme';
import { ALL_TIME_START, type AnalyticsPeriod, lastMonthRange, loadAnalytics } from './analytics';

const PERIODS: AnalyticsPeriod[] = ['today', 'week', 'month', 'last_month', 'year', 'all', 'custom'];
const periodKey: Record<AnalyticsPeriod, TranslationKey> = {
  today: 'period_today', week: 'period_week', month: 'period_month', last_month: 'period_last_month', year: 'period_year_short', all: 'period_all_time', custom: 'period_custom',
};
const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '—');

/**
 * Business analytics (More → Analytics): profit hero, then sales, purchases, profit & loss,
 * inventory, customers and expenses as separate figure cards, with charts. One period filter drives
 * everything; the app-wide furniture mode decides New / Old / Combined. Real books only.
 */
export function AnalyticsScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const biz = useBiz();
  const ln = useLocalName();
  const catName = useCategoryName();
  const today = todayEpochDay();
  const [period, setPeriod] = useState<AnalyticsPeriod>('today');
  const [custom, setCustom] = useState<DateRange>(dayRange(today));
  const [box, setBox] = useState({ w: 0, h: 0 });
  const range: DateRange = period === 'today' ? dayRange(today) : period === 'week' ? weekRange(today) : period === 'month' ? monthRange(today)
    : period === 'last_month' ? lastMonthRange(today) : period === 'year' ? financialYearRange(today) : period === 'all' ? { start: ALL_TIME_START, end: today } : custom;
  const { data: a, error, reload } = useLive(
    async () => loadAnalytics(await getBusinessRepository(), await getLedgerRepository(), biz.bid, range, biz.division, biz.business.lowStockThreshold),
    [biz.bid, range.start, range.end, biz.division, biz.business.lowStockThreshold],
  );
  if (!biz.can('view_financial_summary')) return <NoAccess />;
  const m = (p: Paise) => formatINR(p);
  const n = (x: number) => String(x);
  const lang = i18n.language;
  const label = (k: string) => {
    if (!a) return k;
    if (a.group === 'year') return k;
    const [y, mo, d] = k.split('-').map(Number);
    if (a.group === 'month') return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { month: 'short' }).format(new Date(Date.UTC(y, mo - 1, 1)));
    return String(d);
  };
  const rangeText = period === 'all' ? t('period_all_time') : `${formatDay(range.start, lang)} – ${formatDay(range.end, lang)}`;
  const chart = theme.ext.chart;
  let order = 0;

  return (
    <Screen title={t('analytics_title')}>
      <ChipTabs value={period} onChange={setPeriod} options={PERIODS.map((p) => ({ value: p, label: t(periodKey[p]) }))} />
      {period === 'custom' ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><DateField label={t('field_from')} value={custom.start} max={custom.end} onChange={(d) => setCustom({ ...custom, start: d })} /></View>
          <View style={{ flex: 1 }}><DateField label={t('field_to')} value={custom.end} min={custom.start} onChange={(d) => setCustom({ ...custom, end: d })} /></View>
        </View>
      ) : null}
      {error ? <ErrorBanner message={t('error_unknown')} onRetry={reload} /> : null}
      {!a ? <LoadingView tiles /> : (
        <>
          {/* ---------- Profit hero ---------- */}
          <Rise order={order++}>
            <View style={[styles.hero, { backgroundColor: theme.ext.hero[0] }]} onLayout={(e) => { const { width, height } = e.nativeEvent.layout; if (width !== box.w || height !== box.h) setBox({ w: width, h: height }); }}>
              {/* Drawn at the card's measured size, so the gradient always covers it edge to edge. */}
              {box.w ? (
                <Svg key={`${box.w}x${box.h}`} width={box.w} height={box.h} style={StyleSheet.absoluteFill} pointerEvents="none">
                  <Defs>
                    <SvgGradient id="ah" x1="0" y1="0" x2="1" y2="1">
                      <Stop offset="0" stopColor={theme.ext.hero[0]} />
                      <Stop offset="0.55" stopColor={theme.ext.hero[1]} />
                      <Stop offset="1" stopColor={theme.ext.hero[2]} />
                    </SvgGradient>
                  </Defs>
                  <Rect x="0" y="0" width={box.w} height={box.h} fill="url(#ah)" />
                  <Circle cx={box.w * 0.95} cy={box.h * 0.12} r="70" fill="rgba(255,255,255,0.07)" />
                  <Circle cx={box.w * 1.02} cy={box.h * 0.95} r="55" fill="rgba(54,198,188,0.14)" />
                </Svg>
              ) : null}
              <Text variant="labelLarge" style={{ color: theme.ext.onHeroMuted }}>{t('analytics_gross_profit')} · {rangeText}</Text>
              <CountUp value={a.pnl.grossProfit} format={m} variant="displaySmall" style={{ color: theme.ext.onHero, fontWeight: '800', marginTop: 4 }} />
              <Text variant="labelMedium" style={{ color: theme.ext.onHeroMuted, marginTop: 2 }}>
                {t('analytics_margin', { arg1: pct(a.pnl.grossProfit, a.pnl.revenue) })}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: space.md }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text variant="bodySmall" style={{ color: theme.ext.onHero }}>{t('analytics_hero_sales', { arg1: formatCompact(a.pnl.revenue) })}</Text>
                  <Text variant="bodySmall" style={{ color: theme.ext.onHero }}>{t('analytics_hero_cogs', { arg1: formatCompact(a.pnl.costOfGoodsSold) })}</Text>
                  <Text variant="bodySmall" style={{ color: theme.ext.onHero, fontWeight: '700' }}>
                    {t(a.pnl.netProfit >= 0 ? 'analytics_hero_net' : 'analytics_hero_loss', { arg1: formatCompact(Math.abs(a.pnl.netProfit)) })}
                  </Text>
                </View>
                {a.trend.length > 1 ? <Sparkline values={a.trend.map((x) => Math.max(0, x.revenue))} color={theme.ext.accent} width={110} height={44} /> : null}
              </View>
            </View>
          </Rise>
          {a.unknownCostUnits ? <Banner icon="alert-outline" tone="warning" text={t('analytics_unknown_cost', { arg1: a.unknownCostUnits })} /> : null}

          {/* ---------- A. Sales ---------- */}
          <Section order={order++} title={t('analytics_sales')}>
            <SummaryStrip items={[
              { label: t('analytics_sales_amount'), value: m(a.sales.amount), icon: 'trending-up' },
              { label: t('analytics_sales_count'), value: n(a.sales.count), icon: 'receipt-text-outline' },
              { label: t('analytics_products_sold'), value: n(a.sales.products), icon: 'sofa-outline' },
              { label: t('analytics_qty_sold'), value: n(a.sales.qty), icon: 'counter' },
              { label: t('analytics_avg_sale'), value: m(a.sales.average), icon: 'scale-balance' },
              { label: t('label_received'), value: m(a.sales.received), tone: 'positive', icon: 'cash-check' },
              { label: t('analytics_pending_customers'), value: m(a.sales.pending), tone: a.sales.pending ? 'warning' : undefined, icon: 'clock-outline' },
            ]} />
          </Section>

          {/* ---------- B. Purchases ---------- */}
          <Section order={order++} title={t('analytics_purchases')}>
            <SummaryStrip items={[
              { label: t('analytics_purchase_amount'), value: m(a.purchases.amount), icon: 'cart-outline' },
              { label: t('analytics_purchase_count'), value: n(a.purchases.count), icon: 'file-document-outline' },
              { label: t('analytics_products_bought'), value: n(a.purchases.products), icon: 'sofa-outline' },
              { label: t('analytics_qty_bought'), value: n(a.purchases.qty), icon: 'counter' },
              { label: t('analytics_supplier_due'), value: m(a.purchases.supplierDue), tone: a.purchases.supplierDue ? 'warning' : undefined, icon: 'truck-outline' },
            ]} />
          </Section>

          {/* ---------- C. Profit & loss ---------- */}
          <Section order={order++} title={t('analytics_pnl')}>
            <SummaryStrip items={[
              { label: t('analytics_revenue'), value: m(a.pnl.revenue), icon: 'cash-plus' },
              { label: t('analytics_cogs'), value: m(a.pnl.costOfGoodsSold), icon: 'package-variant' },
              { label: t('analytics_gross_profit'), value: m(a.pnl.grossProfit), tone: a.pnl.grossProfit >= 0 ? 'positive' : 'negative', icon: 'chart-line' },
              { label: t('analytics_gross_margin'), value: pct(a.pnl.grossProfit, a.pnl.revenue), icon: 'percent-outline' },
              { label: t('analytics_expenses'), value: m(a.pnl.operatingExpenses + a.pnl.stockLoss), icon: 'trending-down' },
              // Delivery charges and other income are part of net profit; shown so the figures add up.
              ...(a.pnl.otherIncome ? [{ label: t('analytics_other_income'), value: m(a.pnl.otherIncome), icon: 'cash-plus' }] : []),
              { label: a.pnl.netProfit >= 0 ? t('analytics_net_profit') : t('analytics_net_loss'), value: m(Math.abs(a.pnl.netProfit)), tone: a.pnl.netProfit >= 0 ? 'positive' : 'negative', icon: 'finance' },
              { label: t('analytics_net_pct'), value: pct(a.pnl.netProfit, a.pnl.revenue), tone: a.pnl.netProfit >= 0 ? 'positive' : 'negative', icon: 'percent-outline' },
            ]} />
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('analytics_pnl_note')}</Text>
          </Section>

          {a.trend.length ? (
            <Section order={order++} title={t('analytics_sales_vs_purchases')}>
              <Card><ReportVisual title={t('analytics_sales_vs_purchases')} v={{ kind: 'bars', labels: a.trend.map((x) => label(x.period)), series: [
                { key: 's', label: t('analytics_sales'), color: chart[0], values: a.trend.map((x) => Math.max(0, x.sales)) },
                { key: 'p', label: t('analytics_purchases'), color: chart[1], values: a.trend.map((x) => Math.max(0, x.purchases)) },
              ] }} /></Card>
            </Section>
          ) : null}
          {a.trend.length ? (
            <Section order={order++} title={t('analytics_profit_trend')}>
              <Card><ReportVisual title={t('analytics_profit_trend')} v={{ kind: 'area', labels: a.trend.map((x) => label(x.period)), series: [
                { key: 'r', label: t('analytics_revenue'), color: chart[0], values: a.trend.map((x) => x.revenue) },
                { key: 'n', label: t('analytics_net_profit'), color: theme.ext.success, values: a.trend.map((x) => x.net) },
                { key: 'e', label: t('analytics_expenses'), color: chart[2], values: a.trend.map((x) => x.expenses) },
              ] }} /></Card>
            </Section>
          ) : null}
          {a.topProducts.length ? (
            <Section order={order++} title={t('analytics_top_products')}>
              <Card><ReportVisual title={t('analytics_top_products')} v={{ kind: 'ranked', color: chart[0], items: a.topProducts.map((x) => ({ label: ln(x.name), value: x.amount, display: `${formatCompact(x.amount)} · ${x.qty}` })) }} /></Card>
            </Section>
          ) : null}

          {/* ---------- D. Inventory ---------- */}
          <Section order={order++} title={t('analytics_inventory')}>
            <SummaryStrip items={[
              { label: t('analytics_total_products'), value: n(a.inventory.products), icon: 'sofa-outline' },
              { label: t('analytics_stock_units'), value: n(a.inventory.qty), icon: 'package-variant-closed' },
              { label: t('analytics_stock_cost'), value: m(a.inventory.costValue), icon: 'cash-lock' },
              { label: t('analytics_stock_retail'), value: m(a.inventory.retailValue), icon: 'tag-outline' },
              { label: t('filter_low_stock'), value: n(a.inventory.low), tone: a.inventory.low ? 'warning' : undefined, icon: 'alert-outline' },
              { label: t('status_out_of_stock'), value: n(a.inventory.out), tone: a.inventory.out ? 'negative' : undefined, icon: 'package-variant-remove' },
            ]} />
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('analytics_investment_note')}</Text>
          </Section>

          {/* ---------- E. Customers ---------- */}
          <Section order={order++} title={t('analytics_customers')}>
            <SummaryStrip items={[
              { label: t('analytics_total_customers'), value: n(a.customers.total), icon: 'account-group-outline' },
              { label: t('analytics_active_customers'), value: n(a.customers.active), icon: 'account-check-outline' },
              { label: t('analytics_customer_outstanding'), value: m(a.customers.outstanding), tone: a.customers.outstanding ? 'warning' : undefined, icon: 'account-clock-outline' },
              { label: t('analytics_top_customer'), value: a.customers.top[0] ? a.customers.top[0].name : '—', icon: 'crown-outline' },
            ]} />
            {a.customers.top.length ? (
              <Card title={t('analytics_top_customers')}>
                <ReportVisual title={t('analytics_top_customers')} v={{ kind: 'ranked', color: chart[3], items: a.customers.top.map((x) => ({ label: x.name, value: x.amount, display: formatCompact(x.amount) })) }} />
              </Card>
            ) : null}
          </Section>

          {/* ---------- F. Expenses ---------- */}
          <Section order={order++} title={t('analytics_expenses')}>
            <SummaryStrip items={[
              { label: t('analytics_total_expenses'), value: m(a.expenses.total), icon: 'trending-down' },
              { label: t('analytics_expense_categories'), value: n(a.expenses.byCategory.length), icon: 'shape-outline' },
              { label: t('analytics_top_expense'), value: a.expenses.byCategory[0] ? catName(a.expenses.byCategory[0].category) : '—', icon: 'arrow-up-bold-circle-outline' },
            ]} />
            {a.expenses.byCategory.length ? (
              <Card title={t('analytics_expense_breakdown')}>
                <ReportVisual title={t('analytics_expense_breakdown')} v={{ kind: 'donut', center: formatCompact(a.expenses.total), caption: t('label_total'),
                  slices: a.expenses.byCategory.slice(0, 6).map((x, i) => ({ key: x.category, label: catName(x.category), value: Math.max(0, x.amount), color: chart[i % chart.length] })) }} />
              </Card>
            ) : null}
            {a.trend.some((x) => x.expenses) ? (
              <Card title={t('analytics_expense_trend')}>
                <ReportVisual title={t('analytics_expense_trend')} v={{ kind: 'bars', labels: a.trend.map((x) => label(x.period)),
                  series: [{ key: 'e', label: t('analytics_expenses'), color: chart[2], values: a.trend.map((x) => Math.max(0, x.expenses)) }] }} />
              </Card>
            ) : null}
          </Section>
        </>
      )}
    </Screen>
  );
}

function Section({ title, order, children }: { title: string; order: number; children: ReactNode }) {
  return (
    <Rise order={order}>
      <View style={{ gap: space.sm }}>
        <Text variant="titleMedium" style={{ fontWeight: '800', letterSpacing: tracking(-0.2), marginTop: space.xs }}>{title}</Text>
        {children}
      </View>
    </Rise>
  );
}

const styles = StyleSheet.create({
  hero: { overflow: 'hidden', borderRadius: radius.lg + 4, padding: space.lg, minHeight: 200 },
});
