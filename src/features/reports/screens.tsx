import { useLocalName } from '@/localization/dynamic';
import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Card, ChipTabs, ListRow, NoAccess, RangeFilter, Screen, rangeOf, useFmt, type RangePreset, DEFAULT_RANGE_PRESET, HeaderButton, Banner, SummaryStrip,
} from '@/components/kit';
import { EmptyState, LoadingView } from '@/components/ui';
import { useBiz } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository, getLedgerRepository } from '@/repositories';
import {
  cashFlow, consignmentDues, expenseReport, gstSummary, itemSales, partyDues, profitReport, purchaseReport, salesReport, secondHandReport, stockReport,
  type GroupBy,
} from './reports';
import { useCategoryName } from '@/features/accounting/screens';
import { reportHtml } from '@/features/print/templates';
import { shareCsv, sharePdf } from '@/services/files';
import { csvMoney } from '@/utils/csv';
import type { DateRange } from '@/utils/dates';
import type { Paise } from '@/utils/money';
import { radius, space, useAppTheme, tracking } from '@/theme/theme';
import { AreaChart, BarChart, DonutChart, Legend, Meter, type Series, type Slice } from '@/components/charts';
import { Rise } from '@/components/motion';
import { formatCompact } from '@/utils/money';

export const REPORTS = [
  { type: 'sales', icon: 'chart-bar', ranged: true, grouped: true },
  { type: 'items', icon: 'trophy-outline', ranged: true },
  { type: 'purchases', icon: 'cart-outline', ranged: true, grouped: true },
  { type: 'expenses', icon: 'cash-minus', ranged: true },
  { type: 'profit', icon: 'chart-line', ranged: true, grouped: true },
  { type: 'stock', icon: 'package-variant-closed' },
  { type: 'customer_dues', icon: 'account-cash-outline' },
  { type: 'supplier_dues', icon: 'truck-outline' },
  { type: 'consignment_dues', icon: 'handshake-outline' },
  { type: 'cash_flow', icon: 'cash-sync', ranged: true },
  { type: 'second_hand', icon: 'recycle', ranged: true },
  { type: 'gst', icon: 'file-percent-outline', ranged: true },
] as const;
export type ReportType = (typeof REPORTS)[number]['type'];

const REPORT_GROUPS = [
  { key: 'sales', title: 'report_group_sales', tone: 'info' as const, types: ['sales', 'items', 'profit'] },
  { key: 'buying', title: 'report_group_buying', tone: 'accent' as const, types: ['purchases', 'second_hand', 'stock'] },
  { key: 'money', title: 'report_group_money', tone: 'warning' as const, types: ['expenses', 'cash_flow', 'gst'] },
  { key: 'parties', title: 'report_group_parties', tone: 'positive' as const, types: ['customer_dues', 'supplier_dues', 'consignment_dues'] },
] as const;

export function ReportsScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const biz = useBiz();
  if (!biz.can('view_reports')) return <NoAccess />;
  return (
    <Screen title={t('reports_title')} subtitle={t('reports_subtitle')}>
      {REPORT_GROUPS.map((g, gi) => (
        <Rise key={g.key} order={gi}>
          <Text variant="titleMedium" style={{ color: theme.colors.onBackground, fontWeight: '800', letterSpacing: tracking(-0.2), marginTop: space.sm, marginBottom: space.sm }}>{t(g.title)}</Text>
          <Card flush>
            {REPORTS.filter((r) => (g.types as readonly string[]).includes(r.type) && (r.type !== 'second_hand' || (biz.allowed.includes('OLD') && biz.division !== 'NEW'))).map((r, i) => (
              <View key={r.type}>
                {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, marginLeft: 68, backgroundColor: theme.colors.outlineVariant }} /> : null}
                <ListRow icon={r.icon} iconTone={g.tone} title={t(`report_${r.type}`)} subtitle={t(`report_${r.type}_sub`)} onPress={() => router.push({ pathname: '/report', params: { type: r.type } })} />
              </View>
            ))}
          </Card>
        </Rise>
      ))}
    </Screen>
  );
}

export type Visual =
  | { kind: 'bars' | 'area'; labels: string[]; series: Series[] }
  | { kind: 'ranked'; items: { label: string; value: number; display: string }[]; color: string }
  | { kind: 'donut'; slices: Slice[]; center: string; caption: string };
