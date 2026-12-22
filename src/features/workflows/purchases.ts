import { type Payment, PostingRules } from '@/features/accounting/postingRules';
import {
  type BusinessRecord, type Condition, type DocItem, type PartyData, type ProductData, type PurchaseBody, type RefurbishmentBody, type SecondHandBody,
  type SecondHandItem, CONDITIONS, ITEM_STATUSES, MAX_DOC_ITEMS, REPAIR_CATEGORIES, partyRoles,
} from '@/features/documents/types';
import { averageCost, taxOn } from '@/features/sales/pricing';
import { MAIN_BRANCH_ID } from '@/types/models';
import { can, canCreateDoc, canEditRecord, canPostEntry } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import { newId } from '@/utils/ids';
import { type Paise, add, allocate, mul, mulDivRound, sub, sumBy } from '@/utils/money';
import { balances } from './balances';
import { divisionOfProduct, emptyParty, emptyProduct, nextRecord, validateParty, validateProduct } from './catalog';
import { type Ctx, Invalid, assertDivision, checkDate, checkPayments, checkText, deny, metaOf, nowOf, paid, run, txDivision } from './context';
import { returnedQtyOf } from './documents';

export interface PurchaseLine {
  /** Existing product, or null with `newProduct` to create it on this bill. */
  productId: string | null;
  newProduct?: ProductData | null;
  qty: number;
  unitCostPaise: Paise;
  /** GST on the purchase (claimable input credit). */
  taxBps: number;
}

async function resolveParty(ctx: Ctx, kind: PartyData['kind'], id: string | null, fresh: { name: string; phone: string; address?: string } | null | undefined, records: BusinessRecord[]) {
  if (fresh?.name.trim()) {
    const data = { ...emptyParty(kind, fresh.name.trim(), fresh.phone.trim()), address: (fresh.address ?? '').trim() };
    validateParty(data);
    const r = nextRecord(ctx, 'party', newId(), data, true, null);
    records.push(r);
    return r;
  }
  const p = id ? await ctx.repo.getRecord<'party'>(id) : null;
  if (!p || p.kind !== 'party') throw new Invalid('party', 'required');
  return p;
}

/**
 * Supplier purchase (cash or credit). Goods + transport/loading/other costs become inventory (an
 * asset — never an expense). Each product's average cost is updated. GST paid is input credit.
 */
