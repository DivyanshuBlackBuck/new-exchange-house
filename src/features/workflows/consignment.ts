import { ACCOUNTS, type Division } from '@/features/accounting/ledger';
import { type Payment, PostingRules } from '@/features/accounting/postingRules';
import { type BusinessDocument, type BusinessRecord, type ConsignmentBody, type Condition, type ProductData, CONDITIONS } from '@/features/documents/types';
import { MAIN_BRANCH_ID } from '@/types/models';
import { can, canCreateDoc, canEditRecord, canPostEntry } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import { newId } from '@/utils/ids';
import { type Paise, add, mul, sub, sumBy } from '@/utils/money';
import { balances } from './balances';
import { emptyParty, emptyProduct, nextRecord, validateParty, validateProduct } from './catalog';
import { type Ctx, Invalid, assertDivision, checkDate, checkPayments, checkText, deny, metaOf, nowOf, paid, run, txDivision } from './context';

export interface ConsignmentInput {
  opId: string; date: EpochDay; number: string;
  ownerId: string | null; newOwner?: { name: string; phone: string; address: string } | null;
  product: { name: string; categoryId: string | null; condition: Condition; description: string; taxBps: number };
  qty: number;
  /** What the owner receives per unit sold (e.g. ₹1,000). */
  ownerAmountPerUnitPaise: Paise;
  /** Shop's asking price per unit (e.g. ₹1,500). */
  expectedPricePaise: Paise;
  terms: string;
}

/**
 * Accepts goods from an owner to sell on their behalf. The goods are NOT shop inventory and are
 * not an expense or liability yet: nothing is posted to the ledger until they sell.
 */
export function createConsignment(ctx: Ctx, c: ConsignmentInput) {
  return run(async () => {
    if (!can(ctx.role, 'manage_consignment') || !canCreateDoc(ctx.role, 'consignment_intake') || !canEditRecord(ctx.role, 'product')) throw deny();
    const division = txDivision(ctx);
    checkDate(ctx, c.date);
    checkText('terms', c.terms, 500);
    if (!CONDITIONS.includes(c.product.condition)) throw new Invalid('condition', 'invalid_format');
    if (!Number.isSafeInteger(c.qty) || c.qty <= 0 || c.qty > 1000) throw new Invalid('qty', 'invalid_format');
    if (!Number.isSafeInteger(c.ownerAmountPerUnitPaise) || c.ownerAmountPerUnitPaise <= 0) throw new Invalid('ownerAmount', 'required');
    if (!Number.isSafeInteger(c.expectedPricePaise) || c.expectedPricePaise < 0) throw new Invalid('price', 'negative');
    const records: BusinessRecord[] = [];
    let owner: BusinessRecord<'party'> | null;
    if (c.newOwner?.name.trim()) {
      const d = { ...emptyParty('owner', c.newOwner.name.trim(), c.newOwner.phone.trim()), address: c.newOwner.address.trim() };
      validateParty(d);
      owner = nextRecord(ctx, 'party', newId(), d, true, null);
      records.push(owner);
    } else {
      owner = c.ownerId ? await ctx.repo.getRecord<'party'>(c.ownerId) : null;
      if (!owner || owner.kind !== 'party') throw new Invalid('owner', 'required');
    }
    const docId = c.opId, productId = newId();
    const pd: ProductData = {
      ...emptyProduct(), name: c.product.name.trim(), categoryId: c.product.categoryId, condition: c.product.condition,
      description: c.product.description.trim(), taxBps: c.product.taxBps, ownership: 'consignment', pricePaise: c.expectedPricePaise,
      costPaise: 0, sourcePartyId: owner.id, consignmentId: docId, division,
    };
    validateProduct(pd);
    records.push(nextRecord(ctx, 'product', productId, pd, true, null));
    const body: ConsignmentBody = {
      productId, productName: pd.name, ownerName: owner.data.name, ownerPhone: owner.data.phone, qty: c.qty, condition: pd.condition,
      ownerAmountPerUnitPaise: c.ownerAmountPerUnitPaise, expectedPricePaise: c.expectedPricePaise, terms: c.terms.trim(),
    };
    await ctx.repo.commit({
      opId: c.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'consignment.create', records,
      documents: [{
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'consignment_intake', date: c.date, number: c.number,
        partyId: owner.id, journalEntryId: null, refId: null, body, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
      }],
      audit: { recordType: 'consignment', recordId: docId, after: { product: pd.name, owner: owner.data.name, ownerAmount: c.ownerAmountPerUnitPaise, qty: c.qty } },
    });
    return { id: docId, productId };
  });
}

