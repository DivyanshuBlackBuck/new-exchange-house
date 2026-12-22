import { type Paise, add, allocate, sub, sumBy } from '@/utils/money';
import type { EpochDay } from '@/utils/dates';
import { type Division, type DivisionScope, type EntryType, type JournalEntry, type JournalLine, type PaymentMethod, paymentAccount, validateEntry } from './ledger';

/** Common header for every entry. `id` doubles as the idempotency key. */
export interface EntryMeta {
  id: string;
  businessId: string;
  branchId: string;
  /** Required: the division this transaction belongs to. Never defaulted. */
  division: DivisionScope;
  date: EpochDay;
  createdBy: string;
  createdAtMillis: number;
  sourceId?: string | null;
  narration?: string;
}

export interface Payment { method: PaymentMethod; amount: Paise }

/**
 * One invoice line, already net of discounts and excluding tax.
 * Line `tag` conventions (sub-ledgers, never translated text):
 *  • INVENTORY lines → productId (per-product stock value)
 *  • RECEIVABLES / PAYABLES / CUSTOMER_ADVANCES lines → source document id (per-invoice dues)
 *  • OWNER_PAYABLE / CONSIGNMENT_COMMISSION lines → consignment id (per-item owner balance)
 *  • OPERATING_EXPENSES lines → expense category code
 *  • money lines paid by card → 'card'
 */
export type SaleItem =
  /** Shop-owned goods (new or directly purchased second-hand). `cost` = inventory cost basis. */
  | { kind: 'owned'; amount: Paise; cost: Paise; productId?: string | null }
  /** Consignment goods: `ownerAmount` is owed to the owner; only the rest is the shop's earning. */
  | { kind: 'consignment'; amount: Paise; ownerId: string; ownerAmount: Paise; consignmentId?: string | null };

export interface InventoryCost { productId: string | null; cost: Paise }

export class PostingError extends Error {}

const L = (account: JournalLine['account'], side: { debit?: Paise; credit?: Paise }, extra: Partial<JournalLine> = {}): JournalLine => ({
  account, debit: side.debit ?? 0, credit: side.credit ?? 0, partyId: extra.partyId ?? null, tag: extra.tag ?? null,
  ...(extra.division ? { division: extra.division } : {}),
});

function nonNegative(...values: Paise[]) {
  if (values.some((v) => !Number.isSafeInteger(v) || v < 0)) throw new PostingError('Amounts cannot be negative');
}
function paymentsTotal(payments: Payment[], allowEmpty = false): Paise {
  if (payments.some((p) => !Number.isSafeInteger(p.amount) || p.amount < 0)) throw new PostingError('Payment cannot be negative');
  const t = sumBy(payments, (p) => p.amount);
  if (!allowEmpty && t <= 0) throw new PostingError('Payment must be positive');
  return t;
}
const cardTag = (m: PaymentMethod) => (m === 'card' ? 'card' : null);
const moneyIn = (payments: Payment[]) =>
  payments.filter((p) => p.amount > 0).map((p) => L(paymentAccount(p.method), { debit: p.amount }, { tag: cardTag(p.method) }));
const moneyOut = (payments: Payment[]) =>
  payments.filter((p) => p.amount > 0).map((p) => L(paymentAccount(p.method), { credit: p.amount }, { tag: cardTag(p.method) }));

/** Credits payments and books any unpaid remainder to the party's payable (tagged with the bill). */
function settleOut(total: Paise, payments: Payment[], partyId: string, docTag: string | null): JournalLine[] {
  const paid = paymentsTotal(payments, true);
  if (paid > total) throw new PostingError('Payment exceeds total');
  const due = sub(total, paid);
  if (due > 0 && !partyId.trim()) throw new PostingError('Credit purchase requires a named party');
  return [...moneyOut(payments), ...(due > 0 ? [L('PAYABLES', { credit: due }, { partyId, tag: docTag })] : [])];
}

