import { type AccountNet, type FinancialPosition, type ProfitAndLoss, position, profitAndLoss } from '@/features/accounting/calculator';
import type { LedgerRepository, RecentEntry } from '@/repositories/ledgerRepository';
import { type DateRange, type EpochDay, dayRange, daysIn, financialYearRange, lastNDays, monthRange, toParts, weekRange } from '@/utils/dates';
import { sub, add } from '@/utils/money';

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
export interface DashboardData {
  today: EpochDay;
  todayActivity: ActivityTotals; todayPnl: ProfitAndLoss;
  period: DashboardPeriod; periodRange: DateRange; periodActivity: ActivityTotals; periodPnl: ProfitAndLoss;
  /** Balances as of today. */
  position: FinancialPosition;
  trend: TrendPoint[];
  recent: RecentEntry[];
  hasOpeningBalance: boolean;
}

export const rangeFor = (p: DashboardPeriod, today: EpochDay): DateRange =>
  p === 'today' ? dayRange(today) : p === 'week' ? weekRange(today) : p === 'month' ? monthRange(today) : financialYearRange(today);
export const trendRangeFor = (p: DashboardPeriod, today: EpochDay): DateRange =>
  p === 'month' ? monthRange(today) : p === 'year' ? financialYearRange(today) : lastNDays(today, 7);

/**
 * Every dashboard figure comes from stored journal entries — nothing is hardcoded. An empty ledger
 * gives zeros. `restrictTo` (staff without financial permission) limits results to their own entries.
 */
export async function loadDashboard(
  repo: LedgerRepository, businessId: string, period: DashboardPeriod, restrictTo: string | null, today: EpochDay,
): Promise<DashboardData> {
  const activity = async (range: DateRange): Promise<[ActivityTotals, ProfitAndLoss]> => {
    const [nets, byType, received, count] = await Promise.all([
      repo.nets(businessId, range, null, restrictTo),
      repo.amountByType(businessId, range, restrictTo),
      repo.moneyReceived(businessId, range, restrictTo),
      repo.entryCount(businessId, range, restrictTo),
    ]);
    const pnl = profitAndLoss(nets);
    const a = (t: keyof typeof byType) => byType[t] ?? 0;
    return [{
      salesValue: sub(a('sale'), a('sale_return')),
      purchasesValue: sub(add(a('purchase'), a('second_hand_purchase')), a('purchase_return')),
      expenses: pnl.operatingExpenses,
      cashReceived: received,
      transactionCount: count,
    }, pnl];
  };
  const periodRange = rangeFor(period, today);
  const trendRange = trendRangeFor(period, today);
  const [[todayActivity, todayPnl], [periodActivity, periodPnl], posNets, daily, recent, hasOpeningBalance] = await Promise.all([
    activity(dayRange(today)),
    activity(periodRange),
    repo.nets(businessId, null, today, restrictTo),
    repo.dailyNets(businessId, trendRange, restrictTo),
    repo.recent(businessId, 10, restrictTo),
    repo.hasActiveEntryOfType(businessId, 'opening_balance'),
  ]);
  return {
    today, todayActivity, todayPnl, period, periodRange, periodActivity, periodPnl,
    position: position(posNets), trend: buildTrend(period, trendRange, daily), recent, hasOpeningBalance,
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
