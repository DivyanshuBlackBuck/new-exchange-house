import { PostingRules } from '@/features/accounting/postingRules';
import { type BusinessDocument, type BusinessRecord, type DocItem, type DocType, type RefurbishmentBody, type SecondHandBody, type VoidBody, secondHandItems } from '@/features/documents/types';
import { movementsOf } from '@/features/inventory/stock';
import { MAIN_BRANCH_ID } from '@/types/models';
import { canCreateDoc, canEditRecord, canPostEntry } from '@/types/roles';
import { nextRecord } from './catalog';
import { type Ctx, Invalid, assertBothDivisions, assertDivision, checkText, deny, metaOf, nowOf, run } from './context';

/** Quantity per product already returned against a document (voided returns excluded). */
export async function returnedQtyOf(ctx: Ctx, refId: string, type: 'sale_return' | 'purchase_return'): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (const r of await ctx.repo.listDocuments(ctx.businessId, { types: [type], refId })) {
    if (r.voided) continue;
    for (const it of (r.body as { items: DocItem[] }).items) m.set(it.productId, (m.get(it.productId) ?? 0) + it.qty);
  }
  return m;
}

/**
 * Cancels a document: a `void` document (stock effect negated) plus a reversal of its journal
 * entry. Nothing is deleted. Refused when later documents depend on it (returns, sold items).
 */
export function voidDocument(ctx: Ctx, v: { opId: string; documentId: string; reason: string }) {
  return run(async () => {
    const b = await buildVoid(ctx, v);
    await ctx.repo.commit({
      opId: v.opId, businessId: ctx.businessId, userId: ctx.uid, action: `${b.docType}.void`, entries: b.entries, records: b.records,
      documents: b.documents, stockChecks: b.stockChecks, audit: b.audit,
    });
    return { id: v.opId };
  });
}

/**
 * Everything a cancellation writes (void document, reversal entry, retired items), without
 * committing it — so a sale edit can cancel the old invoice and save the new one in ONE commit.
 */
export async function buildVoid(ctx: Ctx, v: { opId: string; documentId: string; reason: string }) {
  if (!canCreateDoc(ctx.role, 'void')) throw deny();
  checkText('reason', v.reason, 300, true);
  const doc = await ctx.repo.getDocument(v.documentId);
  if (!doc) throw new Invalid('document', 'required');
  if (doc.docType === 'void') throw new Invalid('document', 'invalid_format');
  if (doc.voided) throw new Invalid('document', 'already_voided');
  const division = assertDivision(ctx, doc.division);
  const dependents = await ctx.repo.listDocuments(ctx.businessId, { refId: doc.id });
  if (dependents.some((d) => !d.voided && d.docType !== 'void')) throw new Invalid('document', 'has_returns');

  const entries = [];
  let reversalId: string | null = null;
  if (doc.journalEntryId) {
    if (!canPostEntry(ctx.role, 'reversal')) throw deny();
    const original = await ctx.repo.getEntry(doc.journalEntryId);
    if (!original) throw new Invalid('document', 'required');
    if (original.reversedBy) throw new Invalid('document', 'already_reversed');
    reversalId = `${v.opId}-je`;
    entries.push(PostingRules.reversal(metaOf(ctx, reversalId, ctx.today, doc.id, `Cancelled ${doc.number ?? doc.docType}: ${v.reason.trim()}`, division), original));
  }
  // Removing stock that was added (purchase, intake…) needs that stock to still be there.
  const need = new Map<string, number>();
  for (const m of movementsOf(doc)) if (m.qty > 0) need.set(m.productId, (need.get(m.productId) ?? 0) + m.qty);

  const records: BusinessRecord[] = [];
  // Items created by the voided document are retired (history stays).
  const createdProducts = doc.docType === 'second_hand_purchase' ? secondHandItems(doc.body as SecondHandBody).map((i) => i.productId)
    : doc.docType === 'consignment_intake' ? [(doc.body as { productId: string }).productId] : [];
  if (canEditRecord(ctx.role, 'product')) {
    for (const id of createdProducts) {
      const p = await ctx.repo.getRecord<'product'>(id);
      if (p) records.push(nextRecord(ctx, 'product', p.id, p.data, false, p));
    }
  }
  if (doc.docType === 'refurbishment') {
    // Cancelling a repair takes its cost back off the item.
    const b = doc.body as RefurbishmentBody;
    const p = await ctx.repo.getRecord<'product'>(b.productId);
    if (p) records.push(nextRecord(ctx, 'product', p.id, { ...p.data, costPaise: Math.max(0, p.data.costPaise - b.totalPaise) }, p.active, p));
  }
  if (doc.docType === 'sale' && doc.refId) {
    const o = await ctx.repo.getRecord<'order'>(doc.refId);
    if (o && o.kind === 'order' && o.data.saleId === doc.id) records.push(nextRecord(ctx, 'order', o.id, { ...o.data, saleId: null }, o.active, o));
  }
  const body: VoidBody = { voidsId: doc.id, voidsType: doc.docType as DocType, voidsNumber: doc.number ?? '', reason: v.reason.trim() };
  const documents: BusinessDocument[] = [{
    id: v.opId, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, docType: 'void', date: ctx.today, number: doc.number,
    partyId: doc.partyId, journalEntryId: reversalId, refId: doc.id, body, createdBy: ctx.uid, createdAtMillis: nowOf(ctx),
  }];
  return {
    doc, docType: doc.docType, entries, records, documents,
    stockChecks: [...need].map(([productId, required]) => ({ productId, required })),
    audit: { recordType: doc.docType, recordId: doc.id, after: { voided: true }, reason: v.reason.trim() },
  };
}

/**
 * Reverses a journal-only entry (payment, expense, transfer, capital…). Entries created by a
 * document must be cancelled through the document (so stock and the document stay consistent).
 */
export function reverseEntry(ctx: Ctx, r: { opId: string; entryId: string; reason: string }) {
  return run(async () => {
    if (!canPostEntry(ctx.role, 'reversal')) throw deny();
    checkText('reason', r.reason, 300, true);
    const e = await ctx.repo.getEntry(r.entryId);
    if (!e || e.businessId !== ctx.businessId) throw new Invalid('entry', 'required');
    if (e.type === 'reversal') throw new Invalid('entry', 'invalid_format');
    if (e.reversedBy) throw new Invalid('entry', 'already_reversed');
    if (e.division === 'SHARED') assertBothDivisions(ctx); else assertDivision(ctx, e.division);
    if (e.sourceId) {
      const d = await ctx.repo.getDocument(e.sourceId);
      if (d && d.journalEntryId === e.id) throw new Invalid('entry', 'use_void');
    }
    const rev = PostingRules.reversal(metaOf(ctx, r.opId, ctx.today, e.sourceId ?? null, `Reversal: ${r.reason.trim()}`, e.division), e);
    await ctx.repo.commit({
      opId: r.opId, businessId: ctx.businessId, userId: ctx.uid, action: `${e.type}.reverse`, entries: [rev],
      audit: { recordType: 'journal_entries', recordId: e.id, after: { reversedBy: r.opId, amount: e.amount }, reason: r.reason.trim() },
    });
    return { id: r.opId };
  });
}