export function createPurchase(ctx: Ctx, p: {
  opId: string; date: EpochDay; supplierId: string | null; newSupplier?: { name: string; phone: string } | null; billNumber: string;
  lines: PurchaseLine[]; extraCostPaise: Paise; payments: Payment[]; notes?: string;
}) {
  return run(async () => {
    if (!can(ctx.role, 'manage_purchases') || !canCreateDoc(ctx.role, 'purchase') || !canPostEntry(ctx.role, 'purchase') || !canEditRecord(ctx.role, 'product')) throw deny();
    const division = txDivision(ctx);
    checkDate(ctx, p.date);
    checkText('billNumber', p.billNumber, 40);
    checkText('notes', p.notes ?? '', 500);
    if (!p.lines.length) throw new Invalid('items', 'required');
    if (p.lines.length > MAX_DOC_ITEMS) throw new Invalid('items', 'too_many_items');
    if (!Number.isSafeInteger(p.extraCostPaise) || p.extraCostPaise < 0) throw new Invalid('extra', 'negative');
    const records: BusinessRecord[] = [];
    const supplier = await resolveParty(ctx, 'supplier', p.supplierId, p.newSupplier, records);
    const payments = checkPayments(p.payments);
    const stock = await ctx.repo.stockMap(ctx.businessId);

    const resolved = await Promise.all(p.lines.map(async (l, i) => {
      if (!Number.isSafeInteger(l.qty) || l.qty <= 0 || l.qty > 100_000) throw new Invalid(`item:${i}`, 'invalid_format');
      if (!Number.isSafeInteger(l.unitCostPaise) || l.unitCostPaise < 0) throw new Invalid(`item:${i}`, 'negative');
      if (!Number.isSafeInteger(l.taxBps) || l.taxBps < 0 || l.taxBps > 2800) throw new Invalid(`item:${i}`, 'invalid_format');
      if (l.productId) {
        const prod = await ctx.repo.getRecord<'product'>(l.productId);
        if (!prod || prod.kind !== 'product') throw new Invalid(`item:${i}`, 'required');
        if (prod.data.ownership === 'consignment') throw new Invalid(`item:${i}`, 'invalid_format');
        // Stock is bought into its own division only.
        if ((await divisionOfProduct(ctx, prod.id)) !== division) throw new Invalid(`item:${i}`, 'wrong_division');
        return { line: l, prod, isNew: false };
      }
      if (!l.newProduct) throw new Invalid(`item:${i}`, 'required');
      const d: ProductData = { ...emptyProduct(), ...l.newProduct, name: l.newProduct.name.trim(), ownership: division === 'NEW' ? 'new' : 'second_hand', division };
      validateProduct(d);
      return { line: l, prod: nextRecord(ctx, 'product', newId(), d, true, null), isNew: true };
    }));
    if (new Set(resolved.map((r) => r.prod.id)).size !== resolved.length) throw new Invalid('items', 'duplicate');

    const goods = resolved.map((r) => mul(r.line.unitCostPaise, r.line.qty));
    const extraShares = allocate(p.extraCostPaise, goods);
    const items: DocItem[] = resolved.map((r, i) => ({
      productId: r.prod.id, name: r.prod.data.name, qty: r.line.qty, unitPaise: r.line.unitCostPaise, discountPaise: 0, netPaise: goods[i],
      taxBps: r.line.taxBps, taxPaise: taxOn(goods[i], r.line.taxBps), costPaise: add(goods[i], extraShares[i]), kind: 'owned',
    }));
    for (const [i, r] of resolved.entries()) {
      const onHand = r.isNew ? 0 : stock.get(r.prod.id) ?? 0;
      const cost = averageCost(onHand, r.prod.data.costPaise, r.line.qty, items[i].costPaise);
      records.push(nextRecord(ctx, 'product', r.prod.id, { ...r.prod.data, costPaise: cost }, r.prod.active, r.isNew ? null : r.prod));
    }
    const goodsTotal = sumBy(goods, (g) => g), tax = sumBy(items, (i) => i.taxPaise);
    const total = add(add(goodsTotal, p.extraCostPaise), tax);
    if (total <= 0) throw new Invalid('items', 'required');
    if (paid(payments) > total) throw new Invalid('payments', 'exceeds_total');
    const docId = p.opId, entryId = `${p.opId}-je`;
    const entry = PostingRules.purchase(metaOf(ctx, entryId, p.date, docId, `Purchase ${p.billNumber || ''} ${supplier.data.name}`.trim(), division), {
      supplierId: supplier.id, goodsCost: goodsTotal, extraCosts: p.extraCostPaise, claimableTax: tax, payments,
      inventory: items.map((i) => ({ productId: i.productId, cost: i.costPaise })),
    });
    const body: PurchaseBody = {
      billNumber: p.billNumber.trim(), items, goodsPaise: goodsTotal, extraCostPaise: p.extraCostPaise, taxPaise: tax, totalPaise: total,
      payments, duePaise: sub(total, paid(payments)), supplierName: supplier.data.name, notes: (p.notes ?? '').trim(),
    };
    await ctx.repo.commit({
      opId: p.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'purchase.create', records, entries: [entry],
      documents: [{
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'purchase', date: p.date, number: p.billNumber.trim() || null,
        partyId: supplier.id, journalEntryId: entryId, refId: null, body, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
      }],
      audit: { recordType: 'purchase', recordId: docId, after: { total, paid: paid(payments), supplier: supplier.data.name } },
    });
    return { id: docId, total, due: body.duePaise };
  });
}

const share = (v: Paise, before: number, qty: number, whole: number) =>
  sub(qty + before === whole ? v : mulDivRound(v, before + qty, whole), mulDivRound(v, before, whole));