/** Inventory lines per product (merged), checked to add up to `expected`. */
function inventoryLines(side: 'debit' | 'credit', costs: InventoryCost[] | undefined, expected: Paise): JournalLine[] {
  if (expected === 0) return [];
  if (!costs?.length) return [L('INVENTORY', { [side]: expected })];
  const merged = new Map<string, Paise>();
  for (const c of costs) {
    nonNegative(c.cost);
    const k = c.productId ?? '';
    merged.set(k, add(merged.get(k) ?? 0, c.cost));
  }
  if (sumBy(merged.values(), (v) => v) !== expected) throw new PostingError('Inventory breakdown does not add up');
  return [...merged.entries()].filter(([, v]) => v > 0).map(([p, v]) => L('INVENTORY', { [side]: v }, { tag: p || null }));
}

function build(meta: EntryMeta, type: EntryType, amount: Paise, lines: JournalLine[], reversesEntryId: string | null = null): JournalEntry {
  if (!meta.division) throw new PostingError('Choose a division');
  const entry: JournalEntry = {
    id: meta.id, businessId: meta.businessId, branchId: meta.branchId, division: meta.division, type, date: meta.date, amount, lines,
    sourceId: meta.sourceId ?? null, narration: (meta.narration ?? '').slice(0, 500), reversesEntryId, createdBy: meta.createdBy,
    createdAtMillis: meta.createdAtMillis,
  };
  validateEntry(entry);
  return entry;
}

/** Revenue-side lines shared by sales and sale returns (credit for a sale, debit for a return). */
function saleRevenueLines(items: SaleItem[], tax: Paise, delivery: Paise, dir: 'credit' | 'debit'): JournalLine[] {
  const opp = dir === 'credit' ? 'debit' : 'credit';
  const lines: JournalLine[] = [];
  const owned = items.filter((i): i is Extract<SaleItem, { kind: 'owned' }> => i.kind === 'owned');
  const ownedRevenue = sumBy(owned, (i) => i.amount);
  if (ownedRevenue > 0) lines.push(L('SALES_REVENUE', { [dir]: ownedRevenue }));
  for (const c of items) {
    if (c.kind !== 'consignment') continue;
    const tag = c.consignmentId ?? null;
    if (c.ownerAmount > 0) lines.push(L('OWNER_PAYABLE', { [dir]: c.ownerAmount }, { partyId: c.ownerId, tag }));
    const margin = sub(c.amount, c.ownerAmount);
    // Sold below the agreed amount: the owner is still owed in full; the shop absorbs the shortfall.
    if (margin > 0) lines.push(L('CONSIGNMENT_COMMISSION', { [dir]: margin }, { partyId: c.ownerId, tag }));
    if (margin < 0) lines.push(L('CONSIGNMENT_COMMISSION', { [opp]: -margin }, { partyId: c.ownerId, tag }));
  }
  if (tax > 0) lines.push(L('GST_OUTPUT', { [dir]: tax }));
  if (delivery > 0) lines.push(L('DELIVERY_INCOME', { [dir]: delivery }));
  return lines;
}

/** COGS / inventory lines for owned goods (sale: Dr COGS Cr Inventory; return: the opposite). */
function costLines(items: SaleItem[], dir: 'sale' | 'return'): JournalLine[] {
  const owned = items.filter((i): i is Extract<SaleItem, { kind: 'owned' }> => i.kind === 'owned');
  const cogs = sumBy(owned, (i) => i.cost);
  if (cogs <= 0) return [];
  const inv = inventoryLines(dir === 'sale' ? 'credit' : 'debit', owned.map((i) => ({ productId: i.productId ?? null, cost: i.cost })), cogs);
  return dir === 'sale' ? [L('COST_OF_GOODS_SOLD', { debit: cogs }), ...inv] : [...inv, L('COST_OF_GOODS_SOLD', { credit: cogs })];
}