/** Unsold consignment goods handed back to their owner (quantity only — no money involved). */
export function returnConsignment(ctx: Ctx, r: { opId: string; consignmentId: string; qty: number; reason: string; date: EpochDay }) {
  return run(async () => {
    if (!can(ctx.role, 'manage_consignment') || !canCreateDoc(ctx.role, 'consignment_return')) throw deny();
    checkDate(ctx, r.date);
    checkText('reason', r.reason, 300);
    const intake = await ctx.repo.getDocument<'consignment_intake'>(r.consignmentId);
    if (!intake || intake.docType !== 'consignment_intake' || intake.voided) throw new Invalid('consignment', 'required');
    const division = assertDivision(ctx, intake.division);
    if (!Number.isSafeInteger(r.qty) || r.qty <= 0) throw new Invalid('qty', 'invalid_format');
    const b = intake.body as ConsignmentBody;
    await ctx.repo.commit({
      opId: r.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'consignment.return',
      documents: [{
        id: r.opId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'consignment_return', date: r.date, number: intake.number,
        partyId: intake.partyId, journalEntryId: null, refId: intake.id, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
        body: { consignmentId: intake.id, productId: b.productId, productName: b.productName, qty: r.qty, reason: r.reason.trim() },
      }],
      stockChecks: [{ productId: b.productId, required: r.qty }],
      audit: { recordType: 'consignment', recordId: intake.id, after: { returnedQty: r.qty }, reason: r.reason.trim() || null },
    });
    return { id: r.opId };
  });
}

/**
 * Pays a consignment owner. This SETTLES the owner payable (a liability); it is not an expense.
 * Cannot exceed what is owed for that consignment (or the owner's total when none is chosen).
 */
export function payOwner(ctx: Ctx, p: { opId: string; ownerId: string; consignmentId: string | null; payments: Payment[]; date: EpochDay; note?: string }) {
  return run(async () => {
    if (!canPostEntry(ctx.role, 'consignment_payout')) throw deny();
    checkDate(ctx, p.date);
    const payments = checkPayments(p.payments);
    const amount = paid(payments);
    if (amount <= 0) throw new Invalid('amount', 'required');
    const owner = await ctx.repo.getRecord<'party'>(p.ownerId);
    if (!owner || owner.kind !== 'party') throw new Invalid('owner', 'required');
    // Paid in the consignment's own division (or the chosen division for an owner-level payout).
    let division: Division;
    if (p.consignmentId) {
      const intake = await ctx.repo.getDocument(p.consignmentId);
      division = assertDivision(ctx, intake?.division);
    } else division = txDivision(ctx);
    const due = await balances.ownerDue(ctx.repo, ctx.businessId, owner.id, p.consignmentId, division);
    if (amount > due) throw new Invalid('amount', 'exceeds_due');
    // Without a chosen consignment, the payout settles the owner's oldest open consignments first,
    // so every item's own balance stays correct.
    let allocation: string | null | { consignmentId: string | null; amount: Paise }[] = p.consignmentId;
    if (!p.consignmentId) {
      const intakes = (await ctx.repo.listDocuments(ctx.businessId, { types: ['consignment_intake'], partyId: owner.id, division }))
        .sort((a, b) => a.date - b.date || a.createdAtMillis - b.createdAtMillis);
      const byTag = new Map((await ctx.repo.tagNets(ctx.businessId, ACCOUNTS.OWNER_PAYABLE.code, owner.id, division)).map((r) => [r.tag, -r.netPaise]));
      let left = amount;
      const parts: { consignmentId: string | null; amount: Paise }[] = [];
      for (const d of intakes) {
        const due = byTag.get(d.id) ?? 0;
        if (left <= 0 || due <= 0) continue;
        const take = Math.min(left, due);
        parts.push({ consignmentId: d.id, amount: take });
        left = sub(left, take);
      }
      if (left > 0) parts.push({ consignmentId: null, amount: left });
      allocation = parts;
    }
    const e = PostingRules.consignmentPayout(metaOf(ctx, p.opId, p.date, p.consignmentId, p.note?.trim() || `Payout to ${owner.data.name}`, division), owner.id, payments, allocation);
    await ctx.repo.commit({
      opId: p.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'consignment.payout', entries: [e],
      audit: { recordType: 'consignment', recordId: p.consignmentId ?? owner.id, after: { amount, remaining: sub(due, amount) } },
    });
    return { id: p.opId, remaining: sub(due, amount) };
  });
}