/** Goods sent back to the supplier at the cost they were bought for. */
export function createPurchaseReturn(ctx: Ctx, r: { opId: string; purchaseId: string; date: EpochDay; lines: { productId: string; qty: number }[]; refunds: Payment[]; reason: string }) {
  return run(async () => {
    if (!canCreateDoc(ctx.role, 'purchase_return') || !canPostEntry(ctx.role, 'purchase_return')) throw deny();
    checkDate(ctx, r.date);
    checkText('reason', r.reason, 300);
    const pur = await ctx.repo.getDocument<'purchase'>(r.purchaseId);
    if (!pur || pur.docType !== 'purchase') throw new Invalid('purchase', 'required');
    if (pur.voided) throw new Invalid('purchase', 'already_voided');
    const division = assertDivision(ctx, pur.division);
    const before = await returnedQtyOf(ctx, pur.id, 'purchase_return');
    const items: DocItem[] = [];
    for (const l of r.lines.filter((x) => x.qty > 0)) {
      const o = pur.body.items.find((i) => i.productId === l.productId);
      if (!o || !Number.isSafeInteger(l.qty)) throw new Invalid('items', 'not_returnable');
      const done = before.get(l.productId) ?? 0;
      if (l.qty > o.qty - done) throw new Invalid(`item:${l.productId}`, 'not_returnable');
      const sh = (v: Paise) => share(v, done, l.qty, o.qty);
      items.push({ ...o, qty: l.qty, netPaise: sh(o.netPaise), taxPaise: sh(o.taxPaise), costPaise: sh(o.costPaise) });
    }
    if (!items.length) throw new Invalid('items', 'required');
    const refunds = checkPayments(r.refunds);
    const cost = sumBy(items, (i) => i.costPaise), tax = sumBy(items, (i) => i.taxPaise), total = add(cost, tax);
    if (paid(refunds) > total) throw new Invalid('refunds', 'exceeds_total');
    const docId = r.opId, entryId = `${r.opId}-je`;
    const entry = PostingRules.purchaseReturn(metaOf(ctx, entryId, r.date, pur.id, `Return to supplier ${pur.number ?? ''}`.trim(), division), {
      supplierId: pur.partyId ?? '', inventory: items.map((i) => ({ productId: i.productId, cost: i.costPaise })), tax, refunds,
    });
    await ctx.repo.commit({
      opId: r.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'purchase.return', entries: [entry],
      documents: [{
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'purchase_return', date: r.date, number: pur.number ? `${pur.number}-R` : null,
        partyId: pur.partyId, journalEntryId: entryId, refId: pur.id, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
        body: { purchaseId: pur.id, billNumber: pur.number ?? '', items, costPaise: cost, taxPaise: tax, totalPaise: total, refunds, reason: r.reason.trim() },
      }],
      stockChecks: items.map((i) => ({ productId: i.productId, required: i.qty })),
      audit: { recordType: 'purchase', recordId: pur.id, after: { returnTotal: total }, reason: r.reason.trim() || null },
    });
    return { id: docId, total };
  });
}

/** Pays a supplier or second-hand seller. Cannot exceed what is owed. */
export function paySupplier(ctx: Ctx, p: { opId: string; supplierId: string; payments: Payment[]; billId?: string | null; date: EpochDay; note?: string }) {
  return run(async () => {
    if (!canPostEntry(ctx.role, 'supplier_payment')) throw deny();
    checkDate(ctx, p.date);
    const payments = checkPayments(p.payments);
    const amount = paid(payments);
    if (amount <= 0) throw new Invalid('amount', 'required');
    const s = await ctx.repo.getRecord<'party'>(p.supplierId);
    if (!s || s.kind !== 'party') throw new Invalid('party', 'required');
    // Paid from (and settles) the chosen division's balance only.
    const division = txDivision(ctx);
    if (p.billId) {
      const bill = await ctx.repo.getDocument(p.billId);
      if (bill && bill.division !== division) throw new Invalid('bill', 'wrong_division');
    }
    const due = await balances.supplierDue(ctx.repo, ctx.businessId, s.id, division);
    if (amount > due) throw new Invalid('amount', 'exceeds_due');
    const e = PostingRules.supplierPayment(metaOf(ctx, p.opId, p.date, p.billId ?? null, p.note?.trim() || `Payment to ${s.data.name}`, division), s.id, payments, p.billId ?? null);
    await ctx.repo.commit({
      opId: p.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'payment.supplier', entries: [e],
      audit: { recordType: 'party', recordId: s.id, after: { amount, billId: p.billId ?? null } },
    });
    return { id: p.opId, remaining: sub(due, amount) };
  });
}

