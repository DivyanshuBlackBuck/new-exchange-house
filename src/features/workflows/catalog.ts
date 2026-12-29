import { balances } from './balances';
import type { LocalNames } from '@/localization/dynamic';
import { PostingRules } from '@/features/accounting/postingRules';
import {
  type AdjustmentReason, type BusinessDocument, type BusinessRecord, type CategoryData, type ExpenseCategoryData, type PartyData,
  type ProductData, type RecordKind, type RecordDatas, ADJUSTMENT_REASONS, CONDITIONS, PARTY_KINDS, PARTY_ROLES,
} from '@/features/documents/types';
import { MAX_TAX_BPS } from '@/features/sales/pricing';
import { MAIN_BRANCH_ID } from '@/types/models';
import { can, canCreateDoc, canEditRecord, canPostEntry } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import { newId } from '@/utils/ids';
import { mul } from '@/utils/money';
import { validators } from '@/utils/validators';
import { partyRoles } from '@/features/documents/types';
import { type Ctx, Invalid, assertDivision, checkDate, checkText, deny, metaOf, nowOf, run, txDivision } from './context';
import { type Division, isDivision } from '@/features/accounting/ledger';

/** Builds the next version of a record (created or edited). */
export function nextRecord<K extends RecordKind>(ctx: Ctx, kind: K, id: string, data: RecordDatas[K], active: boolean, existing: BusinessRecord<K> | null): BusinessRecord<K> {
  const t = nowOf(ctx);
  return {
    id, businessId: ctx.businessId, kind, data, active,
    // Strictly increasing per record so a quick second edit always wins over the first.
    updatedAtMillis: Math.max(t, (existing?.updatedAtMillis ?? 0) + 1),
    updatedBy: ctx.uid, createdAtMillis: existing?.createdAtMillis ?? t,
  };
}

const money = (field: string, v: number) => {
  if (!Number.isSafeInteger(v) || v < 0) throw new Invalid(field, 'negative');
};

export function validateProduct(d: ProductData) {
  checkText('name', d.name, 120, true);
  checkText('sku', d.sku, 40);
  checkText('barcode', d.barcode, 64);
  checkText('unit', d.unit, 16);
  checkText('description', d.description, 500);
  money('price', d.pricePaise);
  money('cost', d.costPaise);
  if (!Number.isSafeInteger(d.taxBps) || d.taxBps < 0 || d.taxBps > MAX_TAX_BPS) throw new Invalid('tax', 'invalid_format');
  if (!CONDITIONS.includes(d.condition)) throw new Invalid('condition', 'invalid_format');
  if (d.lowStock !== null && (!Number.isSafeInteger(d.lowStock) || d.lowStock < 0 || d.lowStock > 9999)) throw new Invalid('lowStock', 'invalid_format');
}

export interface ProductInput {
  opId: string;
  id?: string | null;
  data: ProductData;
  active?: boolean;
  /** New products only: quantity already in the shop (posted as opening stock at cost). */
  openingQty?: number;
  date?: EpochDay;
}

/** Creates or edits a product. SKU and barcode must be unique among products. */
/** Firestore rejects undefined values: drop the per-language keys when there is nothing to store. */
function dropEmpty<T extends { names?: LocalNames; descriptions?: LocalNames }>(d: T): T {
  if (!d.names) delete d.names;
  if (!d.descriptions) delete d.descriptions;
  return d;
}

/** Trimmed per-language names / descriptions; empty ones dropped, absent when none (old shape kept). */
function cleanNames(d: { names?: LocalNames; descriptions?: LocalNames }) {
  const one = (v: LocalNames | undefined, max: number) => {
    const out: LocalNames = {};
    for (const l of ['en', 'hi'] as const) {
      const s = (v?.[l] ?? '').trim();
      if (s) { checkText(`name_${l}`, s, max); out[l] = s; }
    }
    return Object.keys(out).length ? out : undefined;
  };
  const names = one(d.names, 120), descriptions = one(d.descriptions, 1000);
  return { names, descriptions };
}

