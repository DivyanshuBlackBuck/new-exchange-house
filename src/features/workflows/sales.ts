import { type Payment, PostingRules, type SaleItem } from '@/features/accounting/postingRules';
import {
  type BusinessDocument, type BusinessRecord, type ConsignmentBody, type DocItem, type PartyData, type SaleBody, MAX_DOC_ITEMS,
} from '@/features/documents/types';
import { priceInvoice, proportion } from '@/features/sales/pricing';
import { MAIN_BRANCH_ID } from '@/types/models';
import { canCreateDoc, canPostEntry } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import { newId } from '@/utils/ids';
import { type Paise, add, mul, sub, sumBy } from '@/utils/money';
import { balances } from './balances';
import { divisionOfProduct, emptyParty, nextRecord, validateParty } from './catalog';
import { buildVoid, returnedQtyOf } from './documents';
import type { CommitInput } from '@/repositories/businessRepository';
import { type Ctx, Invalid, assertDivision, checkDate, checkPayments, checkText, deny, metaOf, nowOf, paid, run, txDivision } from './context';

export interface CartLine { productId: string; qty: number; unitPaise: Paise; discountPaise: Paise; taxBps: number }

export interface SaleInput {
  opId: string;
  /** Invoice number reserved for this form (repo.nextNumber). */
  number: string;
  date: EpochDay;
  customerId: string | null;
  /** Creates the customer in the same transaction (quick add at the counter). */
  newCustomer?: { name: string; phone: string } | null;
  lines: CartLine[];
  invoiceDiscountPaise: Paise;
  deliveryPaise: Paise;
  payments: Payment[];
  advanceAppliedPaise?: Paise;
  orderId?: string | null;
  notes?: string;
  /** Allow selling more than the recorded stock (owner/manager override). Default false. */
  allowNegativeStock?: boolean;
}

/**
 * Completes a sale: invoice document, stock out, and ONE balanced journal entry (revenue or
 * consignment split, GST liability, COGS, payments and/or receivable). Atomic and idempotent.
 */
export function createSale(ctx: Ctx, s: SaleInput) {
  return run(async () => {
    const b = await buildSale(ctx, s);
    await ctx.repo.commit(b.commit);
    return b.result;
  });
}

/**
 * Everything a sale writes, without committing it. `edit` is set when the sale replaces an invoice
 * being cancelled in the same commit: its stock comes back first and its due no longer counts.
 */