export interface SecondHandItemInput {
  name: string; categoryId: string | null; condition: Condition; description: string;
  /** Expected selling price. */
  pricePaise: Paise; taxBps: number;
  purchasePaise: Paise; repairPaise: Paise; transportPaise: Paise; loadingPaise: Paise; otherPaise: Paise;
}
export interface SecondHandInput {
  opId: string; date: EpochDay; number: string;
  sellerId: string | null; newSeller?: { name: string; phone: string; address: string } | null; sellerIdRef: string;
  /** One or more items bought from this seller; each becomes its own unique stock item. */
  items: SecondHandItemInput[];
  payments: Payment[]; notes?: string;
}

const itemCost = (i: SecondHandItemInput) => sumBy([i.purchasePaise, i.repairPaise, i.transportPaise, i.loadingPaise, i.otherPaise], (x) => x);

/**
 * Buys used furniture from a person (OLD division only). Each item becomes a unique, SHOP-OWNED
 * stock item at its full acquisition cost (price + repair + transport + loading + other).
 * Separate from consignment: the shop owns these goods.
 */
export function createSecondHandPurchase(ctx: Ctx, s: SecondHandInput) {
  return run(async () => {
    if (!can(ctx.role, 'manage_purchases') || !canCreateDoc(ctx.role, 'second_hand_purchase') || !canPostEntry(ctx.role, 'second_hand_purchase')
      || !canEditRecord(ctx.role, 'product')) throw deny();
    const division = txDivision(ctx);
    if (division !== 'OLD') throw new Invalid('division', 'wrong_division');
    checkDate(ctx, s.date);
    checkText('sellerIdRef', s.sellerIdRef, 40);
    checkText('notes', s.notes ?? '', 500);
    if (!s.items.length) throw new Invalid('items', 'required');
    if (s.items.length > MAX_DOC_ITEMS) throw new Invalid('items', 'too_many_items');
    for (const [n, i] of s.items.entries()) {
      if (!CONDITIONS.includes(i.condition)) throw new Invalid(`item:${n}`, 'invalid_format');
      const parts = [i.purchasePaise, i.repairPaise, i.transportPaise, i.loadingPaise, i.otherPaise, i.pricePaise];
      if (parts.some((v) => !Number.isSafeInteger(v) || v < 0)) throw new Invalid(`item:${n}`, 'negative');
      if (i.purchasePaise <= 0) throw new Invalid(`item:${n}`, 'required');
    }
    const records: BusinessRecord[] = [];
    const seller = await resolveParty(ctx, 'seller', s.sellerId, s.newSeller, records);
    const payments = checkPayments(s.payments);
    const products = s.items.map((i) => {
      const pd: ProductData = {
        ...emptyProduct(), name: i.name.trim(), categoryId: i.categoryId, condition: i.condition, description: i.description.trim(), pricePaise: i.pricePaise,
        taxBps: i.taxBps, ownership: 'second_hand', costPaise: itemCost(i), sourcePartyId: seller.id, unit: 'pcs', division, itemStatus: 'purchased',
      };
      validateProduct(pd);
      return nextRecord(ctx, 'product', newId(), pd, true, null);
    });
    records.push(...products);
    const totalCost = sumBy(s.items, itemCost);
    if (paid(payments) > totalCost) throw new Invalid('payments', 'exceeds_total');
    const docId = s.opId, entryId = `${s.opId}-je`;
    const sum = (k: keyof SecondHandItemInput) => sumBy(s.items, (i) => i[k] as Paise);
    const entry = PostingRules.secondHandPurchase(metaOf(ctx, entryId, s.date, docId, `Used items from ${seller.data.name}`, division), {
      sellerId: seller.id, purchasePrice: sum('purchasePaise'), repairCost: sum('repairPaise'), transportCost: sum('transportPaise'),
      loadingCost: sum('loadingPaise'), otherCost: sum('otherPaise'), payments,
      inventory: products.map((p, n) => ({ productId: p.id, cost: itemCost(s.items[n]) })),
    });
    const items: SecondHandItem[] = products.map((p, n) => {
      const i = s.items[n];
      return { productId: p.id, productName: p.data.name, condition: i.condition, purchasePaise: i.purchasePaise, repairPaise: i.repairPaise,
        transportPaise: i.transportPaise, loadingPaise: i.loadingPaise, otherPaise: i.otherPaise, totalCostPaise: itemCost(i), expectedPricePaise: i.pricePaise };
    });
    const first = items[0];
    const body: SecondHandBody = {
      items, productId: first.productId, productName: items.length > 1 ? `${first.productName} +${items.length - 1}` : first.productName,
      sellerName: seller.data.name, sellerPhone: seller.data.phone, sellerAddress: seller.data.address, sellerIdRef: s.sellerIdRef.trim(),
      condition: first.condition, purchasePaise: sum('purchasePaise'), repairPaise: sum('repairPaise'), transportPaise: sum('transportPaise'),
      loadingPaise: sum('loadingPaise'), otherPaise: sum('otherPaise'), totalCostPaise: totalCost, expectedPricePaise: sum('pricePaise'),
      payments, duePaise: sub(totalCost, paid(payments)), notes: (s.notes ?? '').trim(),
    };
    await ctx.repo.commit({
      opId: s.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'second_hand.create', records, entries: [entry],
      documents: [{
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'second_hand_purchase', date: s.date, number: s.number,
        partyId: seller.id, journalEntryId: entryId, refId: null, body, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
      }],
      audit: { recordType: 'second_hand_purchase', recordId: docId, after: { items: items.length, cost: totalCost, seller: seller.data.name } },
    });
    return { id: docId, productIds: products.map((p) => p.id), productId: products[0].id, totalCost };
  });
}

