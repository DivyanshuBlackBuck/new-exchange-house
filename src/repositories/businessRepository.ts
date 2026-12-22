import { type SqlDb, dbEvents } from '@/database/db';
import { insertEntry, type SyncOpRow } from '@/database/ledgerDao';
import {
  AUDIT_LOGS, DOCUMENTS, JOURNAL_ENTRIES, RECORDS, type AuditLogDto, type DocumentDto, type JournalEntryDto, type RecordDto,
  documentToDto, entryToDto, recordToDto, isBalanced,
} from '@/firebase/dtos';
import { type Division, type JournalEntry, type JournalLine, accountByCode, isDivision, isDivisionScope, isEntryType, validateEntry } from '@/features/accounting/ledger';
import type { BusinessDocument, BusinessRecord, DocType, RecordKind, RecordDatas } from '@/features/documents/types';
import { movementsOf, StockError } from '@/features/inventory/stock';
import { productDivision } from '@/features/divisions/classify';
import type { DateRange } from '@/utils/dates';
import { newId, CODE_ALPHABET } from '@/utils/ids';
import type { SyncRequester } from './ledgerRepository';

export interface CommitInput {
  /** Idempotency key: committing the same opId twice writes nothing the second time. */
  opId: string;
  businessId: string;
  userId: string;
  /** Audit action, e.g. `sale.create`. */
  action: string;
  entries?: JournalEntry[];
  documents?: BusinessDocument[];
  records?: BusinessRecord[];
  /** Checked inside the transaction: on-hand quantity must be ≥ required. */
  stockChecks?: { productId: string; required: number }[];
  audit: { recordType: string; recordId: string; before?: unknown; after?: unknown; reason?: string | null };
}

interface DocRow {
  id: string; businessId: string; branchId: string; divisionId: string | null; docType: string; entryEpochDay: number; number: string | null; partyId: string | null;
  journalEntryId: string | null; refId: string | null; bodyJson: string; createdBy: string; createdAtMillis: number; synced: number;
  voided?: number;
}
interface RecRow {
  id: string; businessId: string; kind: string; subKind: string | null; name: string; dataJson: string; active: number; divisionId?: string | null;
  updatedAtMillis: number; updatedBy: string; createdAtMillis: number; synced: number;
}
export interface EntryLineRow {
  entryId: string; lineNo: number; entryEpochDay: number; entryType: string; accountCode: string; debitPaise: number; creditPaise: number;
  partyId: string | null; tag: string | null; divisionId: string | null; narration: string; sourceId: string | null; createdAtMillis: number; reversed: number;
}
export interface AuditView {
  id: string; userId: string; action: string; recordType: string; recordId: string; timestampMillis: number;
  after: string | null; reason: string | null;
}

export const rowToDocument = (r: DocRow): BusinessDocument & { voided: boolean } => ({
  id: r.id, businessId: r.businessId, branchId: r.branchId, division: isDivision(r.divisionId) ? r.divisionId : null, docType: r.docType as DocType,
  date: r.entryEpochDay, number: r.number,
  partyId: r.partyId, journalEntryId: r.journalEntryId, refId: r.refId, body: JSON.parse(r.bodyJson), createdBy: r.createdBy,
  createdAtMillis: r.createdAtMillis, voided: !!r.voided,
});
export const rowToRecord = <K extends RecordKind>(r: RecRow): BusinessRecord<K> => ({
  id: r.id, businessId: r.businessId, kind: r.kind as K, data: JSON.parse(r.dataJson), active: !!r.active,
  updatedAtMillis: r.updatedAtMillis, updatedBy: r.updatedBy, createdAtMillis: r.createdAtMillis,
  division: isDivision(r.divisionId) ? r.divisionId : null,
});

const subKindOf = (r: { kind: string; data: Record<string, unknown> }) =>
  r.kind === 'party' ? String(r.data.kind ?? '') : r.kind === 'product' ? String(r.data.ownership ?? '') : r.kind === 'order' ? String(r.data.status ?? '') : null;