async function buildSale(ctx: Ctx, s: SaleInput, edit?: { stockBack: Map<string, number>; releasedDue: Paise }) {
  if (!canCreateDoc(ctx.role, 'sale') || !canPostEntry(ctx.role, 'sale')) throw deny();
  const division = txDivision(ctx);
  checkDate(ctx, s.date);
  if (!s.lines.length) throw new Invalid('items', 'required');
  if (s.lines.length > MAX_DOC_ITEMS) throw new Invalid('items', 'too_many_items');
  if (new Set(s.lines.map((l) => l.productId)).size !== s.lines.length) throw new Invalid('items', 'duplicate');
  checkText('notes', s.notes ?? '', 500);
  const payments = checkPayments(s.payments);
  const advance = s.advanceAppliedPaise ?? 0;
  if (!Number.isSafeInteger(advance) || advance < 0) throw new Invalid('advance', 'negative');

  // Customer (existing or created now).
  const records: BusinessRecord[] = [];
  let customer: BusinessRecord<'party'> | null = null;
  if (s.newCustomer?.name.trim()) {
    const data: PartyData = emptyParty('customer', s.newCustomer.name.trim(), s.newCustomer.phone.trim());
    validateParty(data);
    customer = nextRecord(ctx, 'party', newId(), data, true, null);
    records.push(customer);
  } else if (s.customerId) {
    customer = await ctx.repo.getRecord<'party'>(s.customerId);
    if (!customer || customer.kind !== 'party') throw new Invalid('customer', 'required');
  }

  const products = await Promise.all(s.lines.map((l) => ctx.repo.getRecord<'product'>(l.productId)));
  const priced = priceInvoice(s.lines.map((l) => ({ qty: l.qty, unitPaise: l.unitPaise, discountPaise: l.discountPaise, taxBps: l.taxBps })),
    s.invoiceDiscountPaise, s.deliveryPaise);
  const items: DocItem[] = [];
  const saleItems: SaleItem[] = [];
  for (let i = 0; i < s.lines.length; i++) {
    const p = products[i], pl = priced.lines[i];
    if (!p || p.kind !== 'product') throw new Invalid(`item:${i}`, 'required');
    if (!p.active) throw new Invalid(`item:${i}`, 'inactive');
    // Strict separation: a NEW sale can only take NEW stock, an OLD sale only OLD stock.
    if ((await divisionOfProduct(ctx, p.id)) !== division) throw new Invalid(`item:${i}`, 'wrong_division');
    const base = {
      productId: p.id, name: p.data.name, qty: pl.qty, unitPaise: pl.unitPaise, discountPaise: pl.discount, netPaise: pl.net,
      taxBps: pl.taxBps, taxPaise: pl.tax,
    };
    if (p.data.ownership === 'consignment') {
      const intake = p.data.consignmentId ? await ctx.repo.getDocument<'consignment_intake'>(p.data.consignmentId) : null;
      if (!intake || intake.voided) throw new Invalid(`item:${i}`, 'required');
      const c = intake.body as ConsignmentBody;
      const ownerAmount = mul(c.ownerAmountPerUnitPaise, pl.qty);
      items.push({ ...base, costPaise: 0, kind: 'consignment', consignmentId: intake.id, ownerId: intake.partyId, ownerAmountPaise: ownerAmount });
      saleItems.push({ kind: 'consignment', amount: pl.net, ownerId: intake.partyId ?? '', ownerAmount, consignmentId: intake.id });
    } else {
      const cost = mul(p.data.costPaise, pl.qty);
      items.push({ ...base, costPaise: cost, kind: 'owned' });
      saleItems.push({ kind: 'owned', amount: pl.net, cost, productId: p.id });
    }
  }

  const total = priced.total;
  const paidNow = paid(payments);
  if (add(paidNow, advance) > total) throw new Invalid('payments', 'exceeds_total');
  const due = sub(sub(total, paidNow), advance);
  if ((due > 0 || advance > 0) && !customer) throw new Invalid('customer', 'customer_required');
  if (customer && advance > 0) {
    const available = await balances.customerAdvance(ctx.repo, ctx.businessId, customer.id, division);
    if (advance > available) throw new Invalid('advance', 'exceeds_due');
  }
  if (customer && due > 0 && customer.data.creditLimitPaise > 0) {
    const owed = sub(await balances.customerDue(ctx.repo, ctx.businessId, customer.id, division), edit?.releasedDue ?? 0);
    if (add(owed, due) > customer.data.creditLimitPaise) throw new Invalid('payments', 'exceeds_due');
  }

  const docId = s.opId;
  const entryId = `${s.opId}-je`;
  const entry = PostingRules.sale(metaOf(ctx, entryId, s.date, docId, `Invoice ${s.number}`, division), {
    customerId: customer?.id ?? null, items: saleItems, tax: priced.tax, deliveryCharge: priced.delivery, payments, advanceApplied: advance,
  });
  const body: SaleBody = {
    items, grossPaise: priced.gross, discountPaise: priced.discount, netPaise: priced.net, taxPaise: priced.tax, deliveryPaise: priced.delivery,
    totalPaise: total, payments, advanceAppliedPaise: advance, duePaise: due, customerName: customer?.data.name ?? '',
    customerPhone: customer?.data.phone ?? '', orderId: s.orderId ?? null, notes: (s.notes ?? '').trim(),
  };
  const doc: BusinessDocument<'sale'> = {
    id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'sale', date: s.date, number: s.number,
    partyId: customer?.id ?? null, journalEntryId: entryId, refId: s.orderId ?? null, body, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
  };
  if (s.orderId) {
    const order = await ctx.repo.getRecord<'order'>(s.orderId);
    if (order && order.kind === 'order' && order.data.division && order.data.division !== division) throw new Invalid('order', 'wrong_division');
    if (order && order.kind === 'order') records.push(nextRecord(ctx, 'order', order.id, { ...order.data, saleId: docId }, order.active, order));
  }
  const need = new Map<string, number>();
  for (const it of items) need.set(it.productId, (need.get(it.productId) ?? 0) + it.qty);
  // In an edit the old invoice's items are back on the shelf before this sale takes them.
  const checks = [...need].map(([productId, required]) => ({ productId, required: required - (edit?.stockBack.get(productId) ?? 0) })).filter((c) => c.required > 0);
  const commit: CommitInput = {
    opId: s.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'sale.create', records, entries: [entry], documents: [doc],
    stockChecks: s.allowNegativeStock ? [] : checks,
    audit: { recordType: 'sale', recordId: docId, after: { number: s.number, total, paid: paidNow, due } },
  };
  return { commit, result: { id: docId, number: s.number, total, due } };
}