export interface RefurbishmentInput {
  opId: string; date: EpochDay; productId: string; category: RefurbishmentBody['category']; details: string;
  vendorId: string | null; newVendor?: { name: string; phone: string } | null;
  repairPaise: Paise; polishPaise: Paise; materialPaise: Paise; transportPaise: Paise; otherPaise: Paise;
  payments: Payment[];
}

/**
 * Repair / polishing / material / transport for ONE used item after purchase. The cost is added
 * to that item's cost (inventory), so it is counted once — in the item's profit when it sells —
 * and never also as a shop expense. Only for unsold OLD-division items.
 */
export function recordRefurbishment(ctx: Ctx, r: RefurbishmentInput) {
  return run(async () => {
    if (!can(ctx.role, 'manage_purchases') || !canCreateDoc(ctx.role, 'refurbishment') || !canPostEntry(ctx.role, 'refurbishment') || !canEditRecord(ctx.role, 'product')) throw deny();
    checkDate(ctx, r.date);
    checkText('details', r.details, 300);
    if (!(REPAIR_CATEGORIES as readonly string[]).includes(r.category)) throw new Invalid('category', 'invalid_format');
    const p = await ctx.repo.getRecord<'product'>(r.productId);
    if (!p || p.kind !== 'product') throw new Invalid('product', 'required');
    const division = assertDivision(ctx, await divisionOfProduct(ctx, p.id));
    if (division !== 'OLD' || p.data.ownership !== 'second_hand') throw new Invalid('product', 'wrong_division');
    if ((await ctx.repo.stockOf(ctx.businessId, p.id)) <= 0) throw new Invalid('product', 'already_sold');
    const costs = [r.repairPaise, r.polishPaise, r.materialPaise, r.transportPaise, r.otherPaise];
    if (costs.some((v) => !Number.isSafeInteger(v) || v < 0)) throw new Invalid('amount', 'negative');
    const total = sumBy(costs, (x) => x);
    if (total <= 0) throw new Invalid('amount', 'required');
    const payments = checkPayments(r.payments);
    if (paid(payments) > total) throw new Invalid('payments', 'exceeds_total');
    const records: BusinessRecord[] = [];
    const due = sub(total, paid(payments));
    let vendor: BusinessRecord<'party'> | null = null;
    if (r.newVendor?.name.trim() || r.vendorId) vendor = await resolveParty(ctx, 'supplier', r.vendorId, r.newVendor, records);
    if (vendor && !partyRoles(vendor.data).includes('repair_vendor')) {
      const withRole = { ...vendor.data, roles: [...partyRoles(vendor.data), 'repair_vendor' as const] };
      const existing = records.find((x) => x.id === vendor!.id);
      if (existing) existing.data = withRole; else records.push(nextRecord(ctx, 'party', vendor.id, withRole, vendor.active, vendor));
    }
    if (due > 0 && !vendor) throw new Invalid('vendor', 'required');
    // The item's cost grows by exactly this amount (quantity is 1 for used items).
    records.push(nextRecord(ctx, 'product', p.id, { ...p.data, costPaise: add(p.data.costPaise, total) }, p.active, p));
    const docId = r.opId, entryId = `${r.opId}-je`;
    const entry = PostingRules.refurbishment(metaOf(ctx, entryId, r.date, docId, `Repair: ${p.data.name}`, division),
      { productId: p.id, total, vendorId: vendor?.id ?? null, payments });
    const body: RefurbishmentBody = {
      productId: p.id, productName: p.data.name, category: r.category, details: r.details.trim(), vendorName: vendor?.data.name ?? '',
      repairPaise: r.repairPaise, polishPaise: r.polishPaise, materialPaise: r.materialPaise, transportPaise: r.transportPaise, otherPaise: r.otherPaise,
      totalPaise: total, payments, duePaise: due,
    };
    await ctx.repo.commit({
      opId: r.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'refurbishment.create', records, entries: [entry],
      documents: [{
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'refurbishment', date: r.date, number: null,
        partyId: vendor?.id ?? null, journalEntryId: entryId, refId: p.id, body, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
      }],
      audit: { recordType: 'product', recordId: p.id, after: { repairCost: total, newCost: p.data.costPaise + total } },
    });
    return { id: docId, total, newCost: add(p.data.costPaise, total) };
  });
}

/** Sets the status of an unsold OLD-division item (purchased → under repair → ready → reserved). */
export function setItemStatus(ctx: Ctx, opId: string, productId: string, status: (typeof ITEM_STATUSES)[number]) {
  return run(async () => {
    if (!canEditRecord(ctx.role, 'product') || (!can(ctx.role, 'manage_inventory') && !can(ctx.role, 'manage_purchases'))) throw deny();
    if (!(ITEM_STATUSES as readonly string[]).includes(status)) throw new Invalid('status', 'invalid_format');
    const p = await ctx.repo.getRecord<'product'>(productId);
    if (!p || p.kind !== 'product') throw new Invalid('product', 'required');
    if (assertDivision(ctx, await divisionOfProduct(ctx, p.id)) !== 'OLD') throw new Invalid('product', 'wrong_division');
    if ((await ctx.repo.stockOf(ctx.businessId, p.id)) <= 0) throw new Invalid('product', 'already_sold');
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: 'item.status',
      records: [nextRecord(ctx, 'product', p.id, { ...p.data, itemStatus: status }, p.active, p)],
      audit: { recordType: 'product', recordId: p.id, before: { status: p.data.itemStatus ?? 'purchased' }, after: { status } },
    });
  });
}
