import type { SqlDb } from '@/database/db';

/**
 * Deterministic division classification for records made before divisions existed (and for older
 * documents downloaded from the cloud). It only uses facts recorded in the data — product
 * ownership, the source document, the type of money movement — never prices or names. Anything it
 * cannot classify with certainty stays NULL ("needs classification") for the owner to decide.
 */
export const POOLED_ENTRY_TYPES = ['opening_balance', 'capital', 'drawings', 'transfer'];

/** Division of a product from its recorded data (explicit division wins, then ownership). */
export function productDivision(data: { division?: unknown; ownership?: unknown }): 'NEW' | 'OLD' | null {
  if (data.division === 'NEW' || data.division === 'OLD') return data.division;
  if (data.ownership === 'new') return 'NEW';
  if (data.ownership === 'second_hand') return 'OLD';
  return null; // consignment and anything else: cannot be known
}

/** Fills in divisionId wherever it can be derived with certainty. Safe to run repeatedly. */
export async function classifyUnassigned(tx: SqlDb): Promise<{ products: number; documents: number; entries: number }> {
  let products = 0, documents = 0, entries = 0;

  for (const r of await tx.all<{ id: string; dataJson: string }>(`SELECT id, dataJson FROM records WHERE kind = 'product' AND divisionId IS NULL`)) {
    const d = productDivision(JSON.parse(r.dataJson));
    if (d) { await tx.run('UPDATE records SET divisionId = ? WHERE id = ?', [d, r.id]); products++; }
  }

  const productDiv = new Map((await tx.all<{ id: string; divisionId: string | null }>(`SELECT id, divisionId FROM records WHERE kind = 'product'`))
    .map((r) => [r.id, r.divisionId]));
  for (const doc of await tx.all<{ id: string; docType: string; refId: string | null; bodyJson: string }>(
    'SELECT id, docType, refId, bodyJson FROM documents WHERE divisionId IS NULL ORDER BY createdAtMillis')) {
    const body = JSON.parse(doc.bodyJson) as { items?: { productId: string }[]; productId?: string; voidsId?: string; consignmentId?: string };
    let div: string | null = null;
    if (doc.docType === 'second_hand_purchase') div = 'OLD';
    else if (doc.docType === 'void' || doc.docType === 'sale_return' || doc.docType === 'purchase_return' || doc.docType === 'consignment_return') {
      const ref = doc.refId ? await tx.first<{ divisionId: string | null }>('SELECT divisionId FROM documents WHERE id = ?', [doc.refId]) : null;
      div = ref?.divisionId ?? null;
    }
    if (!div) {
      const ids = body.items?.map((i) => i.productId) ?? (body.productId ? [body.productId] : []);
      const divs = new Set(ids.map((id) => productDiv.get(id) ?? null));
      if (ids.length && divs.size === 1 && !divs.has(null)) div = [...divs][0];
    }
    if (div) { await tx.run('UPDATE documents SET divisionId = ? WHERE id = ?', [div, doc.id]); documents++; }
  }

  for (const e of await tx.all<{ id: string; type: string; sourceId: string | null; reversesEntryId: string | null }>(
    'SELECT id, type, sourceId, reversesEntryId FROM journal_entries WHERE divisionId IS NULL ORDER BY createdAtMillis')) {
    let div: string | null = null;
    if (POOLED_ENTRY_TYPES.includes(e.type)) div = 'SHARED';
    else if (e.reversesEntryId) div = (await tx.first<{ divisionId: string | null }>('SELECT divisionId FROM journal_entries WHERE id = ?', [e.reversesEntryId]))?.divisionId ?? null;
    if (!div && e.sourceId) div = (await tx.first<{ divisionId: string | null }>('SELECT divisionId FROM documents WHERE id = ?', [e.sourceId]))?.divisionId ?? null;
    if (div) {
      await tx.run('UPDATE journal_entries SET divisionId = ? WHERE id = ?', [div, e.id]);
      await tx.run('UPDATE journal_lines SET divisionId = ? WHERE entryId = ? AND divisionId IS NULL', [div, e.id]);
      entries++;
    }
  }
  return { products, documents, entries };
}

/** Counts of records still waiting for the owner to choose a division. */
export async function unclassifiedCounts(db: SqlDb, businessId: string) {
  const n = async (sql: string) => (await db.first<{ n: number }>(sql, [businessId]))?.n ?? 0;
  return {
    products: await n(`SELECT COUNT(*) AS n FROM records WHERE businessId = ? AND kind = 'product' AND divisionId IS NULL`),
    documents: await n('SELECT COUNT(*) AS n FROM documents WHERE businessId = ? AND divisionId IS NULL'),
    entries: await n('SELECT COUNT(*) AS n FROM journal_entries WHERE businessId = ? AND divisionId IS NULL'),
  };
}
