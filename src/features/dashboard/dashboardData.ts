import { type AccountNet, type FinancialPosition, type ProfitAndLoss, position, profitAndLoss } from '@/features/accounting/calculator';
import type { LedgerRepository, RecentEntry } from '@/repositories/ledgerRepository';
import { type DateRange, type EpochDay, dayRange, daysIn, epochDayOf, financialYearRange, lastNDays, monthRange, toParts, weekRange } from '@/utils/dates';
import { sub, add } from '@/utils/money';
import type { Division } from '@/features/accounting/ledger';

export type DashboardPeriod = 'today' | 'week' | 'month' | 'year';
export const PERIODS: DashboardPeriod[] = ['today', 'week', 'month', 'year'];

/** Document-level totals (as on invoices/bills). */
export interface ActivityTotals {
  /** Invoice value of sales incl. consignment goods and tax, minus returns. */
  salesValue: number;
  purchasesValue: number;
  expenses: number;
  /** Money actually received into Cash/Bank/UPI from customers. */
  cashReceived: number;
  transactionCount: number;
}
export interface TrendPoint { date: EpochDay; revenue: number; expenses: number }
/** One calendar month: invoice value of sales and of purchases (incl. used items and repairs). */
export interface MonthPoint { start: EpochDay; sales: number; purchases: number }
export interface DashboardData {
  today: EpochDay;
  todayActivity: ActivityTotals; todayPnl: ProfitAndLoss;
  period: DashboardPeriod; periodRange: DateRange; periodActivity: ActivityTotals; periodPnl: ProfitAndLoss;
  /** Balances as of today. */
  position: FinancialPosition;
  trend: TrendPoint[];
  /** Last 6 calendar months (current month last), independent of the selected period. */
  monthly: MonthPoint[];
  recent: RecentEntry[];
  hasOpeningBalance: boolean;
  /** Which books this is: null = Combined (whole business). */
  division: Division | null;
  /** Combined view only: the period's results of each division side by side. */
  comparison: { NEW: DivisionSummary; OLD: DivisionSummary } | null;
}
export interface DivisionSummary { sales: number; purchases: number; expenses: number; netProfit: number; stockValue: number; receivables: number; payables: number }

export const rangeFor = (p: DashboardPeriod, today: EpochDay): DateRange =>
  p === 'today' ? dayRange(today) : p === 'week' ? weekRange(today) : p === 'month' ? monthRange(today) : financialYearRange(today);
export const trendRangeFor = (p: DashboardPeriod, today: EpochDay): DateRange =>
  p === 'month' ? monthRange(today) : p === 'year' ? financialYearRange(today) : lastNDays(today, 7);

/**
 * Every dashboard figure comes from stored journal entries — nothing is hardcoded. An empty ledger
 * gives zeros. `restrictTo` (staff without financial permission) limits results to their own entries.
 */
export async function loadDashboard(
  repo: LedgerRepository, businessId: string, period: DashboardPeriod, restrictTo: string | null, today: EpochDay, division: Division | null = null,
): Promise<DashboardData> {
  const activity = async (range: DateRange, div: Division | null = division): Promise<[ActivityTotals, ProfitAndLoss]> => {
    const [nets, byType, received, count] = await Promise.all([
      repo.nets(businessId, range, null, restrictTo, div),
      repo.amountByType(businessId, range, restrictTo, div),
      repo.moneyReceived(businessId, range, restrictTo, div),
      repo.entryCount(businessId, range, restrictTo, div),
    ]);
    const pnl = profitAndLoss(nets);
    const a = (t: keyof typeof byType) => byType[t] ?? 0;
    return [{
      salesValue: sub(a('sale'), a('sale_return')),
      purchasesValue: sub(add(add(a('purchase'), a('second_hand_purchase')), a('refurbishment')), a('purchase_return')),
      expenses: pnl.operatingExpenses,
      cashReceived: received,
      transactionCount: count,
    }, pnl];
  };
  const periodRange = rangeFor(period, today);
  const trendRange = trendRangeFor(period, today);
  const months = lastMonths(today, 6);
  const [[todayActivity, todayPnl], [periodActivity, periodPnl], posNets, daily, recent, hasOpeningBalance, monthTypes] = await Promise.all([
    activity(dayRange(today)),
    activity(periodRange),
    repo.nets(businessId, null, today, restrictTo, division),
    repo.dailyNets(businessId, trendRange, restrictTo, division),
    repo.recent(businessId, 10, restrictTo, division),
    repo.hasActiveEntryOfType(businessId, 'opening_balance'),
    Promise.all(months.map((m) => repo.amountByType(businessId, m, restrictTo, division))),
  ]);
  const monthly: MonthPoint[] = months.map((m, i) => {
    const a = (t: string) => (monthTypes[i] as Record<string, number>)[t] ?? 0;
    return { start: m.start, sales: sub(a('sale'), a('sale_return')),
      purchases: sub(add(add(a('purchase'), a('second_hand_purchase')), a('refurbishment')), a('purchase_return')) };
  });
  let comparison: DashboardData['comparison'] = null;
  if (!division) {
    const summary = async (d: Division): Promise<DivisionSummary> => {
      const [[act, pnl], pos] = await Promise.all([activity(periodRange, d), repo.nets(businessId, null, today, restrictTo, d)]);
      const p = position(pos);
      return { sales: act.salesValue, purchases: act.purchasesValue, expenses: pnl.operatingExpenses, netProfit: pnl.netProfit, stockValue: p.inventoryValue,
        receivables: p.receivables, payables: p.payables };
    };
    const [n, o] = await Promise.all([summary('NEW'), summary('OLD')]);
    comparison = { NEW: n, OLD: o };
  }
  return {
    today, todayActivity, todayPnl, period, periodRange, periodActivity, periodPnl,
    position: position(posNets), trend: buildTrend(period, trendRange, daily), monthly, recent, hasOpeningBalance, division, comparison,
  };
}

function buildTrend(period: DashboardPeriod, range: DateRange, daily: Map<EpochDay, AccountNet[]>): TrendPoint[] {
  const point = (date: EpochDay, nets: AccountNet[]) => {
    const p = profitAndLoss(nets);
    return { date, revenue: p.revenue, expenses: p.operatingExpenses };
  };
  if (period !== 'year') return daysIn(range).map((d) => point(d, daily.get(d) ?? []));
  // One bar per month of the financial year.
  const months = new Map<string, { first: EpochDay; nets: AccountNet[] }>();
  for (const d of daysIn(range)) {
    const { year, month } = toParts(d);
    const key = `${year}-${month}`;
    if (!months.has(key)) months.set(key, { first: d, nets: [] });
    months.get(key)!.nets.push(...(daily.get(d) ?? []));
  }
  return [...months.values()].map((m) => point(m.first, m.nets));
}

/** The last `n` calendar months up to today (current month ends today). */
export function lastMonths(today: EpochDay, n: number): DateRange[] {
  const { year, month } = toParts(today);
  const out: DateRange[] = [];
  for (let k = n - 1; k >= 0; k--) {
    const idx = year * 12 + (month - 1) - k;
    const r = monthRange(epochDayOf(Math.floor(idx / 12), (idx % 12) + 1, 1));
    out.push({ start: r.start, end: Math.min(r.end, today) });
  }
  return out;
}
