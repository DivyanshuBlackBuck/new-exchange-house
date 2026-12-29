import type { Division } from '@/features/accounting/ledger';
import { profitAndLoss, type ProfitAndLoss } from '@/features/accounting/calculator';
import type { BusinessRepository } from '@/repositories/businessRepository';
import type { LedgerRepository } from '@/repositories/ledgerRepository';
import type { BusinessDocument, DocItem, PurchaseBody, SaleBody, SecondHandBody } from '@/features/documents/types';
import { secondHandItems } from '@/features/documents/types';
import { documentDues } from '@/features/workflows/balances';
import { type GroupBy, expenseReport, partyDues, profitReport, purchaseReport, salesReport, stockReport } from '@/features/reports/reports';
import { type DateRange, type EpochDay, epochDayOf, monthRange } from '@/utils/dates';
import { type Paise, add, sub, sumBy } from '@/utils/money';

/**
 * Business analytics — computed only from the books and documents the app already keeps (no copies,
 * nothing invented). Profit uses the ledger: revenue minus the actual cost of the units SOLD (COGS
 * posted with every sale at that product's cost), never "all sales minus all purchases"; unsold
 * stock is not a cost. Shared expenses follow the existing per-division allocation, and Combined
 * mode reads each entry once. Cancelled documents are left out; returns are netted.
 */

export type AnalyticsPeriod = 'today' | 'week' | 'month' | 'last_month' | 'year' | 'all' | 'custom';
/** First day used for "All time". */
export const ALL_TIME_START = epochDayOf(2000, 1, 1);

export function lastMonthRange(today: EpochDay): DateRange {
  const m = monthRange(today);
  return monthRange(m.start - 1);
}

/** Trend charts: by day for short periods, by month for up to ~3 years, else by year. */
export function groupFor(r: DateRange): GroupBy {
  const span = r.end - r.start + 1;
  return span <= 62 ? 'day' : span <= 1100 ? 'month' : 'year';
}

/**
 * What is still unpaid on each invoice right now: a customer's payments settle their invoices
 * oldest first, per division (the rule the invoice screen uses). Walk-in sales are always settled.
 */
export async function invoiceDues(repo: BusinessRepository, bid: string, sales: (BusinessDocument & { voided: boolean })[]): Promise<Map<string, Paise>> {
  const due = new Map<string, Paise>();
  const groups = new Map<string, { partyId: string; division: BusinessDocument['division'] }>();
  for (const d of sales) if (d.docType === 'sale' && d.partyId && !d.voided) groups.set(`${d.partyId}|${d.division}`, { partyId: d.partyId, division: d.division });
  for (const g of groups.values()) {
    const all = (await repo.listDocuments(bid, { types: ['sale'], partyId: g.partyId, division: g.division })).filter((d) => !d.voided);
    const dues = await documentDues(repo, bid, g.partyId, 'RECEIVABLES',
      all.map((d) => ({ id: d.id, day: d.date, createdAtMillis: d.createdAtMillis, amount: (d.body as SaleBody).totalPaise })), g.division);
    for (const x of dues) due.set(x.id, Math.max(0, x.due));
  }
  return due;
}

export interface Analytics {
  range: DateRange;
  group: GroupBy;
  pnl: ProfitAndLoss;
  /** Sold units whose purchase cost was not recorded (their profit is overstated). */
  unknownCostUnits: number;
  sales: { amount: Paise; count: number; products: number; qty: number; average: Paise; received: Paise; pending: Paise; returns: Paise };
  purchases: { amount: Paise; count: number; products: number; qty: number; supplierDue: Paise };
  inventory: { products: number; qty: number; costValue: Paise; retailValue: Paise; low: number; out: number };
  customers: { total: number; active: number; outstanding: Paise; top: { id: string; name: string; amount: Paise }[] };
  expenses: { total: Paise; byCategory: { category: string; amount: Paise }[] };
  trend: { period: string; sales: Paise; purchases: Paise; revenue: Paise; expenses: Paise; net: Paise }[];
  topProducts: { productId: string; name: string; qty: number; amount: Paise }[];
}