/** The ONLY place business events become ledger lines. Unit-tested in postingRules.test.ts. */
export const PostingRules = {
  openingBalances(meta: EntryMeta, balances: Partial<Record<PaymentMethod, Paise>>): JournalEntry {
    const entries = Object.entries(balances) as [PaymentMethod, Paise][];
    if (entries.some(([, v]) => v < 0)) throw new PostingError('Opening balances cannot be negative');
    const positive = entries.filter(([, v]) => v > 0);
    if (!positive.length) throw new PostingError('Enter at least one opening balance');
    const total = sumBy(positive, ([, v]) => v);
    return build(meta, 'opening_balance', total, [
      ...positive.map(([m, v]) => L(paymentAccount(m), { debit: v })),
      L('OPENING_BALANCE_EQUITY', { credit: total }),
    ]);
  },

  /** Supplier purchase. Transport/loading/other costs are capitalised into inventory (never an expense). */
  purchase(meta: EntryMeta, p: {
    supplierId: string; goodsCost: Paise; extraCosts?: Paise; claimableTax?: Paise; payments?: Payment[];
    /** Optional per-product split of goods + extra costs (must add up). */
    inventory?: InventoryCost[];
  }): JournalEntry {
    const extra = p.extraCosts ?? 0, tax = p.claimableTax ?? 0;
    nonNegative(p.goodsCost, extra, tax);
    const inventoryCost = add(p.goodsCost, extra);
    const total = add(inventoryCost, tax);
    if (total <= 0) throw new PostingError('Purchase total must be positive');
    return build(meta, 'purchase', total, [
      ...inventoryLines('debit', p.inventory, inventoryCost),
      ...(tax > 0 ? [L('GST_INPUT', { debit: tax })] : []),
      ...settleOut(total, p.payments ?? [], p.supplierId, meta.sourceId ?? null),
    ]);
  },

  /** Goods sent back to a supplier at their cost: refund received and/or the payable reduced. */
  purchaseReturn(meta: EntryMeta, p: { supplierId: string; inventory: InventoryCost[]; tax?: Paise; refunds?: Payment[] }): JournalEntry {
    const tax = p.tax ?? 0;
    nonNegative(tax);
    const cost = sumBy(p.inventory, (c) => c.cost);
    const total = add(cost, tax);
    if (total <= 0) throw new PostingError('Return total must be positive');
    const refunded = paymentsTotal(p.refunds ?? [], true);
    if (refunded > total) throw new PostingError('Refund exceeds return value');
    const reduce = sub(total, refunded);
    return build(meta, 'purchase_return', total, [
      ...moneyIn(p.refunds ?? []),
      ...(reduce > 0 ? [L('PAYABLES', { debit: reduce }, { partyId: p.supplierId, tag: meta.sourceId ?? null })] : []),
      ...inventoryLines('credit', p.inventory, cost),
      ...(tax > 0 ? [L('GST_INPUT', { credit: tax })] : []),
    ]);
  },

  /** Direct used-goods purchase. Total cost = price + repair + transport + loading + other (all inventory). */
  secondHandPurchase(meta: EntryMeta, p: {
    sellerId: string; purchasePrice: Paise; repairCost?: Paise; transportCost?: Paise; loadingCost?: Paise; otherCost?: Paise;
    payments?: Payment[]; productId?: string | null;
    /** Several items from one seller: cost per item (must add up to the total). */
    inventory?: InventoryCost[];
  }): JournalEntry {
    const parts = [p.purchasePrice, p.repairCost ?? 0, p.transportCost ?? 0, p.loadingCost ?? 0, p.otherCost ?? 0];
    nonNegative(...parts);
    const total = sumBy(parts, (x) => x);
    if (total <= 0) throw new PostingError('Total cost must be positive');
    return build(meta, 'second_hand_purchase', total, [
      ...(p.inventory?.length ? inventoryLines('debit', p.inventory, total) : [L('INVENTORY', { debit: total }, { tag: p.productId ?? null })]),
      ...settleOut(total, p.payments ?? [], p.sellerId, meta.sourceId ?? null),
    ]);
  },

  /**
   * Repair / polishing / material / transport spent on ONE used item after purchase. Capitalised into
   * that item's inventory cost (not an operating expense), so its profit = sale − full cost.
   */
  refurbishment(meta: EntryMeta, r: { productId: string; total: Paise; vendorId: string | null; payments?: Payment[] }): JournalEntry {
    nonNegative(r.total);
    if (r.total <= 0) throw new PostingError('Total cost must be positive');
    return build(meta, 'refurbishment', r.total, [
      L('INVENTORY', { debit: r.total }, { tag: r.productId }),
      ...settleOut(r.total, r.payments ?? [], r.vendorId ?? '', meta.sourceId ?? null),
    ]);
  },

  supplierPayment(meta: EntryMeta, supplierId: string, payments: Payment[], billId: string | null = null): JournalEntry {
    const total = paymentsTotal(payments);
    return build(meta, 'supplier_payment', total, [L('PAYABLES', { debit: total }, { partyId: supplierId, tag: billId }), ...moneyOut(payments)]);
  },

  /**
   * Sale with owned and/or consignment goods, GST, delivery and split/partial/credit payment.
   * Consignment: owner's share → OWNER_PAYABLE (liability), margin → CONSIGNMENT_COMMISSION. No COGS
   * for consignment goods: they were never shop inventory. An order advance can be applied.
   */
  sale(meta: EntryMeta, s: {
    customerId: string | null; items: SaleItem[]; tax?: Paise; deliveryCharge?: Paise; payments?: Payment[]; advanceApplied?: Paise;
  }): JournalEntry {
    if (!s.items.length) throw new PostingError('A sale needs at least one item');
    const tax = s.tax ?? 0, delivery = s.deliveryCharge ?? 0, payments = s.payments ?? [], advance = s.advanceApplied ?? 0;
    nonNegative(tax, delivery, advance);
    for (const i of s.items) nonNegative(i.amount, i.kind === 'owned' ? i.cost : i.ownerAmount);
    const total = add(add(sumBy(s.items, (i) => i.amount), tax), delivery);
    if (total <= 0) throw new PostingError('Sale total must be positive');

    const lines: JournalLine[] = [];
    const paid = add(paymentsTotal(payments, true), advance);
    if (paid > total) throw new PostingError('Payment exceeds invoice total');
    if (advance > 0 && !s.customerId?.trim()) throw new PostingError('Advance requires a named customer');
    lines.push(...moneyIn(payments));
    if (advance > 0) lines.push(L('CUSTOMER_ADVANCES', { debit: advance }, { partyId: s.customerId, tag: meta.sourceId ?? null }));
    const due = sub(total, paid);
    if (due > 0) {
      if (!s.customerId?.trim()) throw new PostingError('Credit sale requires a named customer');
      lines.push(L('RECEIVABLES', { debit: due }, { partyId: s.customerId, tag: meta.sourceId ?? null }));
    }
    lines.push(...saleRevenueLines(s.items, tax, delivery, 'credit'), ...costLines(s.items, 'sale'));
    return build(meta, 'sale', total, lines);
  },

  /**
   * Goods returned by a customer: revenue, GST and the consignment split are reversed for the
   * returned lines, stock comes back at its original cost. Value goes back as a refund and/or as a
   * reduction of what the customer owes (credit note).
   */
  saleReturn(meta: EntryMeta, r: { customerId: string | null; items: SaleItem[]; tax?: Paise; refunds?: Payment[] }): JournalEntry {
    if (!r.items.length) throw new PostingError('A return needs at least one item');
    const tax = r.tax ?? 0;
    nonNegative(tax);
    for (const i of r.items) nonNegative(i.amount, i.kind === 'owned' ? i.cost : i.ownerAmount);
    const total = add(sumBy(r.items, (i) => i.amount), tax);
    if (total <= 0) throw new PostingError('Return total must be positive');
    const refunded = paymentsTotal(r.refunds ?? [], true);
    if (refunded > total) throw new PostingError('Refund exceeds return value');
    const credit = sub(total, refunded);
    if (credit > 0 && !r.customerId?.trim()) throw new PostingError('Walk-in returns must be fully refunded');
    return build(meta, 'sale_return', total, [
      ...saleRevenueLines(r.items, tax, 0, 'debit'),
      ...moneyOut(r.refunds ?? []),
      ...(credit > 0 ? [L('RECEIVABLES', { credit }, { partyId: r.customerId, tag: meta.sourceId ?? null })] : []),
      ...costLines(r.items, 'return'),
    ]);
  },

  /** Payment from a customer against dues (optionally against one invoice). */
  customerReceipt(meta: EntryMeta, customerId: string, payments: Payment[], invoiceId: string | null = null): JournalEntry {
    const total = paymentsTotal(payments);
    return build(meta, 'customer_receipt', total, [...moneyIn(payments), L('RECEIVABLES', { credit: total }, { partyId: customerId, tag: invoiceId })]);
  },

  /** Advance taken before delivery (an order). A liability until the goods are invoiced — not revenue. */
  customerAdvance(meta: EntryMeta, customerId: string, payments: Payment[], orderId: string | null = null): JournalEntry {
    if (!customerId.trim()) throw new PostingError('Advance requires a named customer');
    const total = paymentsTotal(payments);
    return build(meta, 'customer_receipt', total, [...moneyIn(payments), L('CUSTOMER_ADVANCES', { credit: total }, { partyId: customerId, tag: orderId })]);
  },

  /** Money paid back to a customer out of their credit balance or unused advance. */
  refund(meta: EntryMeta, customerId: string, payments: Payment[], from: 'receivable' | 'advance'): JournalEntry {
    const total = paymentsTotal(payments);
    return build(meta, 'refund', total, [
      L(from === 'advance' ? 'CUSTOMER_ADVANCES' : 'RECEIVABLES', { debit: total }, { partyId: customerId }),
      ...moneyOut(payments),
    ]);
  },

  /** Payout to a consignment owner: SETTLES a liability. Not an expense — never reduces profit twice. */
  consignmentPayout(meta: EntryMeta, ownerId: string, payments: Payment[], consignment: string | null | { consignmentId: string | null; amount: Paise }[] = null): JournalEntry {
    const total = paymentsTotal(payments);
    const split = Array.isArray(consignment) ? consignment.filter((a) => a.amount > 0) : [{ consignmentId: consignment, amount: total }];
    nonNegative(...split.map((a) => a.amount));
    if (sumBy(split, (a) => a.amount) !== total) throw new PostingError('Payout allocation does not add up');
    return build(meta, 'consignment_payout', total, [
      ...split.map((a) => L('OWNER_PAYABLE', { debit: a.amount }, { partyId: ownerId, tag: a.consignmentId })),
      ...moneyOut(payments),
    ]);
  },

  expense(meta: EntryMeta, categoryCode: string, amount: Paise, method: PaymentMethod): JournalEntry {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new PostingError('Expense must be positive');
    if (!categoryCode.trim()) throw new PostingError('Choose a category');
    return build(meta, 'expense', amount, [
      L('OPERATING_EXPENSES', { debit: amount }, { tag: categoryCode }),
      L(paymentAccount(method), { credit: amount }, { tag: cardTag(method) }),
    ]);
  },

  /**
   * ONE expense shared by both divisions (rent, electricity…). Paid once from the shop's pooled money
   * (SHARED); each division carries only its allocated part. The inter-division lines keep every
   * division balanced and cancel out in the combined books, so the expense is counted exactly once.
   */
  sharedExpense(meta: EntryMeta, categoryCode: string, allocation: Record<Division, Paise>, method: PaymentMethod): JournalEntry {
    if (meta.division !== 'SHARED') throw new PostingError('A shared expense belongs to SHARED');
    if (!categoryCode.trim()) throw new PostingError('Choose a category');
    const parts = (['NEW', 'OLD'] as Division[]).map((d) => [d, allocation[d]] as const);
    if (parts.some(([, v]) => !Number.isSafeInteger(v) || v < 0)) throw new PostingError('Allocation cannot be negative');
    const total = parts.reduce((a, [, v]) => add(a, v), 0);
    if (total <= 0) throw new PostingError('Expense must be positive');
    const lines: JournalLine[] = [];
    for (const [d, v] of parts) {
      if (!v) continue;
      lines.push(L('OPERATING_EXPENSES', { debit: v }, { tag: categoryCode, division: d }), L('INTER_DIVISION', { credit: v }, { division: d }));
    }
    lines.push(L('INTER_DIVISION', { debit: total }, { division: 'SHARED' }), L(paymentAccount(method), { credit: total }, { tag: cardTag(method), division: 'SHARED' }));
    return build(meta, 'expense', total, lines);
  },

  /** Moving money between Cash / Bank / UPI: no income or expense. */
  transfer(meta: EntryMeta, from: PaymentMethod, to: PaymentMethod, amount: Paise): JournalEntry {
    if (paymentAccount(from) === paymentAccount(to)) throw new PostingError('Choose two different accounts');
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new PostingError('Transfer must be positive');
    return build(meta, 'transfer', amount, [L(paymentAccount(to), { debit: amount }), L(paymentAccount(from), { credit: amount })]);
  },

  /** Owner puts money into the business (equity, not income). */
  capital(meta: EntryMeta, payments: Payment[]): JournalEntry {
    const total = paymentsTotal(payments);
    return build(meta, 'capital', total, [...moneyIn(payments), L('CAPITAL', { credit: total })]);
  },

  /** Owner takes money out for personal use (equity, not an expense). */
  drawings(meta: EntryMeta, payments: Payment[]): JournalEntry {
    const total = paymentsTotal(payments);
    return build(meta, 'drawings', total, [L('DRAWINGS', { debit: total }), ...moneyOut(payments)]);
  },

  /**
   * Stock count correction for shop-owned goods, at cost. Loss → STOCK_LOSS expense; gain → other
   * income (tag stock_gain); opening stock → opening balance equity.
   */
  stockAdjustment(meta: EntryMeta, a: { productId: string; value: Paise; reason: 'damage' | 'loss' | 'found' | 'count' | 'opening' }): JournalEntry {
    if (!Number.isSafeInteger(a.value) || a.value === 0) throw new PostingError('Adjustment value must be non-zero');
    const v = Math.abs(a.value);
    if (a.value < 0) {
      if (a.reason === 'opening') throw new PostingError('Opening stock cannot be negative');
      return build(meta, 'stock_adjustment', v, [L('STOCK_LOSS', { debit: v }, { tag: a.reason }), L('INVENTORY', { credit: v }, { tag: a.productId })]);
    }
    return build(meta, 'stock_adjustment', v, [
      L('INVENTORY', { debit: v }, { tag: a.productId }),
      a.reason === 'opening' ? L('OPENING_BALANCE_EQUITY', { credit: v }) : L('OTHER_INCOME', { credit: v }, { tag: 'stock_gain' }),
    ]);
  },

  /** Exact mirror of the original: every account and sub-ledger nets to zero. */
  reversal(meta: EntryMeta, original: JournalEntry): JournalEntry {
    if (original.type === 'reversal') throw new PostingError('A reversal cannot itself be reversed; post a new entry');
    return build(
      { ...meta, division: original.division, sourceId: meta.sourceId ?? original.sourceId ?? null },
      'reversal',
      original.amount,
      original.lines.map((l) => ({ ...l, division: l.division ?? original.division, debit: l.credit, credit: l.debit })),
      original.id,
    );
  },
};