/**
 * Edits a sale: the old invoice is cancelled (void + reversal, stock back) and the corrected one is
 * saved under the same invoice number — ONE atomic, idempotent commit, so stock and books can never
 * be left half-changed and a double tap never saves twice. Payments already received against the
 * old invoice stay with the customer and settle the new one. Sales with returns, an applied advance
 * or a linked order are cancelled and re-entered instead.
 */
export function reviseSale(ctx: Ctx, r: { opId: string; saleId: string; reason: string; sale: Omit<SaleInput, 'opId' | 'number' | 'orderId' | 'advanceAppliedPaise'> }) {
  return run(async () => {
    // Retry / double tap after the edit was saved: return what was saved, write nothing.
    const done = await ctx.repo.getDocument<'sale'>(r.opId);
    if (done && done.docType === 'sale') {
      const db = done.body as SaleBody;
      return { id: done.id, number: done.number ?? '', total: db.totalPaise, due: db.duePaise };
    }
    const old = await ctx.repo.getDocument<'sale'>(r.saleId);
    if (!old || old.docType !== 'sale') throw new Invalid('document', 'required');
    const ob = old.body as SaleBody;
    if (ob.advanceAppliedPaise > 0 || old.refId) throw new Invalid('document', 'cannot_edit');
    if (old.division !== ctx.division) throw new Invalid('division', 'wrong_division');
    const v = await buildVoid(ctx, { opId: `${r.opId}-void`, documentId: old.id, reason: r.reason });
    const stockBack = new Map<string, number>();
    for (const it of ob.items) stockBack.set(it.productId, (stockBack.get(it.productId) ?? 0) + it.qty);
    const b = await buildSale(ctx, { ...r.sale, opId: r.opId, number: old.number ?? '', orderId: null, advanceAppliedPaise: 0 }, { stockBack, releasedDue: ob.duePaise });
    await ctx.repo.commit({
      ...b.commit, action: 'sale.edit', entries: [...v.entries, ...(b.commit.entries ?? [])], documents: [...v.documents, ...(b.commit.documents ?? [])],
      records: [...v.records, ...(b.commit.records ?? [])], stockChecks: [...v.stockChecks, ...(b.commit.stockChecks ?? [])],
      audit: { recordType: 'sale', recordId: b.result.id, before: { id: old.id, total: ob.totalPaise }, after: { ...b.result }, reason: r.reason.trim() },
    });
    return b.result;
  });
}

/** Quantity of each product already returned against a sale (voided returns excluded). */
export const returnedQty = (ctx: Ctx, saleId: string) => returnedQtyOf(ctx, saleId, 'sale_return');

/** Exact share of a line value for units (before … before+qty] of a line of `whole` units. */
const share = (v: Paise, before: number, qty: number, whole: number) => sub(proportion(v, before + qty, whole), proportion(v, before, whole));