export type ConsignmentStatus = 'in_stock' | 'partly_sold' | 'sold_unpaid' | 'partly_paid' | 'settled' | 'returned' | 'voided';
export interface ConsignmentSummary {
  doc: BusinessDocument<'consignment_intake'> & { voided: boolean };
  qty: number; inStock: number; soldQty: number; returnedQty: number;
  /** Owner's share of sales so far (net of returns). */
  ownerEarned: Paise; paidOut: Paise; outstanding: Paise;
  /** Shop commission earned on this consignment. */
  commission: Paise;
  status: ConsignmentStatus;
}

/** Live status of one consignment, from stock movements and the ledger (never stored). */
export async function consignmentSummary(ctx: Ctx, id: string): Promise<ConsignmentSummary | null> {
  const doc = await ctx.repo.getDocument<'consignment_intake'>(id);
  if (!doc || doc.docType !== 'consignment_intake') return null;
  const b = doc.body as ConsignmentBody;
  const inStock = await ctx.repo.stockOf(ctx.businessId, b.productId);
  const returns = await ctx.repo.listDocuments(ctx.businessId, { types: ['consignment_return'], refId: id });
  const returnedQty = sumBy(returns.filter((r) => !r.voided), (r) => (r.body as { qty: number }).qty);
  const soldQty = doc.voided ? 0 : b.qty - Math.max(0, inStock) - returnedQty;
  const lines = await ctx.repo.lines(ctx.businessId, { accounts: [ACCOUNTS.OWNER_PAYABLE.code, ACCOUNTS.CONSIGNMENT_COMMISSION.code], tag: id });
  let ownerNet = 0, paidOut = 0, commission = 0;
  for (const l of lines) {
    if (l.accountCode === ACCOUNTS.OWNER_PAYABLE.code) {
      ownerNet = add(ownerNet, sub(l.creditPaise, l.debitPaise));
      if (l.entryType === 'consignment_payout' && !l.reversed) paidOut = add(paidOut, l.debitPaise);
    } else commission = add(commission, sub(l.creditPaise, l.debitPaise));
  }
  const outstanding = ownerNet;
  const ownerEarned = add(outstanding, paidOut);
  const status: ConsignmentStatus = doc.voided ? 'voided'
    : soldQty <= 0 ? (inStock <= 0 && returnedQty > 0 ? 'returned' : 'in_stock')
      : outstanding > 0 ? (paidOut > 0 ? 'partly_paid' : inStock > 0 ? 'partly_sold' : 'sold_unpaid')
        : inStock > 0 ? 'partly_sold' : 'settled';
  return { doc, qty: b.qty, inStock, soldQty, returnedQty, ownerEarned, paidOut, outstanding, commission, status };
}

export const expectedOwnerTotal = (b: ConsignmentBody) => mul(b.ownerAmountPerUnitPaise, b.qty);