export async function insertDocRow(tx: SqlDb, d: DocumentDto, synced: boolean): Promise<boolean> {
  const r = await tx.run(
    `INSERT OR IGNORE INTO documents (id, businessId, branchId, divisionId, docType, entryEpochDay, number, partyId, journalEntryId, refId, bodyJson, createdBy, createdAtMillis, synced)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [d.id, d.businessId, d.branchId, d.divisionId ?? null, d.docType, d.epochDay, d.number, d.partyId, d.journalEntryId, d.refId, JSON.stringify(d.body), d.createdBy,
      d.createdAtMillis, synced ? 1 : 0],
  );
  return r.changes > 0;
}

async function insertMovements(tx: SqlDb, businessId: string, documentId: string, docType: string, day: number, at: number, moves: { productId: string; qty: number }[]) {
  for (let i = 0; i < moves.length; i++) {
    if (!moves[i].qty) continue;
    await tx.run(
      `INSERT OR IGNORE INTO stock_movements (id, businessId, productId, documentId, docType, qty, entryEpochDay, createdAtMillis) VALUES (?,?,?,?,?,?,?,?)`,
      [`${documentId}:${i}`, businessId, moves[i].productId, documentId, docType, moves[i].qty, day, at],
    );
  }
}

/** Derives stock movements for a newly stored document, including voids in either arrival order. */
export async function deriveMovements(tx: SqlDb, d: DocumentDto) {
  if (d.docType === 'void') {
    const target = await tx.first<DocRow>('SELECT * FROM documents WHERE id = ?', [String((d.body as { voidsId?: string }).voidsId)]);
    if (target) {
      const neg = movementsOf({ docType: target.docType as DocType, body: JSON.parse(target.bodyJson) }).map((m) => ({ ...m, qty: -m.qty }));
      await insertMovements(tx, d.businessId, d.id, 'void', d.epochDay, d.createdAtMillis, neg);
    }
    return;
  }
  const moves = movementsOf({ docType: d.docType as DocType, body: d.body as never });
  await insertMovements(tx, d.businessId, d.id, d.docType, d.epochDay, d.createdAtMillis, moves);
  // The void arrived before the document it voids (sync order): apply its negation now.
  const v = await tx.first<DocRow>(`SELECT * FROM documents WHERE docType = 'void' AND refId = ?`, [d.id]);
  if (v) await insertMovements(tx, d.businessId, v.id, 'void', v.entryEpochDay, v.createdAtMillis, moves.map((m) => ({ ...m, qty: -m.qty })));
}

const recordDivision = (r: { kind: string; data: Record<string, unknown> }): string | null =>
  r.kind === 'product' ? productDivision(r.data) : isDivision(r.data.division) ? (r.data.division as string) : null;

export async function upsertRecordRow(tx: SqlDb, r: RecordDto, synced: boolean) {
  // A product's division is permanent: once set, a later version can never move it (no transfers).
  const prev = await tx.first<{ divisionId: string | null }>('SELECT divisionId FROM records WHERE id = ?', [r.id]);
  const division = prev?.divisionId ?? recordDivision(r);
  await tx.run(
    `INSERT INTO records (id, businessId, kind, subKind, name, dataJson, active, updatedAtMillis, updatedBy, createdAtMillis, synced, divisionId)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET subKind = excluded.subKind, name = excluded.name, dataJson = excluded.dataJson, active = excluded.active,
       updatedAtMillis = excluded.updatedAtMillis, updatedBy = excluded.updatedBy, synced = excluded.synced`,
    [r.id, r.businessId, r.kind, subKindOf(r), String(r.data.name ?? ''), JSON.stringify(r.data), r.active ? 1 : 0, r.updatedAtMillis,
      r.updatedBy, r.createdAtMillis, synced ? 1 : 0, division],
  );
  if (r.kind === 'division_assignment') await applyDivisionAssignment(tx, r.data);
}

/**
 * Owner's classification of a record made before divisions existed. It only fills a MISSING
 * division (never changes an existing one) and the record itself is the audit trail.
 */
async function applyDivisionAssignment(tx: SqlDb, d: Record<string, unknown>) {
  const target = String(d.targetId ?? ''), div = String(d.division ?? '');
  if (!target) return;
  const classifyEntry = async (entryId: string) => {
    if ((await tx.run('UPDATE journal_entries SET divisionId = ? WHERE id = ? AND divisionId IS NULL', [div, entryId])).changes) {
      await tx.run('UPDATE journal_lines SET divisionId = ? WHERE entryId = ? AND divisionId IS NULL', [div, entryId]);
    }
  };
  // Pooled-money entries may be SHARED; products and documents always belong to NEW or OLD.
  if (d.targetType === 'entry' && isDivisionScope(div)) await classifyEntry(target);
  if (!isDivision(div)) return;
  if (d.targetType === 'product') await tx.run('UPDATE records SET divisionId = ? WHERE id = ? AND divisionId IS NULL', [div, target]);
  if (d.targetType === 'document') {
    await tx.run('UPDATE documents SET divisionId = ? WHERE id = ? AND divisionId IS NULL', [div, target]);
    // The document's own posting (and its reversal on void) follow the document.
    for (const e of await tx.all<{ id: string }>('SELECT id FROM journal_entries WHERE sourceId = ? AND divisionId IS NULL', [target])) await classifyEntry(e.id);
  }
}

export async function insertAudit(tx: SqlDb, a: AuditLogDto) {
  await tx.run(
    `INSERT OR IGNORE INTO audit_logs (id, businessId, userId, action, recordType, recordId, timestampMillis, beforeJson, afterJson, reason)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [a.id, a.businessId, a.userId, a.action, a.recordType, a.recordId, a.timestampMillis, a.before, a.after, a.reason],
  );
}