/**
 * Customer return of some or all items of a sale. Values are the exact proportional share of the
 * original line (so returning every unit always nets the sale to zero). Stock comes back.
 */
export function createSaleReturn(ctx: Ctx, r: { opId: string; saleId: string; date: EpochDay; lines: { productId: string; qty: number }[]; refunds: Payment[]; reason: string }) {
  return run(async () => {
    if (!canCreateDoc(ctx.role, 'sale_return') || !canPostEntry(ctx.role, 'sale_return')) throw deny();
    checkDate(ctx, r.date);
    checkText('reason', r.reason, 300);
    const sale = await ctx.repo.getDocument<'sale'>(r.saleId);
    if (!sale || sale.docType !== 'sale') throw new Invalid('sale', 'required');
    if (sale.voided) throw new Invalid('sale', 'already_voided');
    if (r.date < sale.date) throw new Invalid('date', 'invalid_format');
    const division = assertDivision(ctx, sale.division);
    const before = await returnedQty(ctx, sale.id);
    const items: DocItem[] = [];
    const saleItems: SaleItem[] = [];
    for (const l of r.lines.filter((x) => x.qty > 0)) {
      const orig = sale.body.items.find((i) => i.productId === l.productId);
      if (!orig || !Number.isSafeInteger(l.qty)) throw new Invalid('items', 'not_returnable');
      const done = before.get(l.productId) ?? 0;
      if (l.qty > orig.qty - done) throw new Invalid(`item:${l.productId}`, 'not_returnable');
      const sh = (v: Paise) => share(v, done, l.qty, orig.qty);
      const it: DocItem = {
        ...orig, qty: l.qty, discountPaise: sh(orig.discountPaise), netPaise: sh(orig.netPaise), taxPaise: sh(orig.taxPaise), costPaise: sh(orig.costPaise),
        ownerAmountPaise: orig.ownerAmountPaise !== undefined ? sh(orig.ownerAmountPaise) : undefined,
      };
      items.push(it);
      saleItems.push(it.kind === 'consignment'
        ? { kind: 'consignment', amount: it.netPaise, ownerId: it.ownerId ?? '', ownerAmount: it.ownerAmountPaise ?? 0, consignmentId: it.consignmentId ?? null }
        : { kind: 'owned', amount: it.netPaise, cost: it.costPaise, productId: it.productId });
    }
    if (!items.length) throw new Invalid('items', 'required');
    const refunds = checkPayments(r.refunds);
    const net = sumBy(items, (i) => i.netPaise), tax = sumBy(items, (i) => i.taxPaise), total = add(net, tax);
    const refunded = paid(refunds);
    if (refunded > total) throw new Invalid('refunds', 'exceeds_total');
    if (!sale.partyId && refunded !== total) throw new Invalid('refunds', 'customer_required');
    const docId = r.opId, entryId = `${r.opId}-je`;
    const entry = PostingRules.saleReturn(metaOf(ctx, entryId, r.date, docId, `Return for ${sale.number}`, division),
      { customerId: sale.partyId, items: saleItems, tax, refunds });
    await ctx.repo.commit({
      opId: r.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'sale.return', entries: [entry],
      documents: [{
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'sale_return', date: r.date, number: `${sale.number}-R`,
        partyId: sale.partyId, journalEntryId: entryId, refId: sale.id, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
        body: { saleId: sale.id, saleNumber: sale.number ?? '', items, netPaise: net, taxPaise: tax, totalPaise: total, refunds, creditPaise: sub(total, refunded), reason: r.reason.trim() },
      }],
      audit: { recordType: 'sale', recordId: sale.id, after: { returnTotal: total, refunded }, reason: r.reason.trim() || null },
    });
    return { id: docId, total, refunded };
  });
}

const partyOf = async (ctx: Ctx, id: string) => {
  const p = await ctx.repo.getRecord<'party'>(id);
  if (!p || p.kind !== 'party') throw new Invalid('party', 'required');
  return p;
};

