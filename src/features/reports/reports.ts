import { ACCOUNTS, MONEY_ACCOUNTS, accountByCode, type AccountKey, type Division } from '@/features/accounting/ledger';
import { type AccountNet, profitAndLoss, type ProfitAndLoss } from '@/features/accounting/calculator';
import type { BusinessRepository } from '@/repositories/businessRepository';
import {
  type ConsignmentBody, type DocItem, type PurchaseBody, type PurchaseReturnBody, type RefurbishmentBody, type SaleBody, type SaleReturnBody,
  type SecondHandBody, secondHandItems,
} from '@/features/documents/types';
import { type DateRange, type EpochDay, toParts } from '@/utils/dates';
import { type Paise, add, mul, sub, sumBy } from '@/utils/money';
import { balances } from '@/features/workflows/balances';

export type GroupBy = 'day' | 'month' | 'year';
/** Indian financial year label for yearly grouping (e.g. 2026-27). */
export function periodKey(day: EpochDay, g: GroupBy): string {
  const { year, month, day: d } = toParts(day);
  if (g === 'day') return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (g === 'month') return `${year}-${String(month).padStart(2, '0')}`;
  const fy = month >= 4 ? year : year - 1;
  return `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
}
function group<T>(rows: { day: EpochDay; v: T }[], g: GroupBy, zero: () => T, addTo: (a: T, b: T) => T): { period: string; v: T }[] {
  const m = new Map<string, T>();
  for (const r of rows) {
    const k = periodKey(r.day, g);
    m.set(k, addTo(m.get(k) ?? zero(), r.v));
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, v]) => ({ period, v }));
}

export interface SalesRow { period: string; invoices: number; gross: Paise; discount: Paise; net: Paise; tax: Paise; delivery: Paise; returns: Paise; total: Paise }
/** Sales by period: invoices (not voided) minus returns. */
export async function salesReport(repo: BusinessRepository, bid: string, range: DateRange, g: GroupBy, division: Division | null = null): Promise<{ rows: SalesRow[]; totals: SalesRow }> {
  const docs = (await repo.listDocuments(bid, { types: ['sale', 'sale_return'], range, division })).filter((d) => !d.voided);
  const zero = (): SalesRow => ({ period: '', invoices: 0, gross: 0, discount: 0, net: 0, tax: 0, delivery: 0, returns: 0, total: 0 });
  const plus = (a: SalesRow, b: SalesRow): SalesRow => ({
    period: a.period, invoices: a.invoices + b.invoices, gross: add(a.gross, b.gross), discount: add(a.discount, b.discount), net: add(a.net, b.net),
    tax: add(a.tax, b.tax), delivery: add(a.delivery, b.delivery), returns: add(a.returns, b.returns), total: add(a.total, b.total),
  });
  const rows = docs.map((d) => {
    if (d.docType === 'sale') {
      const b = d.body as SaleBody;
      return { day: d.date, v: { ...zero(), invoices: 1, gross: b.grossPaise, discount: b.discountPaise, net: b.netPaise, tax: b.taxPaise, delivery: b.deliveryPaise, total: b.totalPaise } };
    }
    const b = d.body as SaleReturnBody;
    return { day: d.date, v: { ...zero(), net: -b.netPaise, tax: -b.taxPaise, returns: b.totalPaise, total: -b.totalPaise } };
  });
  const grouped = group(rows, g, zero, plus).map(({ period, v }) => ({ ...v, period }));
  return { rows: grouped, totals: grouped.reduce(plus, zero()) };
}

export interface PurchaseRow { period: string; bills: number; goods: Paise; extra: Paise; tax: Paise; returns: Paise; total: Paise; secondHand: Paise }
/** Purchases (supplier bills + second-hand buys) by period, net of returns. */
export async function purchaseReport(repo: BusinessRepository, bid: string, range: DateRange, g: GroupBy, division: Division | null = null) {
  const docs = (await repo.listDocuments(bid, { types: ['purchase', 'purchase_return', 'second_hand_purchase', 'refurbishment'], range, division })).filter((d) => !d.voided);
  const zero = (): PurchaseRow => ({ period: '', bills: 0, goods: 0, extra: 0, tax: 0, returns: 0, total: 0, secondHand: 0 });
  const plus = (a: PurchaseRow, b: PurchaseRow): PurchaseRow => ({
    period: a.period, bills: a.bills + b.bills, goods: add(a.goods, b.goods), extra: add(a.extra, b.extra), tax: add(a.tax, b.tax),
    returns: add(a.returns, b.returns), total: add(a.total, b.total), secondHand: add(a.secondHand, b.secondHand),
  });
  const rows = docs.map((d) => {
    if (d.docType === 'purchase') {
      const b = d.body as PurchaseBody;
      return { day: d.date, v: { ...zero(), bills: 1, goods: b.goodsPaise, extra: b.extraCostPaise, tax: b.taxPaise, total: b.totalPaise } };
    }
    if (d.docType === 'second_hand_purchase') {
      const b = d.body as SecondHandBody;
      return { day: d.date, v: { ...zero(), bills: 1, secondHand: b.totalCostPaise, total: b.totalCostPaise } };
    }
    if (d.docType === 'refurbishment') {
      const b = d.body as RefurbishmentBody;
      return { day: d.date, v: { ...zero(), extra: b.totalPaise, total: b.totalPaise } };
    }
    const b = d.body as PurchaseReturnBody;
    return { day: d.date, v: { ...zero(), returns: b.totalPaise, total: -b.totalPaise } };
  });
  const grouped = group(rows, g, zero, plus).map(({ period, v }) => ({ ...v, period }));
  return { rows: grouped, totals: grouped.reduce(plus, zero()) };
}

/** Expenses by category for the range (reversals net out automatically). */
/** Expenses by category. A division sees its own expenses plus its share of shared expenses. */
export async function expenseReport(repo: BusinessRepository, bid: string, range: DateRange, division: Division | null = null) {
  const lines = await repo.lines(bid, { accounts: [ACCOUNTS.OPERATING_EXPENSES.code], range, division });
  const m = new Map<string, Paise>();
  for (const l of lines) m.set(l.tag ?? 'misc', add(m.get(l.tag ?? 'misc') ?? 0, sub(l.debitPaise, l.creditPaise)));
  const rows = [...m.entries()].filter(([, v]) => v !== 0).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
  return { rows, total: sumBy(rows, (r) => r.amount) };
}

/** Profit & loss per period (from daily ledger nets). */
export async function profitReport(
  dailyNets: Map<EpochDay, AccountNet[]>, g: GroupBy,
): Promise<{ period: string; pnl: ProfitAndLoss }[]> {
  const byPeriod = new Map<string, AccountNet[]>();
  for (const [day, nets] of dailyNets) {
    const k = periodKey(day, g);
    byPeriod.set(k, [...(byPeriod.get(k) ?? []), ...nets]);
  }
  return [...byPeriod.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, nets]) => ({ period, pnl: profitAndLoss(nets) }));
}

export interface StockRow {
  id: string; name: string; sku: string; categoryId: string | null; ownership: string; qty: number; unitCost: Paise; value: Paise;
  price: Paise; retailValue: Paise; low: boolean; active: boolean;
}
/**
 * Stock on hand and its value at average cost. Consignment goods are listed with zero value: they
 * belong to their owners, not to the shop.
 */
export async function stockReport(repo: BusinessRepository, bid: string, defaultLow: number, division: Division | null = null): Promise<{ rows: StockRow[]; totalValue: Paise; totalQty: number; lowCount: number; retailValue: Paise }> {
  const [products, stock] = await Promise.all([repo.listRecords(bid, 'product', { division }), repo.stockMap(bid)]);
  const rows: StockRow[] = products.map((p) => {
    const qty = stock.get(p.id) ?? 0;
    const owned = p.data.ownership !== 'consignment';
    const unitCost = owned ? p.data.costPaise : 0;
    const threshold = p.data.lowStock ?? defaultLow;
    return {
      id: p.id, name: p.data.name, sku: p.data.sku, categoryId: p.data.categoryId, ownership: p.data.ownership, qty, unitCost,
      value: qty > 0 ? mul(unitCost, qty) : 0, price: p.data.pricePaise, retailValue: qty > 0 ? mul(p.data.pricePaise, qty) : 0,
      low: p.active && p.data.ownership === 'new' && qty <= threshold, active: p.active,
    };
  });
  return {
    rows, totalValue: sumBy(rows, (r) => r.value), totalQty: rows.reduce((s, r) => s + Math.max(0, r.qty), 0),
    lowCount: rows.filter((r) => r.low).length, retailValue: sumBy(rows, (r) => r.retailValue),
  };
}

export interface PartyDueRow { partyId: string; name: string; phone: string; kind: string; amount: Paise }
/** Outstanding per party on a control account (customer dues, supplier dues, owner payables). */
export async function partyDues(repo: BusinessRepository, bid: string, account: 'RECEIVABLES' | 'PAYABLES' | 'OWNER_PAYABLE' | 'CUSTOMER_ADVANCES', division: Division | null = null): Promise<{ rows: PartyDueRow[]; total: Paise }> {
  const [m, parties] = await Promise.all([balances.allParties(repo, bid, account, division), repo.listRecords(bid, 'party')]);
  const byId = new Map(parties.map((p) => [p.id, p]));
  const rows = [...m.entries()].filter(([, v]) => v !== 0).map(([partyId, amount]) => {
    const p = byId.get(partyId);
    return { partyId, name: p?.data.name ?? '—', phone: p?.data.phone ?? '', kind: p?.data.kind ?? '', amount };
  }).sort((a, b) => b.amount - a.amount);
  return { rows, total: sumBy(rows.filter((r) => r.amount > 0), (r) => r.amount) };
}

export interface ConsignmentDueRow { consignmentId: string; number: string; product: string; owner: string; ownerId: string; outstanding: Paise; commission: Paise }
/** What the shop owes consignment owners, per consignment item. */
export async function consignmentDues(repo: BusinessRepository, bid: string, division: Division | null = null): Promise<{ rows: ConsignmentDueRow[]; total: Paise }> {
  const [intakes, owner, comm] = await Promise.all([
    repo.listDocuments(bid, { types: ['consignment_intake'], division }),
    repo.tagNets(bid, ACCOUNTS.OWNER_PAYABLE.code, null, division),
    repo.tagNets(bid, ACCOUNTS.CONSIGNMENT_COMMISSION.code, null, division),
  ]);
  const out = new Map<string, Paise>(), com = new Map<string, Paise>();
  for (const r of owner) if (r.tag) out.set(r.tag, add(out.get(r.tag) ?? 0, -r.netPaise));
  for (const r of comm) if (r.tag) com.set(r.tag, add(com.get(r.tag) ?? 0, -r.netPaise));
  const rows = intakes.map((d) => {
    const b = d.body as ConsignmentBody;
    return {
      consignmentId: d.id, number: d.number ?? '', product: b.productName, owner: b.ownerName, ownerId: d.partyId ?? '',
      outstanding: out.get(d.id) ?? 0, commission: com.get(d.id) ?? 0,
    };
  }).filter((r) => r.outstanding !== 0);
  return { rows, total: sumBy(rows, (r) => r.outstanding) };
}

export interface CashFlowRow { type: string; inflow: Paise; outflow: Paise }
/**
 * Money in and out of Cash / Bank / UPI by kind of transaction. Transfers between the shop's own
 * accounts are shown separately and cancel out in the net.
 */
export async function cashFlow(repo: BusinessRepository, bid: string, range: DateRange, account: AccountKey | null = null, division: Division | null = null) {
  const codes = (account ? [account] : MONEY_ACCOUNTS).map((a) => ACCOUNTS[a].code);
  const lines = await repo.lines(bid, { accounts: codes, range, division });
  const m = new Map<string, CashFlowRow>();
  for (const l of lines) {
    const r = m.get(l.entryType) ?? { type: l.entryType, inflow: 0, outflow: 0 };
    r.inflow = add(r.inflow, l.debitPaise);
    r.outflow = add(r.outflow, l.creditPaise);
    m.set(l.entryType, r);
  }
  const rows = [...m.values()].sort((a, b) => b.inflow + b.outflow - (a.inflow + a.outflow));
  const inflow = sumBy(rows, (r) => r.inflow), outflow = sumBy(rows, (r) => r.outflow);
  return { rows, inflow, outflow, net: sub(inflow, outflow) };
}

export interface SecondHandRow {
  productId: string; name: string; boughtOn: EpochDay; seller: string;
  purchase: Paise;
  /** Costs capitalised later (repairs, polishing, material, transport…). */
  refurbishment: Paise;
  /** Total acquisition cost = purchase + all capitalised costs. */
  cost: Paise;
  expected: Paise;
  soldFor: Paise | null;
  /** Realised profit/loss (sold items only — never estimated). */
  profit: Paise | null;
  /** Estimated margin for unsold items (expected price − cost); never counted as profit. */
  estimatedMargin: Paise | null;
}
/** Used (OLD division) items: acquisition cost vs. resale price, item by item. */
export async function secondHandReport(repo: BusinessRepository, bid: string, range: DateRange | null) {
  const [buys, sales, repairs] = await Promise.all([
    repo.listDocuments(bid, { types: ['second_hand_purchase'], range }),
    repo.listDocuments(bid, { types: ['sale', 'sale_return'], division: 'OLD' }),
    repo.listDocuments(bid, { types: ['refurbishment'], division: 'OLD' }),
  ]);
  const sold = new Map<string, Paise>();
  for (const s of sales) {
    if (s.voided) continue;
    const sign = s.docType === 'sale' ? 1 : -1;
    for (const i of (s.body as { items: DocItem[] }).items) sold.set(i.productId, add(sold.get(i.productId) ?? 0, sign * i.netPaise));
  }
  const refurb = new Map<string, Paise>();
  for (const r of repairs) {
    if (r.voided) continue;
    const b = r.body as RefurbishmentBody;
    refurb.set(b.productId, add(refurb.get(b.productId) ?? 0, b.totalPaise));
  }
  const rows: SecondHandRow[] = buys.filter((b) => !b.voided).flatMap((b) => {
    const body = b.body as SecondHandBody;
    return secondHandItems(body).map((i) => {
      const extra = refurb.get(i.productId) ?? 0;
      const cost = add(i.totalCostPaise, extra);
      const s = sold.get(i.productId);
      const soldFor = s === undefined || s === 0 ? null : s;
      return {
        productId: i.productId, name: i.productName, boughtOn: b.date, seller: body.sellerName, purchase: i.purchasePaise, refurbishment: extra, cost,
        expected: i.expectedPricePaise, soldFor, profit: soldFor === null ? null : sub(soldFor, cost),
        estimatedMargin: soldFor === null ? sub(i.expectedPricePaise, cost) : null,
      };
    });
  });
  return {
    rows, profit: sumBy(rows, (r) => r.profit ?? 0),
    unsoldValue: sumBy(rows.filter((r) => r.soldFor === null), (r) => r.cost),
    estimatedMargin: sumBy(rows, (r) => r.estimatedMargin ?? 0),
  };
}

/** Item-wise sales (best sellers). */
export async function itemSales(repo: BusinessRepository, bid: string, range: DateRange, division: Division | null = null) {
  const docs = (await repo.listDocuments(bid, { types: ['sale', 'sale_return'], range, division })).filter((d) => !d.voided);
  const m = new Map<string, { name: string; qty: number; amount: Paise }>();
  for (const d of docs) {
    const sign = d.docType === 'sale' ? 1 : -1;
    for (const i of (d.body as { items: DocItem[] }).items) {
      const r = m.get(i.productId) ?? { name: i.name, qty: 0, amount: 0 };
      r.qty += sign * i.qty;
      r.amount = add(r.amount, sign * i.netPaise);
      m.set(i.productId, r);
    }
  }
  return [...m.entries()].map(([productId, v]) => ({ productId, ...v })).sort((a, b) => b.amount - a.amount);
}

/** GST summary: output tax collected vs. input credit for the range. */
export async function gstSummary(repo: BusinessRepository, bid: string, range: DateRange, division: Division | null = null) {
  const lines = await repo.lines(bid, { accounts: [ACCOUNTS.GST_OUTPUT.code, ACCOUNTS.GST_INPUT.code], range, division });
  let output = 0, input = 0;
  for (const l of lines) {
    if (accountByCode(l.accountCode) === 'GST_OUTPUT') output = add(output, sub(l.creditPaise, l.debitPaise));
    else input = add(input, sub(l.debitPaise, l.creditPaise));
  }
  return { output, input, payable: sub(output, input) };
}