export function saveProduct(ctx: Ctx, input: ProductInput) {
  return run(async () => {
    if (!canEditRecord(ctx.role, 'product') || (!can(ctx.role, 'manage_inventory') && !can(ctx.role, 'manage_purchases'))) throw deny();
    const d: ProductData = dropEmpty({ ...input.data, name: input.data.name.trim(), sku: input.data.sku.trim(), barcode: input.data.barcode.trim(), ...cleanNames(input.data) });
    validateProduct(d);
    const existing = input.id ? await ctx.repo.getRecord<'product'>(input.id) : null;
    if (input.id && !existing) throw new Invalid('id', 'invalid_format');
    if (existing) {
      // Ownership, consignment links and the DIVISION come from the source document and never change.
      d.ownership = existing.data.ownership;
      d.consignmentId = existing.data.consignmentId;
      d.sourcePartyId = existing.data.sourcePartyId;
      d.division = assertDivision(ctx, (await divisionOfProduct(ctx, existing.id)) ?? null);
      if (!can(ctx.role, 'view_costs')) d.costPaise = existing.data.costPaise;
    } else {
      d.division = txDivision(ctx);
      // NEW division: new goods. OLD division: used goods already in the shop (opening stock);
      // purchases of used items and consignment goods have their own forms.
      d.ownership = d.division === 'NEW' ? 'new' : 'second_hand';
    }
    const others = (await ctx.repo.listRecords(ctx.businessId, 'product')).filter((p) => p.id !== input.id);
    if (d.sku && others.some((p) => p.data.sku.toLowerCase() === d.sku.toLowerCase())) throw new Invalid('sku', 'duplicate');
    if (d.barcode && others.some((p) => p.data.barcode === d.barcode)) throw new Invalid('barcode', 'duplicate');

    const id = existing?.id ?? newId();
    const rec = nextRecord(ctx, 'product', id, d, input.active ?? existing?.active ?? true, existing);
    const qty = existing ? 0 : input.openingQty ?? 0;
    if (!Number.isSafeInteger(qty) || qty < 0 || qty > 100_000) throw new Invalid('openingQty', 'invalid_format');
    const documents: BusinessDocument[] = [];
    const entries = [];
    if (qty > 0) {
      if (!canCreateDoc(ctx.role, 'stock_adjustment')) throw deny();
      const date = input.date ?? ctx.today;
      checkDate(ctx, date);
      const docId = `${input.opId}-open`;
      const value = mul(d.costPaise, qty);
      let journalEntryId: string | null = null;
      if (value > 0) {
        if (!canPostEntry(ctx.role, 'stock_adjustment')) throw deny();
        journalEntryId = `${input.opId}-je`;
        entries.push(PostingRules.stockAdjustment(metaOf(ctx, journalEntryId, date, docId, `Opening stock: ${d.name}`, d.division!), { productId: id, value, reason: 'opening' }));
      }
      documents.push({
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division: d.division!, docType: 'stock_adjustment', date, number: null, partyId: null,
        journalEntryId, refId: null, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
        body: { productId: id, productName: d.name, qtyDelta: qty, unitCostPaise: d.costPaise, valuePaise: value, reason: 'opening', notes: '' },
      });
    }
    await ctx.repo.commit({
      opId: input.opId, businessId: ctx.businessId, userId: ctx.uid, action: existing ? 'product.update' : 'product.create',
      records: [rec], documents, entries,
      audit: { recordType: 'product', recordId: id, before: existing ? summary(existing.data) : null, after: summary(d) },
    });
    return id;
  });
}
const summary = (d: ProductData) => ({ name: d.name, sku: d.sku, price: d.pricePaise, cost: d.costPaise, tax: d.taxBps });

/** Deactivates / reactivates any record. History (sales, ledgers) is never deleted. */
/**
 * "Delete" a customer / supplier: the party is archived (hidden from lists and pickers; every
 * invoice, payment and statement line stays). Refused while anything is still owed either way, in
 * either furniture division.
 */
export function archiveParty(ctx: Ctx, opId: string, id: string) {
  return run(async () => {
    const p = await ctx.repo.getRecord<'party'>(id);
    if (!p || p.kind !== 'party') throw new Invalid('party', 'required');
    if (!canEditRecord(ctx.role, 'party')) throw deny();
    const [due, pay, owner, advance] = await Promise.all([
      balances.customerDue(ctx.repo, ctx.businessId, id), balances.supplierDue(ctx.repo, ctx.businessId, id),
      balances.ownerDue(ctx.repo, ctx.businessId, id, null), balances.customerAdvance(ctx.repo, ctx.businessId, id),
    ]);
    if (due || pay || owner || advance) throw new Invalid('party', 'has_balance');
    if (!p.active) return id;
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: 'party.archive',
      records: [nextRecord(ctx, 'party', id, p.data, false, p)], audit: { recordType: 'party', recordId: id, before: { active: true }, after: { active: false } },
    });
    return id;
  });
}

