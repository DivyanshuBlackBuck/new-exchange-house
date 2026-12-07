import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Appbar, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Card, ChipTabs, ListRow, NoAccess, RangeFilter, Screen, rangeOf, useFmt, type RangePreset } from '@/components/kit';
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
import { space, useAppTheme } from '@/theme/theme';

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

export function ReportsScreen() {
  const { t } = useTranslation();
  const biz = useBiz();
  if (!biz.can('view_reports')) return <NoAccess />;
  return (
    <Screen title={t('reports_title')}>
      <Card flush>
        {REPORTS.map((r) => (
          <ListRow key={r.type} icon={r.icon} title={t(`report_${r.type}`)} subtitle={t(`report_${r.type}_sub`)} onPress={() => router.push({ pathname: '/report', params: { type: r.type } })} />
        ))}
      </Card>
    </Screen>
  );
}

interface Table { columns: { label: string; right?: boolean }[]; rows: string[][]; totals: string[] | null; csv: (string | number)[][]; note?: string }

export function ReportScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const biz = useBiz();
  const cat = useCategoryName();
  const { type } = useLocalSearchParams<{ type: ReportType }>();
  const meta = REPORTS.find((r) => r.type === type) ?? REPORTS[0];
  const [preset, setPreset] = useState<RangePreset>('month');
  const [range, setRange] = useState<DateRange>(rangeOf('month'));
  const [group, setGroup] = useState<GroupBy>('day');
  const allowed = type === 'stock' ? biz.can('view_inventory') : biz.can('view_reports');
  const { data } = useLive(async (): Promise<Table> => {
    const repo = await getBusinessRepository();
    const m = (p: number) => f.money(p);
    const c = csvMoney;
    switch (type) {
      case 'sales': {
        const r = await salesReport(repo, biz.bid, range, group);
        const cols = [t('label_period'), t('label_invoices'), t('field_discount'), t('label_taxable'), t('field_gst'), t('label_returns'), t('label_total')];
        return {
          columns: cols.map((label, i) => ({ label, right: i > 0 })),
          rows: r.rows.map((x) => [x.period, String(x.invoices), m(x.discount), m(x.net), m(x.tax), m(x.returns), m(x.total)]),
          totals: [t('label_total'), String(r.totals.invoices), m(r.totals.discount), m(r.totals.net), m(r.totals.tax), m(r.totals.returns), m(r.totals.total)],
          csv: [cols, ...r.rows.map((x) => [x.period, x.invoices, c(x.discount), c(x.net), c(x.tax), c(x.returns), c(x.total)])],
          note: t('report_sales_note'),
        };
      }
      case 'items': {
        const r = await itemSales(repo, biz.bid, range);
        const cols = [t('field_item'), t('field_qty'), t('field_amount')];
        return { columns: cols.map((label, i) => ({ label, right: i > 0 })), rows: r.map((x) => [x.name, String(x.qty), m(x.amount)]), totals: null,
          csv: [cols, ...r.map((x) => [x.name, x.qty, c(x.amount)])] };
      }
      case 'purchases': {
        const r = await purchaseReport(repo, biz.bid, range, group);
        const cols = [t('label_period'), t('label_bills'), t('label_goods'), t('field_extra_costs'), t('field_gst'), t('ownership_second_hand'), t('label_returns'), t('label_total')];
        return {
          columns: cols.map((label, i) => ({ label, right: i > 0 })),
          rows: r.rows.map((x) => [x.period, String(x.bills), m(x.goods), m(x.extra), m(x.tax), m(x.secondHand), m(x.returns), m(x.total)]),
          totals: [t('label_total'), String(r.totals.bills), m(r.totals.goods), m(r.totals.extra), m(r.totals.tax), m(r.totals.secondHand), m(r.totals.returns), m(r.totals.total)],
          csv: [cols, ...r.rows.map((x) => [x.period, x.bills, c(x.goods), c(x.extra), c(x.tax), c(x.secondHand), c(x.returns), c(x.total)])],
        };
      }
      case 'expenses': {
        const r = await expenseReport(repo, biz.bid, range);
        const cols = [t('field_category'), t('field_amount')];
        return { columns: [{ label: cols[0] }, { label: cols[1], right: true }], rows: r.rows.map((x) => [cat(x.category), m(x.amount)]), totals: [t('label_total'), m(r.total)],
          csv: [cols, ...r.rows.map((x) => [cat(x.category), c(x.amount)])] };
      }
      case 'profit': {
        const daily = await (await getLedgerRepository()).dailyNets(biz.bid, range, null);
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
        };
      }
      case 'stock': {
        const r = await stockReport(repo, biz.bid, biz.business.lowStockThreshold);
        const costs = biz.can('view_costs');
        const rows = r.rows.filter((x) => x.active && (x.qty !== 0 || x.low));
        const cols = [t('field_item'), t('field_sku'), t('field_qty'), ...(costs ? [t('field_purchase_price'), t('label_value')] : []), t('field_selling_price')];
        return {
          columns: cols.map((label, i) => ({ label, right: i > 1 })),
          rows: rows.map((x) => [`${x.name}${x.low ? ' ⚠' : ''}`, x.sku, String(x.qty), ...(costs ? [m(x.unitCost), m(x.value)] : []), m(x.price)]),
          totals: [t('label_total'), '', String(r.totalQty), ...(costs ? ['', m(r.totalValue)] : []), m(r.retailValue)],
          csv: [cols, ...rows.map((x) => [x.name, x.sku, x.qty, ...(costs ? [c(x.unitCost), c(x.value)] : []), c(x.price)])],
          note: t('report_stock_note', { arg1: r.lowCount }),
        };
      }
      case 'customer_dues':
      case 'supplier_dues': {
        const r = await partyDues(repo, biz.bid, type === 'customer_dues' ? 'RECEIVABLES' : 'PAYABLES');
        const cols = [t('field_name'), t('field_phone'), t('label_balance')];
        return { columns: [{ label: cols[0] }, { label: cols[1] }, { label: cols[2], right: true }],
          rows: r.rows.map((x) => [x.name, x.phone, m(x.amount)]), totals: [t('label_total'), '', m(r.total)],
          csv: [cols, ...r.rows.map((x) => [x.name, x.phone, c(x.amount)])] };
      }
      case 'consignment_dues': {
        const r = await consignmentDues(repo, biz.bid);
        const cols = [t('party_owner'), t('field_item'), t('label_number'), t('label_shop_commission'), t('label_owner_due')];
        return { columns: cols.map((label, i) => ({ label, right: i > 2 })),
          rows: r.rows.map((x) => [x.owner, x.product, x.number, m(x.commission), m(x.outstanding)]), totals: [t('label_total'), '', '', '', m(r.total)],
          csv: [cols, ...r.rows.map((x) => [x.owner, x.product, x.number, c(x.commission), c(x.outstanding)])] };
      }
      case 'cash_flow': {
        const r = await cashFlow(repo, biz.bid, range);
        const cols = [t('label_type'), t('label_in'), t('label_out')];
        return { columns: [{ label: cols[0] }, { label: cols[1], right: true }, { label: cols[2], right: true }],
          rows: r.rows.map((x) => [t(`entry_${x.type}`), m(x.inflow), m(x.outflow)]), totals: [t('label_net', { arg1: m(r.net) }), m(r.inflow), m(r.outflow)],
          csv: [cols, ...r.rows.map((x) => [t(`entry_${x.type}`), c(x.inflow), c(x.outflow)])], note: t('report_cash_flow_note') };
      }
      case 'second_hand': {
        const r = await secondHandReport(repo, biz.bid, range);
        const cols = [t('field_item'), t('field_date'), t('label_total_cost'), t('label_sold_for'), t('label_profit')];
        return { columns: cols.map((label, i) => ({ label, right: i > 1 })),
          rows: r.rows.map((x) => [x.name, f.day(x.boughtOn), m(x.cost), x.soldFor === null ? t('status_unsold') : m(x.soldFor), x.profit === null ? '—' : m(x.profit)]),
          totals: [t('label_total'), '', '', '', m(r.profit)],
          csv: [cols, ...r.rows.map((x) => [x.name, f.day(x.boughtOn), c(x.cost), x.soldFor === null ? '' : c(x.soldFor), x.profit === null ? '' : c(x.profit)])] };
      }
      case 'gst': {
        const r = await gstSummary(repo, biz.bid, range);
        const cols = ['', t('field_amount')];
        const rows = [[t('gst_output'), m(r.output)], [t('gst_input'), m(r.input)], [t('gst_payable'), m(r.payable)]];
        return { columns: [{ label: '' }, { label: cols[1], right: true }], rows, totals: null, csv: [cols, ...rows], note: t('gst_note') };
      }
      default:
        return { columns: [], rows: [], totals: null, csv: [] };
    }
  }, [type, range, group, biz.bid]);
  if (!allowed) return <NoAccess />;
  const title = t(`report_${meta.type}`);
  const subtitle = 'ranged' in meta && meta.ranged ? `${f.day(range.start)} – ${f.day(range.end)}` : t('label_as_of', { arg1: f.day(range.end) });
  return (
    <Screen title={title} actions={data ? <>
      <Appbar.Action icon="file-delimited-outline" onPress={() => shareCsv(`${meta.type}-report`, data.csv)} accessibilityLabel={t('action_export_csv')} />
      <Appbar.Action icon="file-pdf-box" onPress={() => sharePdf(`${meta.type}-report`, reportHtml(biz.business, title, subtitle, data.columns, data.rows, data.totals, t))} accessibilityLabel={t('action_export_pdf')} />
    </> : null}>
      {'ranged' in meta && meta.ranged ? <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); setGroup(p === 'year' ? 'month' : group); }} /> : null}
      {'grouped' in meta && meta.grouped ? (
        <ChipTabs value={group} onChange={setGroup} options={[{ value: 'day', label: t('group_day') }, { value: 'month', label: t('group_month') }, { value: 'year', label: t('group_year') }]} />
      ) : null}
      {!data ? <LoadingView /> : data.rows.length === 0 ? <EmptyState title={t('report_empty')} body="" icon="chart-box-outline" /> : (
        <Card flush>
          <ScrollView horizontal>
            <View style={{ padding: space.md }}>
              <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: theme.colors.outlineVariant, paddingBottom: 4 }}>
                {data.columns.map((col, i) => <Text key={i} variant="labelMedium" style={{ width: i === 0 ? 150 : 105, textAlign: col.right ? 'right' : 'left' }}>{col.label}</Text>)}
              </View>
              {data.rows.map((r, k) => (
                <View key={k} style={{ flexDirection: 'row', paddingVertical: 5, borderBottomWidth: 0.5, borderColor: theme.colors.outlineVariant }}>
                  {r.map((v, i) => <Text key={i} variant="bodySmall" style={{ width: i === 0 ? 150 : 105, textAlign: data.columns[i]?.right ? 'right' : 'left' }} numberOfLines={2}>{v}</Text>)}
                </View>
              ))}
              {data.totals ? (
                <View style={{ flexDirection: 'row', paddingTop: 6 }}>
                  {data.totals.map((v, i) => <Text key={i} variant="labelLarge" style={{ width: i === 0 ? 150 : 105, textAlign: data.columns[i]?.right ? 'right' : 'left' }}>{v}</Text>)}
                </View>
              ) : null}
            </View>
          </ScrollView>
        </Card>
      )}
      {data?.note ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{data.note}</Text> : null}
    </Screen>
  );
}