export type AllocationMode = 'equal' | 'percent' | 'fixed';
export class AllocationError extends Error {}

/**
 * Splits a shared expense between NEW and OLD exactly in paise.
 *  • equal: 50/50 (the odd paisa goes to NEW, deterministically)
 *  • percent: basis points that must total 10,000 (= 100 %)
 *  • fixed: amounts that must add up exactly to the total
 */
export function allocateShared(total: Paise, mode: AllocationMode, value: { NEW: number; OLD: number } = { NEW: 1, OLD: 1 }): Record<Division, Paise> {
  if (!Number.isSafeInteger(total) || total <= 0) throw new AllocationError('total');
  if (mode === 'fixed') {
    if (![value.NEW, value.OLD].every((v) => Number.isSafeInteger(v) && v >= 0)) throw new AllocationError('negative');
    if (add(value.NEW, value.OLD) !== total) throw new AllocationError('fixed_sum');
    return { NEW: value.NEW, OLD: value.OLD };
  }
  const w = mode === 'equal' ? [1, 1] : [value.NEW, value.OLD];
  if (mode === 'percent') {
    if (!w.every((v) => Number.isSafeInteger(v) && v >= 0)) throw new AllocationError('negative');
    if (w[0] + w[1] !== 10_000) throw new AllocationError('percent_sum');
  }
  const [n, o] = allocate(total, w);
  return { NEW: n, OLD: o };
}