export function setRecordActive(ctx: Ctx, opId: string, id: string, active: boolean) {
  return run(async () => {
    const existing = await ctx.repo.getRecord(id);
    if (!existing) throw new Invalid('id', 'invalid_format');
    if (!canEditRecord(ctx.role, existing.kind)) throw deny();
    if (existing.kind === 'product') assertDivision(ctx, await divisionOfProduct(ctx, id));
    const rec = nextRecord(ctx, existing.kind, id, existing.data, active, existing);
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: `${existing.kind}.${active ? 'activate' : 'deactivate'}`,
      records: [rec], audit: { recordType: existing.kind, recordId: id, before: { active: existing.active }, after: { active } },
    });
  });
}

export function validateParty(d: PartyData) {
  checkText('name', d.name, 120, true);
  if (!PARTY_KINDS.includes(d.kind)) throw new Invalid('kind', 'invalid_format');
  if (d.roles && (!Array.isArray(d.roles) || d.roles.some((r) => !(PARTY_ROLES as readonly string[]).includes(r)))) throw new Invalid('roles', 'invalid_format');
  const phone = validators.phone(d.phone);
  if (phone) throw new Invalid('phone', phone);
  if (d.email.trim() && validators.email(d.email)) throw new Invalid('email', 'invalid_format');
  const g = validators.gstin(d.gstin);
  if (g) throw new Invalid('gstin', g);
  checkText('address', d.address, 300);
  checkText('notes', d.notes, 500);
  money('creditLimit', d.creditLimitPaise);
}

export const emptyParty = (kind: PartyData['kind'], name = '', phone = ''): PartyData => ({
  name, kind, phone, email: '', address: '', gstin: '', notes: '', creditLimitPaise: 0,
});

/** Creates or edits a customer / supplier / seller / consignment owner. */
export function saveParty(ctx: Ctx, opId: string, id: string | null, data: PartyData) {
  return run(async () => {
    if (!canEditRecord(ctx.role, 'party')) throw deny();
    const d = { ...data, name: data.name.trim(), phone: data.phone.trim(), email: data.email.trim(), gstin: data.gstin.trim().toUpperCase() };
    validateParty(d);
    const existing = id ? await ctx.repo.getRecord<'party'>(id) : null;
    if (existing) d.kind = existing.data.kind;
    // A party keeps every role it ever had: roles are added, never silently lost.
    d.roles = [...new Set([...(existing ? partyRoles(existing.data) : []), ...partyRoles(d)])];
    const rid = existing?.id ?? newId();
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: existing ? 'party.update' : 'party.create',
      records: [nextRecord(ctx, 'party', rid, d, existing?.active ?? true, existing)],
      audit: { recordType: 'party', recordId: rid, before: existing ? { name: existing.data.name } : null, after: { name: d.name, kind: d.kind } },
    });
    return rid;
  });
}

export function saveCategory(ctx: Ctx, opId: string, id: string | null, data: CategoryData) {
  return run(async () => {
    if (!canEditRecord(ctx.role, 'category')) throw deny();
    const d: CategoryData = dropEmpty({ ...data, name: data.name.trim(), description: (data.description ?? '').trim(), ...cleanNames(data) });
    checkText('name', d.name, 60, true);
    checkText('description', d.description ?? '', 200);
    const all = await ctx.repo.listRecords(ctx.businessId, 'category');
    // Names are unique among the categories in use (case-insensitive); a deleted one's name can be reused.
    if (all.some((c) => c.id !== id && c.active && c.data.name.toLowerCase() === d.name.toLowerCase())) throw new Invalid('name', 'duplicate');
    const existing = id ? all.find((c) => c.id === id) ?? null : null;
    const rid = existing?.id ?? newId();
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: existing ? 'category.update' : 'category.create',
      records: [nextRecord(ctx, 'category', rid, d, existing?.active ?? true, existing)],
      audit: { recordType: 'category', recordId: rid, after: { name: d.name } },
    });
    return rid;
  });
}

/**
 * Deletes a category: it is retired (kept in history, hidden from lists and pickers), never erased.
 * Refused while any product — of either furniture division — still belongs to it.
 */
export function deleteCategory(ctx: Ctx, opId: string, id: string) {
  return run(async () => {
    if (!canEditRecord(ctx.role, 'category')) throw deny();
    const c = await ctx.repo.getRecord<'category'>(id);
    if (!c || c.kind !== 'category') throw new Invalid('category', 'required');
    if (!c.active) return id;
    const used = (await ctx.repo.listRecords(ctx.businessId, 'product')).filter((p) => p.data.categoryId === id).length;
    if (used) throw new Invalid('category', 'in_use');
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: 'category.delete',
      records: [nextRecord(ctx, 'category', id, c.data, false, c)],
      audit: { recordType: 'category', recordId: id, before: { name: c.data.name }, after: { active: false } },
    });
    return id;
  });
}