export async function loadAnalytics(repo: BusinessRepository, ledger: LedgerRepository, bid: string, range: DateRange, division: Division | null, lowStock: number): Promise<Analytics> {
  const group = groupFor(range);
  const [nets, daily, saleDocs, buyDocs, stock, receivable, payable, exp, salesRep, buyRep, parties] = await Promise.all([
    ledger.nets(bid, range, null, null, division),
    ledger.dailyNets(bid, range, null, division),
    repo.listDocuments(bid, { types: ['sale', 'sale_return'], range, division }),
    repo.listDocuments(bid, { types: ['purchase', 'purchase_return', 'second_hand_purchase'], range, division }),
    stockReport(repo, bid, lowStock, division),
    partyDues(repo, bid, 'RECEIVABLES', division),
    partyDues(repo, bid, 'PAYABLES', division),
    expenseReport(repo, bid, range, division),
    salesReport(repo, bid, range, group, division),
    purchaseReport(repo, bid, range, group, division),
    repo.listRecords(bid, 'party'),
  ]);
  const pnl = profitAndLoss(nets);

  // ----- sales -----
  const sales = saleDocs.filter((d) => !d.voided && d.docType === 'sale');
  const returns = saleDocs.filter((d) => !d.voided && d.docType === 'sale_return');
  const dues = await invoiceDues(repo, bid, sales);
  const saleTotal = sumBy(sales, (d) => (d.body as SaleBody).totalPaise);
  const returnTotal = sumBy(returns, (d) => (d.body as { totalPaise?: Paise }).totalPaise ?? 0);
  const pending = sumBy(sales, (d) => (d.partyId ? dues.get(d.id) ?? 0 : 0));
  const sold = new Map<string, { name: string; qty: number; amount: Paise }>();
  let unknownCostUnits = 0;
  for (const d of [...sales, ...returns]) {
    const sign = d.docType === 'sale' ? 1 : -1;
    for (const i of (d.body as { items: DocItem[] }).items) {
      const r = sold.get(i.productId) ?? { name: i.name, qty: 0, amount: 0 };
      r.qty += sign * i.qty;
      r.amount = add(r.amount, sign * i.netPaise);
      sold.set(i.productId, r);
      if (sign > 0 && i.kind !== 'consignment' && !i.costPaise) unknownCostUnits += i.qty;
    }
  }
  const soldRows = [...sold.entries()].map(([productId, v]) => ({ productId, ...v })).filter((r) => r.qty > 0 || r.amount > 0);

  // ----- purchases -----
  const bought = buyDocs.filter((d) => !d.voided);
  const purchaseItems = new Map<string, number>();
  let buyCount = 0;
  for (const d of bought) {
    const sign = d.docType === 'purchase_return' ? -1 : 1;
    if (sign > 0) buyCount++;
    const items: { productId: string | null; qty: number }[] = d.docType === 'second_hand_purchase'
      ? secondHandItems(d.body as SecondHandBody).map((i) => ({ productId: i.productId, qty: 1 }))
      : ((d.body as PurchaseBody).items ?? []).map((i) => ({ productId: i.productId, qty: i.qty }));
    for (const i of items) if (i.productId) purchaseItems.set(i.productId, (purchaseItems.get(i.productId) ?? 0) + sign * i.qty);
  }

  // ----- customers -----
  const customers = parties.filter((p) => p.active && (p.data.kind === 'customer' || (p.data.roles ?? []).includes('customer')));
  const byCustomer = new Map<string, Paise>();
  for (const d of sales) if (d.partyId) byCustomer.set(d.partyId, add(byCustomer.get(d.partyId) ?? 0, (d.body as SaleBody).totalPaise));
  for (const d of returns) if (d.partyId) byCustomer.set(d.partyId, sub(byCustomer.get(d.partyId) ?? 0, (d.body as { totalPaise?: Paise }).totalPaise ?? 0));
  const names = new Map(parties.map((p) => [p.id, p.data.name]));
  const top = [...byCustomer.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([id, amount]) => ({ id, name: names.get(id) ?? '—', amount }));

  // ----- trend (sales & purchases from documents, P&L from the books, same periods) -----
  const periods = new Map<string, Analytics['trend'][number]>();
  const at = (k: string) => periods.get(k) ?? (periods.set(k, { period: k, sales: 0, purchases: 0, revenue: 0, expenses: 0, net: 0 }), periods.get(k)!);
  for (const r of salesRep.rows) at(r.period).sales = r.total;
  for (const r of buyRep.rows) at(r.period).purchases = r.total;
  for (const r of await profitReport(daily, group)) {
    const p = at(r.period);
    p.revenue = r.pnl.revenue;
    p.expenses = add(r.pnl.operatingExpenses, r.pnl.stockLoss);
    p.net = r.pnl.netProfit;
  }
  const trend = [...periods.values()].sort((a, b) => a.period.localeCompare(b.period));

  return {
    range, group, pnl, unknownCostUnits,
    sales: {
      amount: sub(saleTotal, returnTotal), count: sales.length, products: soldRows.filter((r) => r.qty > 0).length,
      qty: sumBy(soldRows, (r) => Math.max(0, r.qty)), average: sales.length ? Math.round(saleTotal / sales.length) : 0,
      received: sub(saleTotal, pending), pending, returns: returnTotal,
    },
    purchases: {
      amount: buyRep.totals.total, count: buyCount, products: [...purchaseItems.values()].filter((q) => q > 0).length,
      qty: sumBy([...purchaseItems.values()], (q) => Math.max(0, q)), supplierDue: payable.total,
    },
    inventory: {
      products: stock.rows.filter((r) => r.active).length, qty: stock.totalQty, costValue: stock.totalValue, retailValue: stock.retailValue,
      low: stock.rows.filter((r) => r.active && r.low && r.qty > 0).length, out: stock.rows.filter((r) => r.active && r.qty <= 0).length,
    },
    customers: { total: customers.length, active: byCustomer.size, outstanding: receivable.total, top },
    expenses: { total: exp.total, byCategory: exp.rows },
    trend,
    topProducts: soldRows.sort((a, b) => b.amount - a.amount).slice(0, 6),
  };
}