interface Table {
  columns: { label: string; right?: boolean }[]; rows: string[][]; totals: string[] | null; csv: (string | number)[][]; note?: string;
  /** Chart drawn above the table (same numbers, never extra data). */
  visual?: Visual;
  /** Headline figures shown in a strip above the chart. */
  highlights?: { label: string; value: string; tone?: 'positive' | 'negative' | 'warning' }[];
}
const PALETTE_SIZE = 5;

export function ReportScreen() {
  const ln = useLocalName();
  const { t } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const biz = useBiz();
  const cat = useCategoryName();
  const { type } = useLocalSearchParams<{ type: ReportType }>();
  const meta = REPORTS.find((r) => r.type === type) ?? REPORTS[0];
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_RANGE_PRESET);
  const [range, setRange] = useState<DateRange>(rangeOf(DEFAULT_RANGE_PRESET));
  const [group, setGroup] = useState<GroupBy>('day');
  const allowed = (type === 'stock' ? biz.can('view_inventory') : biz.can('view_reports')) && (type !== 'second_hand' || (biz.allowed.includes('OLD') && biz.division !== 'NEW'));
  const dv = biz.division;
  const { data } = useLive(async (): Promise<Table> => {
    const repo = await getBusinessRepository();
    const m = (p: number) => f.money(p);
    const c = csvMoney;
    const chart = theme.ext.chart;
    switch (type) {
      case 'sales': {
        const r = await salesReport(repo, biz.bid, range, group, dv);
        const cols = [t('label_period'), t('label_invoices'), t('field_discount'), t('label_taxable'), t('field_gst'), t('label_returns'), t('label_total')];
        return {
          columns: cols.map((label, i) => ({ label, right: i > 0 })),
          rows: r.rows.map((x) => [x.period, String(x.invoices), m(x.discount), m(x.net), m(x.tax), m(x.returns), m(x.total)]),
          totals: [t('label_total'), String(r.totals.invoices), m(r.totals.discount), m(r.totals.net), m(r.totals.tax), m(r.totals.returns), m(r.totals.total)],
          csv: [cols, ...r.rows.map((x) => [x.period, x.invoices, c(x.discount), c(x.net), c(x.tax), c(x.returns), c(x.total)])],
          note: t('report_sales_note'),
          visual: { kind: 'bars', labels: r.rows.map((x) => x.period), series: [{ key: 's', label: t('label_total'), color: chart[0], values: r.rows.map((x) => Math.max(0, x.total)) }] },
          highlights: [{ label: t('label_total'), value: formatCompact(r.totals.total) }, { label: t('label_invoices'), value: String(r.totals.invoices) },
            { label: t('label_avg_invoice'), value: formatCompact(r.totals.invoices ? Math.round(r.totals.total / r.totals.invoices) : 0) }],
        };
      }
      case 'items': {
        const r = await itemSales(repo, biz.bid, range, dv);
        const cols = [t('field_item'), t('field_qty'), t('field_amount')];
        return { columns: cols.map((label, i) => ({ label, right: i > 0 })), rows: r.map((x) => [ln(x.name), String(x.qty), m(x.amount)]), totals: null,
          csv: [cols, ...r.map((x) => [x.name, x.qty, c(x.amount)])],
          visual: { kind: 'ranked', color: chart[0], items: r.slice(0, 6).map((x) => ({ label: ln(x.name), value: x.amount, display: `${formatCompact(x.amount)} · ${x.qty}` })) } };
      }
      case 'purchases': {
        const r = await purchaseReport(repo, biz.bid, range, group, dv);
        // New furniture mode: no second-hand column, series or figure at all.
        const sh = dv !== 'NEW';
        const keep = <T,>(a: T[]) => (sh ? a : a.filter((_, i) => i !== 5));
        const cols = keep([t('label_period'), t('label_bills'), t('label_goods'), t('field_extra_costs'), t('field_gst'), t('ownership_second_hand'), t('label_returns'), t('label_total')]);
        return {
          columns: cols.map((label, i) => ({ label, right: i > 0 })),
          rows: r.rows.map((x) => keep([x.period, String(x.bills), m(x.goods), m(x.extra), m(x.tax), m(x.secondHand), m(x.returns), m(x.total)])),
          totals: keep([t('label_total'), String(r.totals.bills), m(r.totals.goods), m(r.totals.extra), m(r.totals.tax), m(r.totals.secondHand), m(r.totals.returns), m(r.totals.total)]),
          csv: [cols, ...r.rows.map((x) => keep<string | number>([x.period, x.bills, c(x.goods), c(x.extra), c(x.tax), c(x.secondHand), c(x.returns), c(x.total)]))],
          visual: { kind: 'bars', labels: r.rows.map((x) => x.period), series: [
            { key: 'g', label: dv === 'OLD' ? t('label_goods') : t('ownership_new'), color: chart[1], values: r.rows.map((x) => Math.max(0, x.total - x.secondHand)) },
            ...(sh ? [{ key: 'sh', label: t('ownership_second_hand'), color: theme.ext.division.OLD, values: r.rows.map((x) => Math.max(0, x.secondHand)) }] : []),
          ] },
          highlights: [{ label: t('label_total'), value: formatCompact(r.totals.total) }, { label: t('label_bills'), value: String(r.totals.bills) },
            ...(sh ? [{ label: t('ownership_second_hand'), value: formatCompact(r.totals.secondHand) }] : [])],
        };
      }
      case 'expenses': {
        const r = await expenseReport(repo, biz.bid, range, dv);
        const cols = [t('field_category'), t('field_amount')];
        return { columns: [{ label: cols[0] }, { label: cols[1], right: true }], rows: r.rows.map((x) => [cat(x.category), m(x.amount)]), totals: [t('label_total'), m(r.total)],
          csv: [cols, ...r.rows.map((x) => [cat(x.category), c(x.amount)])],
          visual: { kind: 'donut', center: formatCompact(r.total), caption: t('label_total'),
            slices: r.rows.slice(0, PALETTE_SIZE).map((x, i) => ({ key: x.category, label: cat(x.category), value: Math.max(0, x.amount), color: chart[i % chart.length] })) } };
      }
      case 'profit': {
        const daily = await (await getLedgerRepository()).dailyNets(biz.bid, range, null, dv);
        const r = await profitReport(daily, group);
        const cols = [t('label_period'), t('pnl_revenue'), t('pnl_cogs'), t('pnl_gross_profit'), t('pnl_operating_expenses'), t('pnl_net_profit')];
        const tot = r.reduce((a, x) => ({ rev: a.rev + x.pnl.revenue, cogs: a.cogs + x.pnl.costOfGoodsSold, gp: a.gp + x.pnl.grossProfit, exp: a.exp + x.pnl.operatingExpenses, np: a.np + x.pnl.netProfit }),
          { rev: 0, cogs: 0, gp: 0, exp: 0, np: 0 });
        return {
          columns: cols.map((label, i) => ({ label, right: i > 0 })),
          rows: r.map((x) => [x.period, m(x.pnl.revenue), m(x.pnl.costOfGoodsSold), m(x.pnl.grossProfit), m(x.pnl.operatingExpenses), m(x.pnl.netProfit)]),
          totals: [t('label_total'), m(tot.rev), m(tot.cogs), m(tot.gp), m(tot.exp), m(tot.np)],
          csv: [cols, ...r.map((x) => [x.period, c(x.pnl.revenue), c(x.pnl.costOfGoodsSold), c(x.pnl.grossProfit), c(x.pnl.operatingExpenses), c(x.pnl.netProfit)])],
          note: t('pnl_note'),
          visual: { kind: r.length > 1 ? 'area' : 'bars', labels: r.map((x) => x.period), series: [
            { key: 'rev', label: t('pnl_revenue'), color: chart[0], values: r.map((x) => Math.max(0, x.pnl.revenue)) },
            { key: 'gp', label: t('pnl_gross_profit'), color: chart[1], values: r.map((x) => Math.max(0, x.pnl.grossProfit)) },
            { key: 'np', label: t('pnl_net_profit'), color: chart[2], values: r.map((x) => Math.max(0, x.pnl.netProfit)) },
          ] },
          highlights: [{ label: t('pnl_revenue'), value: formatCompact(tot.rev) }, { label: t('pnl_gross_profit'), value: formatCompact(tot.gp) },
            { label: t('pnl_net_profit'), value: formatCompact(tot.np), tone: tot.np < 0 ? 'negative' : 'positive' }],
        };
      }
      case 'stock': {
        const r = await stockReport(repo, biz.bid, biz.business.lowStockThreshold, dv);
        const costs = biz.can('view_costs');
        const rows = r.rows.filter((x) => x.active && (x.qty !== 0 || x.low));
        const cols = [t('field_item'), t('field_sku'), t('field_qty'), ...(costs ? [t('field_purchase_price'), t('label_value')] : []), t('field_selling_price')];
        return {
          columns: cols.map((label, i) => ({ label, right: i > 1 })),
          rows: rows.map((x) => [`${ln(x.name)}${x.low ? ' ⚠' : ''}`, x.sku, String(x.qty), ...(costs ? [m(x.unitCost), m(x.value)] : []), m(x.price)]),
          totals: [t('label_total'), '', String(r.totalQty), ...(costs ? ['', m(r.totalValue)] : []), m(r.retailValue)],
          csv: [cols, ...rows.map((x) => [x.name, x.sku, x.qty, ...(costs ? [c(x.unitCost), c(x.value)] : []), c(x.price)])],
          note: t('report_stock_note', { arg1: r.lowCount }),
          highlights: [{ label: t('metric_units_in_stock'), value: String(r.totalQty) }, ...(costs ? [{ label: t('label_value'), value: formatCompact(r.totalValue) }] : []),
            { label: t('filter_low_stock'), value: String(r.lowCount), tone: r.lowCount ? 'warning' as const : undefined }],
          visual: { kind: 'ranked', color: chart[1], items: [...rows].sort((a, b) => (costs ? b.value - a.value : b.qty - a.qty)).slice(0, 6)
            .map((x) => ({ label: ln(x.name), value: costs ? x.value : x.qty, display: costs ? formatCompact(x.value) : String(x.qty) })) },
        };
      }
      case 'customer_dues':
      case 'supplier_dues': {
        const r = await partyDues(repo, biz.bid, type === 'customer_dues' ? 'RECEIVABLES' : 'PAYABLES', dv);
        const cols = [t('field_name'), t('field_phone'), t('label_balance')];
        return { columns: [{ label: cols[0] }, { label: cols[1] }, { label: cols[2], right: true }],
          rows: r.rows.map((x) => [x.name, x.phone, m(x.amount)]), totals: [t('label_total'), '', m(r.total)],
          csv: [cols, ...r.rows.map((x) => [x.name, x.phone, c(x.amount)])],
          highlights: [{ label: t('label_total'), value: formatCompact(r.total), tone: type === 'customer_dues' ? 'positive' : 'negative' }, { label: t('label_parties'), value: String(r.rows.length) }],
          visual: { kind: 'ranked', color: type === 'customer_dues' ? theme.ext.success : theme.colors.error,
            items: [...r.rows].sort((a, b) => b.amount - a.amount).slice(0, 6).map((x) => ({ label: x.name, value: x.amount, display: formatCompact(x.amount) })) } };
      }
      case 'consignment_dues': {
        const r = await consignmentDues(repo, biz.bid, dv);
        const cols = [t('party_owner'), t('field_item'), t('label_number'), t('label_shop_commission'), t('label_owner_due')];
        return { columns: cols.map((label, i) => ({ label, right: i > 2 })),
          rows: r.rows.map((x) => [x.owner, x.product, x.number, m(x.commission), m(x.outstanding)]), totals: [t('label_total'), '', '', '', m(r.total)],
          csv: [cols, ...r.rows.map((x) => [x.owner, x.product, x.number, c(x.commission), c(x.outstanding)])] };
      }
      case 'cash_flow': {
        const r = await cashFlow(repo, biz.bid, range, null, dv);
        const cols = [t('label_type'), t('label_in'), t('label_out')];
        return { columns: [{ label: cols[0] }, { label: cols[1], right: true }, { label: cols[2], right: true }],
          rows: r.rows.map((x) => [t(`entry_${x.type}`), m(x.inflow), m(x.outflow)]), totals: [t('label_net', { arg1: m(r.net) }), m(r.inflow), m(r.outflow)],
          csv: [cols, ...r.rows.map((x) => [t(`entry_${x.type}`), c(x.inflow), c(x.outflow)])], note: t('report_cash_flow_note'),
          highlights: [{ label: t('label_in'), value: formatCompact(r.inflow), tone: 'positive' }, { label: t('label_out'), value: formatCompact(r.outflow), tone: 'negative' },
            { label: t('label_net_short'), value: formatCompact(r.net), tone: r.net < 0 ? 'negative' : 'positive' }],
          visual: { kind: 'bars', labels: r.rows.slice(0, 6).map((x) => t(`entry_${x.type}`).split(' ')[0]), series: [
            { key: 'in', label: t('label_in'), color: theme.ext.success, values: r.rows.slice(0, 6).map((x) => x.inflow) },
            { key: 'out', label: t('label_out'), color: theme.colors.error, values: r.rows.slice(0, 6).map((x) => x.outflow) },
          ] } };
      }
      case 'second_hand': {
        // Used furniture is the OLD division only. Profit is realised (sold items); the estimated
        // margin of unsold items is shown separately and never added to profit.
        const r = await secondHandReport(repo, biz.bid, range);
        const cols = [t('field_item'), t('field_date'), t('field_purchase_price'), t('label_refurbishment'), t('label_total_cost'), t('label_sold_for'), t('label_profit'), t('label_estimated_margin')];
        const row = (x: (typeof r.rows)[number], fmt: (v: Paise) => string) => [ln(x.name), f.day(x.boughtOn), fmt(x.purchase), fmt(x.refurbishment), fmt(x.cost),
          x.soldFor === null ? t('status_unsold') : fmt(x.soldFor), x.profit === null ? '—' : fmt(x.profit), x.estimatedMargin === null ? '—' : fmt(x.estimatedMargin)];
        return { columns: cols.map((label, i) => ({ label, right: i > 1 })),
          rows: r.rows.map((x) => row(x, m)),
          totals: [t('label_total'), '', '', '', '', '', m(r.profit), m(r.estimatedMargin)],
          csv: [cols, ...r.rows.map((x) => row(x, c))],
          note: t('second_hand_report_note', { arg1: m(r.unsoldValue) }),
          highlights: [{ label: t('label_profit'), value: formatCompact(r.profit), tone: r.profit < 0 ? 'negative' : 'positive' }, { label: t('label_unsold_value'), value: formatCompact(r.unsoldValue) },
            { label: t('label_estimated_margin'), value: formatCompact(r.estimatedMargin) }] };
      }
      case 'gst': {
        const r = await gstSummary(repo, biz.bid, range, dv);
        const cols = ['', t('field_amount')];
        const rows = [[t('gst_output'), m(r.output)], [t('gst_input'), m(r.input)], [t('gst_payable'), m(r.payable)]];
        return { columns: [{ label: '' }, { label: cols[1], right: true }], rows, totals: null, csv: [cols, ...rows], note: t('gst_note'),
          highlights: [{ label: t('gst_output'), value: formatCompact(r.output) }, { label: t('gst_input'), value: formatCompact(r.input) },
            { label: t('gst_payable'), value: formatCompact(r.payable), tone: r.payable > 0 ? 'warning' : undefined }] };
      }
      default:
        return { columns: [], rows: [], totals: null, csv: [] };
    }
  }, [type, range, group, biz.bid, dv, theme]);
  if (!allowed) return <NoAccess />;
  const title = t(`report_${meta.type}`);
  const subtitle = 'ranged' in meta && meta.ranged ? `${f.day(range.start)} – ${f.day(range.end)}` : t('label_as_of', { arg1: f.day(range.end) });
  return (
    <Screen title={title} actions={data ? <>
      <HeaderButton icon="file-delimited-outline" onPress={() => shareCsv(`${meta.type}-report`, data.csv)} label={t('action_export_csv')} />
      <HeaderButton icon="file-pdf-box" onPress={() => sharePdf(`${meta.type}-report`, reportHtml(biz.business, title, subtitle, data.columns, data.rows, data.totals, t))} label={t('action_export_pdf')} />
    </> : null}>
      {'ranged' in meta && meta.ranged ? <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); setGroup(p === 'year' ? 'month' : group); }} /> : null}
      {'grouped' in meta && meta.grouped ? (
        <ChipTabs value={group} onChange={setGroup} options={[{ value: 'day', label: t('group_day') }, { value: 'month', label: t('group_month') }, { value: 'year', label: t('group_year') }]} />
      ) : null}
      {!data ? <LoadingView /> : data.rows.length === 0 ? <EmptyState title={t('report_empty')} body={t('report_empty_body')} icon="chart-box-outline" /> : (
        <>
          {data.highlights?.length ? <Rise order={0}><SummaryStrip items={data.highlights} /></Rise> : null}
          {data.visual ? <Rise order={1}><Card><ReportVisual v={data.visual} title={title} /></Card></Rise> : null}
          <Rise order={2}>
            <Card flush title={t('label_details')}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
                  <View style={{ flexDirection: 'row', paddingVertical: space.sm, paddingHorizontal: space.sm, borderRadius: radius.xs, backgroundColor: theme.colors.surfaceVariant }}>
                    {data.columns.map((col, i) => <Text key={i} variant="labelMedium" style={{ width: i === 0 ? 150 : 105, textAlign: col.right ? 'right' : 'left', color: theme.colors.onSurfaceVariant, fontWeight: '700' }}>{col.label}</Text>)}
                  </View>
                  {data.rows.map((r, k) => (
                    <View key={k} style={{ flexDirection: 'row', paddingVertical: 9, paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }}>
                      {r.map((v, i) => <Text key={i} variant="bodySmall" style={{ width: i === 0 ? 150 : 105, textAlign: data.columns[i]?.right ? 'right' : 'left', fontVariant: ['tabular-nums'], fontWeight: i === 0 ? '600' : '400' }} numberOfLines={2}>{v}</Text>)}
                    </View>
                  ))}
                  {data.totals ? (
                    <View style={{ flexDirection: 'row', paddingTop: space.sm, paddingHorizontal: space.sm }}>
                      {data.totals.map((v, i) => <Text key={i} variant="labelLarge" style={{ width: i === 0 ? 150 : 105, textAlign: data.columns[i]?.right ? 'right' : 'left', fontWeight: '800', fontVariant: ['tabular-nums'] }}>{v}</Text>)}
                    </View>
                  ) : null}
                </View>
              </ScrollView>
            </Card>
          </Rise>
        </>
      )}
      {data?.note ? <Banner icon="information-outline" text={data.note} /> : null}
    </Screen>
  );
}