/** Custom expense category. The code (stored on ledger lines) is derived once and never changes. */
export function saveExpenseCategory(ctx: Ctx, opId: string, name: string) {
  return run(async () => {
    if (!canEditRecord(ctx.role, 'expense_category')) throw deny();
    checkText('name', name.trim(), 60, true);
    const all = await ctx.repo.listRecords(ctx.businessId, 'expense_category');
    if (all.some((c) => c.data.name.toLowerCase() === name.trim().toLowerCase())) throw new Invalid('name', 'duplicate');
    const id = newId();
    const data: ExpenseCategoryData = { name: name.trim(), code: `c_${id.slice(0, 8)}` };
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: 'expense_category.create',
      records: [nextRecord(ctx, 'expense_category', id, data, true, null)], audit: { recordType: 'expense_category', recordId: id, after: data },
    });
    return data.code;
  });
}

/**
 * Stock count correction. Shop-owned goods are valued at their average cost (loss → Stock loss
 * expense, gain → other income). Consignment goods are not shop assets: quantity only.
 */
export function adjustStock(ctx: Ctx, input: { opId: string; productId: string; qtyDelta: number; reason: AdjustmentReason; notes: string; date: EpochDay }) {
  return run(async () => {
    if (!can(ctx.role, 'manage_inventory') || !canCreateDoc(ctx.role, 'stock_adjustment')) throw deny();
    checkDate(ctx, input.date);
    if (!ADJUSTMENT_REASONS.includes(input.reason)) throw new Invalid('reason', 'invalid_format');
    if (!Number.isSafeInteger(input.qtyDelta) || input.qtyDelta === 0 || Math.abs(input.qtyDelta) > 100_000) throw new Invalid('qty', 'invalid_format');
    if (input.reason === 'opening' && input.qtyDelta < 0) throw new Invalid('qty', 'negative');
    checkText('notes', input.notes, 300);
    const p = await ctx.repo.getRecord<'product'>(input.productId);
    if (!p || p.kind !== 'product') throw new Invalid('product', 'required');
    // Always in the product's own division: stock never moves between divisions.
    const division = assertDivision(ctx, await divisionOfProduct(ctx, p.id));
    const docId = input.opId;
    const value = p.data.ownership === 'consignment' ? 0 : mul(p.data.costPaise, input.qtyDelta);
    const entries = [];
    let journalEntryId: string | null = null;
    if (value !== 0) {
      if (!canPostEntry(ctx.role, 'stock_adjustment')) throw deny();
      journalEntryId = `${input.opId}-je`;
      entries.push(PostingRules.stockAdjustment(metaOf(ctx, journalEntryId, input.date, docId, `${p.data.name}: ${input.reason}`, division),
        { productId: p.id, value, reason: input.reason }));
    }
    await ctx.repo.commit({
      opId: input.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'stock.adjust', entries,
      documents: [{
        id: docId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'stock_adjustment', date: input.date, number: null,
        partyId: null, journalEntryId, refId: null, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
        body: { productId: p.id, productName: p.data.name, qtyDelta: input.qtyDelta, unitCostPaise: p.data.costPaise, valuePaise: value, reason: input.reason, notes: input.notes.trim() },
      }],
      stockChecks: input.qtyDelta < 0 ? [{ productId: p.id, required: -input.qtyDelta }] : [],
      audit: { recordType: 'product', recordId: p.id, after: { qtyDelta: input.qtyDelta, reason: input.reason, value } },
    });
    return docId;
  });
}

export const emptyProduct = (defaults: Partial<ProductData> = {}): ProductData => ({
  name: '', categoryId: null, sku: '', barcode: '', unit: 'pcs', pricePaise: 0, costPaise: 0, taxBps: 0, ownership: 'new',
  condition: 'new', lowStock: null, description: '', sourcePartyId: null, consignmentId: null, division: null, ...defaults,
});

/** A product's permanent division (stored on the record; derived for records made before divisions). */
export async function divisionOfProduct(ctx: Ctx, productId: string): Promise<Division | null> {
  const r = await ctx.repo.db.first<{ divisionId: string | null }>('SELECT divisionId FROM records WHERE id = ?', [productId]);
  return isDivision(r?.divisionId) ? r!.divisionId as Division : null;
}