/** Customer pays dues (optionally against one invoice). Cannot exceed what they owe. */
export function receivePayment(ctx: Ctx, p: { opId: string; customerId: string; payments: Payment[]; invoiceId?: string | null; date: EpochDay; note?: string }) {
  return run(async () => {
    if (!canPostEntry(ctx.role, 'customer_receipt')) throw deny();
    checkDate(ctx, p.date);
    const payments = checkPayments(p.payments);
    const amount = paid(payments);
    if (amount <= 0) throw new Invalid('amount', 'required');
    const c = await partyOf(ctx, p.customerId);
    // The payment settles only the chosen division's balance (never the other division's).
    const division = txDivision(ctx);
    if (p.invoiceId) {
      const inv = await ctx.repo.getDocument(p.invoiceId);
      if (inv && inv.division !== division) throw new Invalid('invoice', 'wrong_division');
    }
    const due = await balances.customerDue(ctx.repo, ctx.businessId, c.id, division);
    if (amount > due) throw new Invalid('amount', 'exceeds_due');
    const e = PostingRules.customerReceipt(metaOf(ctx, p.opId, p.date, p.invoiceId ?? null, p.note?.trim() || `Payment from ${c.data.name}`, division), c.id, payments, p.invoiceId ?? null);
    await ctx.repo.commit({
      opId: p.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'payment.receive', entries: [e],
      audit: { recordType: 'party', recordId: c.id, after: { amount, invoiceId: p.invoiceId ?? null } },
    });
    return { id: p.opId, amount, remaining: sub(due, amount) };
  });
}

/** Advance against an order: a liability (customer advances), not revenue. */
export function takeAdvance(ctx: Ctx, p: { opId: string; customerId: string; payments: Payment[]; orderId?: string | null; date: EpochDay }) {
  return run(async () => {
    if (!canPostEntry(ctx.role, 'customer_receipt')) throw deny();
    checkDate(ctx, p.date);
    const payments = checkPayments(p.payments);
    if (paid(payments) <= 0) throw new Invalid('amount', 'required');
    const c = await partyOf(ctx, p.customerId);
    const division = txDivision(ctx);
    const e = PostingRules.customerAdvance(metaOf(ctx, p.opId, p.date, p.orderId ?? null, `Advance from ${c.data.name}`, division), c.id, payments, p.orderId ?? null);
    await ctx.repo.commit({
      opId: p.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'payment.advance', entries: [e],
      audit: { recordType: 'party', recordId: c.id, after: { amount: paid(payments), orderId: p.orderId ?? null } },
    });
    return { id: p.opId };
  });
}

/** Pays money back to a customer from their credit balance or unused advance. */
export function refundCustomer(ctx: Ctx, p: { opId: string; customerId: string; payments: Payment[]; from: 'receivable' | 'advance'; date: EpochDay; note?: string }) {
  return run(async () => {
    if (!canPostEntry(ctx.role, 'refund')) throw deny();
    checkDate(ctx, p.date);
    const payments = checkPayments(p.payments);
    const amount = paid(payments);
    if (amount <= 0) throw new Invalid('amount', 'required');
    const c = await partyOf(ctx, p.customerId);
    const division = txDivision(ctx);
    const available = p.from === 'advance'
      ? await balances.customerAdvance(ctx.repo, ctx.businessId, c.id, division)
      : -(await balances.customerDue(ctx.repo, ctx.businessId, c.id, division)) || 0;
    if (amount > available) throw new Invalid('amount', 'exceeds_due');
    const e = PostingRules.refund(metaOf(ctx, p.opId, p.date, null, p.note?.trim() || `Refund to ${c.data.name}`, division), c.id, payments, p.from);
    await ctx.repo.commit({
      opId: p.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'payment.refund', entries: [e],
      audit: { recordType: 'party', recordId: c.id, after: { amount, from: p.from } },
    });
    return { id: p.opId };
  });
}