/** The chart for a report (same figures as the table). */
export function ReportVisual({ v, title }: { v: Visual; title: string }) {
  const theme = useAppTheme();
  if (v.kind === 'bars' || v.kind === 'area') {
    const labels = v.labels.length > 12 ? v.labels.map((l, i) => (i % Math.ceil(v.labels.length / 8) === 0 ? l : '')) : v.labels;
    return (
      <View style={{ gap: space.md }}>
        <Legend items={v.series.map((x) => ({ label: x.label, color: x.color }))} />
        {v.kind === 'area'
          ? <AreaChart series={v.series} labels={labels.map((l) => l.slice(0, 6))} description={title} formatAxis={formatCompact} />
          : <BarChart groups={labels.map((l) => l.slice(0, 6))} series={v.series} description={title} />}
      </View>
    );
  }
  if (v.kind === 'donut') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <DonutChart slices={v.slices} description={title} center={<View style={{ alignItems: 'center' }}>
          <Text variant="titleMedium" style={{ fontWeight: '800' }}>{v.center}</Text>
          <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{v.caption}</Text>
        </View>} />
        <View style={{ flex: 1, marginLeft: space.lg, gap: space.sm }}>
          {v.slices.map((x) => (
            <View key={x.key} style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ width: 8, height: 8, borderRadius: 3, backgroundColor: x.color, marginRight: 8 }} />
              <Text variant="bodySmall" numberOfLines={1} style={{ flex: 1 }}>{x.label}</Text>
              <Text variant="labelLarge" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>{formatCompact(x.value)}</Text>
            </View>
          ))}
        </View>
      </View>
    );
  }
  if (v.kind !== 'ranked') return null;
  const max = Math.max(1, ...v.items.map((x) => x.value));
  return (
    <View style={{ gap: space.md }}>
      {v.items.map((x, i) => (
        <View key={`${x.label}-${i}`}>
          <View style={{ flexDirection: 'row', marginBottom: 6 }}>
            <Text variant="bodySmall" numberOfLines={1} style={{ flex: 1, fontWeight: '600' }}>{i + 1}. {x.label}</Text>
            <Text variant="labelLarge" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>{x.display}</Text>
          </View>
          <Meter height={8} value={Math.max(0, x.value)} max={max} color={v.color} />
        </View>
      ))}
    </View>
  );
}