const clip = (v: unknown, max = 3900): string | null => (v === undefined || v === null ? null : JSON.stringify(v).slice(0, max));

export function createBusinessRepository(db: SqlDb, requestSync: SyncRequester, now: () => number = Date.now) {
  const stockOfTx = async (tx: SqlDb, businessId: string, productId: string) =>
    (await tx.first<{ q: number }>('SELECT COALESCE(SUM(qty),0) AS q FROM stock_movements WHERE businessId = ? AND productId = ?', [businessId, productId]))?.q ?? 0;

  const repo = {
    db,
    /**
     * Saves one business operation atomically: journal entries, documents (+ derived stock
     * movements), master records, an audit record and the sync outbox — all or nothing.
     * Returns false (writing nothing) if this opId was already committed (double tap / retry).
     * Throws StockError if a stock check fails (everything is rolled back).
     */
    async commit(c: CommitInput): Promise<boolean> {
      for (const e of c.entries ?? []) validateEntry(e);
      const t = now();
      const done = await db.transaction(async (tx) => {
        if ((await tx.run('INSERT OR IGNORE INTO committed_ops (id, createdAtMillis) VALUES (?, ?)', [c.opId, t])).changes === 0) return false;
        for (const s of c.stockChecks ?? []) {
          const have = await stockOfTx(tx, c.businessId, s.productId);
          if (have < s.required) throw new StockError(s.productId, have, s.required);
        }
        const ops: SyncOpRow[] = [];
        let seq = 0;
        const op = (collection: string, documentId: string, payload: unknown, id = `${collection}_${documentId}`): SyncOpRow => ({
          id, businessId: c.businessId, collection, documentId, payloadJson: JSON.stringify(payload), status: 'PENDING', attempts: 0,
          lastError: null, createdAtMillis: t + seq++, updatedAtMillis: t,
        });
        for (const r of c.records ?? []) {
          const dto = recordToDto(r);
          await upsertRecordRow(tx, dto, false);
          // Only the latest version of a record needs uploading.
          await tx.run(`DELETE FROM sync_operations WHERE collection = ? AND documentId = ? AND status != 'FAILED_PERMANENT'`, [RECORDS, r.id]);
          ops.push(op(RECORDS, r.id, dto, `${RECORDS}_${r.id}_${r.updatedAtMillis}`));
        }
        for (const e of c.entries ?? []) {
          const dto = entryToDto(e);
          if (await insertEntry(tx, dto, false)) ops.push(op(JOURNAL_ENTRIES, e.id, dto, `je_${e.id}`));
        }
        for (const d of c.documents ?? []) {
          const dto = documentToDto(d);
          if (await insertDocRow(tx, dto, false)) {
            await deriveMovements(tx, dto);
            ops.push(op(DOCUMENTS, d.id, dto));
          }
        }
        const audit: AuditLogDto = {
          id: newId(), businessId: c.businessId, userId: c.userId, action: c.action.slice(0, 64), recordType: c.audit.recordType,
          recordId: c.audit.recordId, timestampMillis: t, before: clip(c.audit.before), after: clip(c.audit.after),
          reason: c.audit.reason ? c.audit.reason.slice(0, 500) : null,
        };
        await insertAudit(tx, audit);
        ops.push(op(AUDIT_LOGS, audit.id, audit, `al_${audit.id}`));
        for (const o of ops) {
          await tx.run(
            `INSERT OR REPLACE INTO sync_operations (id, businessId, collection, documentId, payloadJson, status, attempts, lastError, createdAtMillis, updatedAtMillis)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [o.id, o.businessId, o.collection, o.documentId, o.payloadJson, o.status, o.attempts, o.lastError, o.createdAtMillis, o.updatedAtMillis],
          );
        }
        return true;
      });
      if (done) {
        dbEvents.notify('ledger', 'sync');
        requestSync(c.businessId);
      }
      return done;
    },

    // ----- imports from other devices (sync pull) -----
    importDocument(dto: DocumentDto): Promise<boolean> {
      return db.transaction(async (tx) => {
        if (await insertDocRow(tx, dto, true)) {
          await deriveMovements(tx, dto);
          return true;
        }
        await tx.run('UPDATE documents SET synced = 1 WHERE id = ?', [dto.id]);
        return false;
      });
    },
    /**
     * Last-writer-wins by updatedAtMillis (ties broken by user id so every phone agrees). A local
     * edit that is newer and not yet uploaded is kept; its upload will win on the server too.
     */
    importRecord(dto: RecordDto): Promise<boolean> {
      return db.transaction(async (tx) => {
        const local = await tx.first<RecRow>('SELECT * FROM records WHERE id = ?', [dto.id]);
        if (local) {
          const remoteNewer = dto.updatedAtMillis > local.updatedAtMillis ||
            (dto.updatedAtMillis === local.updatedAtMillis && dto.updatedBy >= local.updatedBy);
          if (!remoteNewer) return false;
          if (dto.updatedAtMillis === local.updatedAtMillis && dto.updatedBy === local.updatedBy && local.synced) return false;
        }
        await upsertRecordRow(tx, dto, true);
        return true;
      });
    },
    importAudit: (dto: AuditLogDto) => db.transaction((tx) => insertAudit(tx, dto)),
    markDocumentSynced: (id: string) => db.run('UPDATE documents SET synced = 1 WHERE id = ?', [id]),
    markRecordSynced: (id: string, updatedAtMillis: number) =>
      db.run('UPDATE records SET synced = 1 WHERE id = ? AND updatedAtMillis <= ?', [id, updatedAtMillis]),

    // ----- numbering -----
    /** A short random code identifying this phone, so offline document numbers never collide. */
    async deviceCode(): Promise<string> {
      return db.transaction(async (tx) => {
        const row = await tx.first<{ value: string }>(`SELECT value FROM kv WHERE key = 'device_code'`);
        if (row?.value) return row.value;
        let code = '';
        for (let i = 0; i < 3; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
        await tx.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device_code', ?)`, [code]);
        return code;
      });
    },
    /** Next number in a per-device series, e.g. NEH-K7Q-0001. Reserved once per form. */
    async nextNumber(prefix: string, series: string): Promise<string> {
      const code = await repo.deviceCode();
      const n = await db.transaction(async (tx) => {
        const key = `seq_${series}`;
        const cur = Number((await tx.first<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]))?.value ?? 0) + 1;
        await tx.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [key, String(cur)]);
        return cur;
      });
      return `${prefix}-${code}-${String(n).padStart(4, '0')}`;
    },

    // ----- reads -----
    async getRecord<K extends RecordKind>(id: string): Promise<BusinessRecord<K> | null> {
      const r = await db.first<RecRow>('SELECT * FROM records WHERE id = ?', [id]);
      return r ? rowToRecord<K>(r) : null;
    },
    /** `division` filters division-bound records (products, orders); parties are shared and have none. */
    async listRecords<K extends RecordKind>(businessId: string, kind: K, opts: { subKind?: string; activeOnly?: boolean; division?: Division | null } = {}): Promise<BusinessRecord<K>[]> {
      const rows = await db.all<RecRow>(
        `SELECT * FROM records WHERE businessId = ? AND kind = ? AND (? IS NULL OR subKind = ?) AND (? = 0 OR active = 1)
           AND (? IS NULL OR divisionId = ?) ORDER BY name COLLATE NOCASE`,
        [businessId, kind, opts.subKind ?? null, opts.subKind ?? null, opts.activeOnly ? 1 : 0, opts.division ?? null, opts.division ?? null],
      );
      return rows.map((r) => rowToRecord<K>(r));
    },
    async stockMap(businessId: string): Promise<Map<string, number>> {
      const rows = await db.all<{ productId: string; q: number }>(
        'SELECT productId, SUM(qty) AS q FROM stock_movements WHERE businessId = ? GROUP BY productId', [businessId]);
      return new Map(rows.map((r) => [r.productId, r.q]));
    },
    stockOf: (businessId: string, productId: string) => stockOfTx(db, businessId, productId),
    productMovements: (businessId: string, productId: string) =>
      db.all<{ id: string; documentId: string; docType: string; qty: number; entryEpochDay: number; createdAtMillis: number; number: string | null }>(
        `SELECT m.id, m.documentId, m.docType, m.qty, m.entryEpochDay, m.createdAtMillis, d.number FROM stock_movements m
         LEFT JOIN documents d ON d.id = m.documentId WHERE m.businessId = ? AND m.productId = ?
         ORDER BY m.entryEpochDay DESC, m.createdAtMillis DESC`, [businessId, productId]),

    async getDocument<T extends DocType>(id: string): Promise<(BusinessDocument<T> & { voided: boolean }) | null> {
      const r = await db.first<DocRow>(
        `SELECT d.*, EXISTS (SELECT 1 FROM documents v WHERE v.docType = 'void' AND v.refId = d.id) AS voided FROM documents d WHERE d.id = ?`, [id]);
      return r ? (rowToDocument(r) as BusinessDocument<T> & { voided: boolean }) : null;
    },
    async listDocuments(businessId: string, f: { types?: DocType[]; range?: DateRange | null; partyId?: string | null; refId?: string; limit?: number; division?: Division | null } = {}) {
      const types = f.types ?? [];
      const rows = await db.all<DocRow>(
        `SELECT d.*, EXISTS (SELECT 1 FROM documents v WHERE v.docType = 'void' AND v.refId = d.id) AS voided FROM documents d
         WHERE d.businessId = ? ${types.length ? `AND d.docType IN (${types.map(() => '?').join(',')})` : ''}
           AND (? IS NULL OR d.entryEpochDay >= ?) AND (? IS NULL OR d.entryEpochDay <= ?)
           AND (? IS NULL OR d.partyId = ?) AND (? IS NULL OR d.refId = ?) AND (? IS NULL OR d.divisionId = ?)
         ORDER BY d.entryEpochDay DESC, d.createdAtMillis DESC LIMIT ?`,
        [businessId, ...types, f.range?.start ?? null, f.range?.start ?? null, f.range?.end ?? null, f.range?.end ?? null,
          f.partyId ?? null, f.partyId ?? null, f.refId ?? null, f.refId ?? null, f.division ?? null, f.division ?? null, f.limit ?? 100_000],
      );
      return rows.map(rowToDocument);
    },

    async getEntry(id: string): Promise<(JournalEntry & { reversedBy: string | null; synced: boolean }) | null> {
      const e = await db.first<{
        id: string; businessId: string; branchId: string; divisionId: string | null; type: string; entryEpochDay: number; amountPaise: number; sourceId: string | null;
        narration: string; reversesEntryId: string | null; createdBy: string; createdAtMillis: number; synced: number; reversedBy: string | null;
      }>(`SELECT e.*, (SELECT r.id FROM journal_entries r WHERE r.reversesEntryId = e.id LIMIT 1) AS reversedBy FROM journal_entries e WHERE e.id = ?`, [id]);
      if (!e || !isEntryType(e.type)) return null;
      const lines = await db.all<{ accountCode: string; debitPaise: number; creditPaise: number; partyId: string | null; tag: string | null; divisionId: string | null }>(
        'SELECT accountCode, debitPaise, creditPaise, partyId, tag, divisionId FROM journal_lines WHERE entryId = ? ORDER BY lineNo', [id]);
      // Entries from before divisions that are still unclassified are shown as SHARED (combined books only).
      const division = isDivisionScope(e.divisionId) ? e.divisionId : 'SHARED';
      const jl: JournalLine[] = lines.flatMap((l) => {
        const account = accountByCode(l.accountCode);
        return account ? [{ account, debit: l.debitPaise, credit: l.creditPaise, partyId: l.partyId, tag: l.tag, division: isDivisionScope(l.divisionId) ? l.divisionId : division }] : [];
      });
      return {
        id: e.id, businessId: e.businessId, branchId: e.branchId, division, type: e.type, date: e.entryEpochDay, amount: e.amountPaise, lines: jl,
        sourceId: e.sourceId, narration: e.narration, reversesEntryId: e.reversesEntryId, createdBy: e.createdBy, createdAtMillis: e.createdAtMillis,
        reversedBy: e.reversedBy, synced: !!e.synced,
      };
    },
    /** Journal entries in a range (daybook), newest first. */
    entries: (businessId: string, range: DateRange, types: string[] | null = null, createdBy: string | null = null, division: Division | null = null) =>
      db.all<{ id: string; type: string; entryEpochDay: number; amountPaise: number; narration: string; sourceId: string | null; createdBy: string;
        createdAtMillis: number; reversesEntryId: string | null; reversed: number; divisionId: string | null }>(
        `SELECT e.id, e.type, e.entryEpochDay, e.amountPaise, e.narration, e.sourceId, e.createdBy, e.createdAtMillis, e.reversesEntryId, e.divisionId,
                EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = e.id) AS reversed
         FROM journal_entries e WHERE e.businessId = ? AND e.entryEpochDay BETWEEN ? AND ?
           ${types?.length ? `AND e.type IN (${types.map(() => '?').join(',')})` : ''} AND (? IS NULL OR e.createdBy = ?)
           AND (? IS NULL OR EXISTS (SELECT 1 FROM journal_lines dl WHERE dl.entryId = e.id AND dl.divisionId = ?))
         ORDER BY e.entryEpochDay DESC, e.createdAtMillis DESC`,
        [businessId, range.start, range.end, ...(types ?? []), createdBy, createdBy, division, division]),
    /** Lines on given accounts (cashbook, party ledger…), oldest first. */
    lines: (businessId: string, f: { accounts: string[]; partyId?: string | null; tag?: string | null; range?: DateRange | null; division?: Division | null }) =>
      db.all<EntryLineRow>(
        `SELECT l.entryId, l.lineNo, l.entryEpochDay, l.entryType, l.accountCode, l.debitPaise, l.creditPaise, l.partyId, l.tag, l.divisionId,
                e.narration, e.sourceId, e.createdAtMillis,
                EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = l.entryId) AS reversed
         FROM journal_lines l JOIN journal_entries e ON e.id = l.entryId
         WHERE l.businessId = ? AND l.accountCode IN (${f.accounts.map(() => '?').join(',')})
           AND (? IS NULL OR l.partyId = ?) AND (? IS NULL OR l.tag = ?)
           AND (? IS NULL OR l.entryEpochDay >= ?) AND (? IS NULL OR l.entryEpochDay <= ?) AND (? IS NULL OR l.divisionId = ?)
         ORDER BY l.entryEpochDay, e.createdAtMillis, l.lineNo`,
        [businessId, ...f.accounts, f.partyId ?? null, f.partyId ?? null, f.tag ?? null, f.tag ?? null,
          f.range?.start ?? null, f.range?.start ?? null, f.range?.end ?? null, f.range?.end ?? null, f.division ?? null, f.division ?? null]),
    /** Net (debit − credit) per party on an account, up to a day. */
    partyNets: (businessId: string, accountCode: string, upTo: number | null = null, division: Division | null = null) =>
      db.all<{ partyId: string | null; netPaise: number }>(
        `SELECT partyId, SUM(debitPaise) - SUM(creditPaise) AS netPaise FROM journal_lines
         WHERE businessId = ? AND accountCode = ? AND (? IS NULL OR entryEpochDay <= ?) AND (? IS NULL OR divisionId = ?) GROUP BY partyId`,
        [businessId, accountCode, upTo, upTo, division, division]),
    /** Net per tag on an account (per-product inventory value, per-consignment owner payable, per-invoice due). */
    tagNets: (businessId: string, accountCode: string, partyId: string | null = null, division: Division | null = null) =>
      db.all<{ tag: string | null; partyId: string | null; netPaise: number }>(
        `SELECT tag, partyId, SUM(debitPaise) - SUM(creditPaise) AS netPaise FROM journal_lines
         WHERE businessId = ? AND accountCode = ? AND (? IS NULL OR partyId = ?) AND (? IS NULL OR divisionId = ?) GROUP BY tag, partyId`,
        [businessId, accountCode, partyId, partyId, division, division]),
    /** Debit/credit totals per account up to a day (trial balance). */
    accountTotals: (businessId: string, upTo: number, from: number | null = null, division: Division | null = null) =>
      db.all<{ accountCode: string; debitPaise: number; creditPaise: number }>(
        `SELECT accountCode, SUM(debitPaise) AS debitPaise, SUM(creditPaise) AS creditPaise FROM journal_lines
         WHERE businessId = ? AND entryEpochDay <= ? AND (? IS NULL OR entryEpochDay >= ?) AND (? IS NULL OR divisionId = ?) GROUP BY accountCode`,
        [businessId, upTo, from, from, division, division]),

    /** Records still waiting for the owner to choose a division (made before divisions existed). */
    unclassified: async (businessId: string) => ({
      products: await db.all<{ id: string; name: string }>(`SELECT id, name FROM records WHERE businessId = ? AND kind = 'product' AND divisionId IS NULL`, [businessId]),
      documents: await db.all<{ id: string; docType: string; number: string | null; entryEpochDay: number }>(
        'SELECT id, docType, number, entryEpochDay FROM documents WHERE businessId = ? AND divisionId IS NULL ORDER BY entryEpochDay', [businessId]),
      entries: await db.all<{ id: string; type: string; amountPaise: number; entryEpochDay: number; narration: string }>(
        'SELECT id, type, amountPaise, entryEpochDay, narration FROM journal_entries WHERE businessId = ? AND divisionId IS NULL ORDER BY entryEpochDay', [businessId]),
    }),

    auditLogs: (businessId: string, f: { userId?: string | null; limit?: number } = {}) =>
      db.all<AuditView>(
        `SELECT id, userId, action, recordType, recordId, timestampMillis, afterJson AS after, reason FROM audit_logs
         WHERE businessId = ? AND (? IS NULL OR userId = ?) ORDER BY timestampMillis DESC LIMIT ?`,
        [businessId, f.userId ?? null, f.userId ?? null, f.limit ?? 300]),

    // ----- local attachments (never synced) -----
    addFile: async (businessId: string, ownerType: string, ownerId: string, uri: string) => {
      await db.run('INSERT INTO local_files (id, businessId, ownerType, ownerId, uri, createdAtMillis) VALUES (?,?,?,?,?,?)',
        [newId(), businessId, ownerType, ownerId, uri, now()]);
      dbEvents.notify('ledger');
    },
    filesFor: (ownerType: string, ownerId: string) =>
      db.all<{ id: string; uri: string }>('SELECT id, uri FROM local_files WHERE ownerType = ? AND ownerId = ? ORDER BY createdAtMillis', [ownerType, ownerId]),
    removeFile: async (id: string) => {
      await db.run('DELETE FROM local_files WHERE id = ?', [id]);
      dbEvents.notify('ledger');
    },
  };
  return repo;
}
export type BusinessRepository = ReturnType<typeof createBusinessRepository>;

/** Integrity filter for downloaded journal entries (shared with sync). */
export const acceptableEntry = (dto: JournalEntryDto, businessId: string) => dto.businessId === businessId && isBalanced(dto);
export type { RecordDatas };
