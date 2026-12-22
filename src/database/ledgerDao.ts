import type { SqlDb } from './db';
import type { JournalEntryDto } from '@/firebase/dtos';

export interface AuditRow {
  id: string; businessId: string; userId: string; action: string; recordType: string; recordId: string;
  timestampMillis: number; beforeJson: string | null; afterJson: string | null; reason: string | null;
}
export interface SyncOpRow {
  id: string; businessId: string; collection: string; documentId: string; payloadJson: string;
  status: 'PENDING' | 'FAILED_RETRYABLE' | 'FAILED_PERMANENT'; attempts: number; lastError: string | null;
  createdAtMillis: number; updatedAtMillis: number;
}

/** Inserts an entry + lines. Returns false (and writes nothing) if the id already exists. */
export async function insertEntry(tx: SqlDb, dto: JournalEntryDto, synced: boolean): Promise<boolean> {
  const r = await tx.run(
    `INSERT OR IGNORE INTO journal_entries
     (id, businessId, branchId, divisionId, type, entryEpochDay, amountPaise, sourceId, narration, reversesEntryId, createdBy, createdAtMillis, synced)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [dto.id, dto.businessId, dto.branchId, dto.divisionId ?? null, dto.type, dto.epochDay, dto.amountPaise, dto.sourceId, dto.narration,
      dto.reversesEntryId, dto.createdBy, dto.createdAtMillis, synced ? 1 : 0],
  );
  if (r.changes === 0) return false;
  for (let i = 0; i < dto.lines.length; i++) {
    const l = dto.lines[i];
    await tx.run(
      `INSERT INTO journal_lines (entryId, lineNo, businessId, divisionId, entryEpochDay, entryType, createdBy, accountCode, debitPaise, creditPaise, partyId, tag)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [dto.id, i, dto.businessId, l.v ?? dto.divisionId ?? null, dto.epochDay, dto.type, dto.createdBy, l.a, l.d, l.c, l.p, l.t],
    );
  }
  return true;
}

/**
 * Journal entries are APPEND-ONLY: there is deliberately no update/delete of financial content.
 * All queries take `createdBy`: null = everyone (financial roles), uid = only that user's entries.
 */
export const ledgerDao = {
  /**
   * Local post: entry + lines + audit + outbox ops in ONE transaction. If the entry id already
   * exists nothing is written (double tap / retry). Returns true if newly inserted.
   */
  postLocal(db: SqlDb, dto: JournalEntryDto, audit: AuditRow, ops: SyncOpRow[]): Promise<boolean> {
    return db.transaction(async (tx) => {
      if (!(await insertEntry(tx, dto, false))) return false;
      await tx.run(
        `INSERT OR IGNORE INTO audit_logs (id, businessId, userId, action, recordType, recordId, timestampMillis, beforeJson, afterJson, reason)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [audit.id, audit.businessId, audit.userId, audit.action, audit.recordType, audit.recordId, audit.timestampMillis,
          audit.beforeJson, audit.afterJson, audit.reason],
      );
      for (const op of ops) {
        await tx.run(
          `INSERT OR IGNORE INTO sync_operations (id, businessId, collection, documentId, payloadJson, status, attempts, lastError, createdAtMillis, updatedAtMillis)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [op.id, op.businessId, op.collection, op.documentId, op.payloadJson, op.status, op.attempts, op.lastError, op.createdAtMillis, op.updatedAtMillis],
        );
      }
      return true;
    });
  },

  /** Stores an entry downloaded from Firestore. Ignored if present. */
  insertRemote(db: SqlDb, dto: JournalEntryDto): Promise<boolean> {
    return db.transaction((tx) => insertEntry(tx, dto, true));
  },

  markSynced: (db: SqlDb, id: string) => db.run('UPDATE journal_entries SET synced = 1 WHERE id = ?', [id]),

  nets: (db: SqlDb, businessId: string, fromDay: number, toDay: number, createdBy: string | null, division: string | null = null) =>
    db.all<{ accountCode: string; netPaise: number }>(
      `SELECT accountCode, SUM(debitPaise) - SUM(creditPaise) AS netPaise FROM journal_lines
       WHERE businessId = ? AND entryEpochDay BETWEEN ? AND ? AND (? IS NULL OR createdBy = ?) AND (? IS NULL OR divisionId = ?)
       GROUP BY accountCode`,
      [businessId, fromDay, toDay, createdBy, createdBy, division, division],
    ),

  partyNets: (db: SqlDb, businessId: string, accountCode: string, division: string | null = null) =>
    db.all<{ partyId: string | null; netPaise: number }>(
      `SELECT partyId, SUM(debitPaise) - SUM(creditPaise) AS netPaise FROM journal_lines
       WHERE businessId = ? AND accountCode = ? AND (? IS NULL OR divisionId = ?) GROUP BY partyId`,
      [businessId, accountCode, division, division],
    ),

  dailyNets: (db: SqlDb, businessId: string, fromDay: number, toDay: number, createdBy: string | null, division: string | null = null) =>
    db.all<{ entryEpochDay: number; accountCode: string; netPaise: number }>(
      `SELECT entryEpochDay, accountCode, SUM(debitPaise) - SUM(creditPaise) AS netPaise FROM journal_lines
       WHERE businessId = ? AND entryEpochDay BETWEEN ? AND ? AND (? IS NULL OR createdBy = ?) AND (? IS NULL OR divisionId = ?)
       GROUP BY entryEpochDay, accountCode`,
      [businessId, fromDay, toDay, createdBy, createdBy, division, division],
    ),

  /** Document amounts per type, excluding entries that were reversed (cancelled). */
  amountByType: (db: SqlDb, businessId: string, fromDay: number, toDay: number, createdBy: string | null, division: string | null = null) =>
    db.all<{ type: string; amountPaise: number }>(
      `SELECT e.type AS type, SUM(e.amountPaise) AS amountPaise FROM journal_entries e
       WHERE e.businessId = ? AND e.entryEpochDay BETWEEN ? AND ? AND (? IS NULL OR e.createdBy = ?) AND (? IS NULL OR e.divisionId = ?)
         AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = e.id)
       GROUP BY e.type`,
      [businessId, fromDay, toDay, createdBy, createdBy, division, division],
    ),

  /** Money actually received from customers (Cash/Bank/UPI debits on sales & receipts, not reversed). */
  async moneyReceived(db: SqlDb, businessId: string, fromDay: number, toDay: number, createdBy: string | null, division: string | null = null): Promise<number> {
    const r = await db.first<{ total: number }>(
      `SELECT COALESCE(SUM(l.debitPaise), 0) AS total FROM journal_lines l
       WHERE l.businessId = ? AND l.entryEpochDay BETWEEN ? AND ?
         AND l.accountCode IN ('1000','1010','1020') AND l.entryType IN ('sale','customer_receipt')
         AND (? IS NULL OR l.createdBy = ?) AND (? IS NULL OR l.divisionId = ?)
         AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = l.entryId)`,
      [businessId, fromDay, toDay, createdBy, createdBy, division, division],
    );
    return r?.total ?? 0;
  },

  recent: (db: SqlDb, businessId: string, limit: number, createdBy: string | null, division: string | null = null) =>
    db.all<{ id: string; type: string; entryEpochDay: number; amountPaise: number; narration: string; reversed: number; divisionId: string | null }>(
      `SELECT e.id, e.type, e.entryEpochDay, e.amountPaise, e.narration, e.divisionId,
              EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = e.id) AS reversed
       FROM journal_entries e WHERE e.businessId = ? AND (? IS NULL OR e.createdBy = ?) AND (? IS NULL OR e.divisionId = ?)
       ORDER BY e.entryEpochDay DESC, e.createdAtMillis DESC LIMIT ?`,
      [businessId, createdBy, createdBy, division, division, limit],
    ),

  async entryCount(db: SqlDb, businessId: string, fromDay: number, toDay: number, createdBy: string | null, division: string | null = null): Promise<number> {
    const r = await db.first<{ n: number }>(
      `SELECT COUNT(*) AS n FROM journal_entries WHERE businessId = ? AND entryEpochDay BETWEEN ? AND ? AND (? IS NULL OR createdBy = ?)
         AND (? IS NULL OR divisionId = ?)`,
      [businessId, fromDay, toDay, createdBy, createdBy, division, division],
    );
    return r?.n ?? 0;
  },

  async hasActiveEntryOfType(db: SqlDb, businessId: string, type: string): Promise<boolean> {
    const r = await db.first<{ x: number }>(
      `SELECT EXISTS (SELECT 1 FROM journal_entries e WHERE e.businessId = ? AND e.type = ?
         AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversesEntryId = e.id)) AS x`,
      [businessId, type],
    );
    return !!r?.x;
  },
};

export const syncDao = {
  nextBatch: (db: SqlDb, businessId: string, limit: number) =>
    db.all<SyncOpRow>(
      `SELECT * FROM sync_operations WHERE businessId = ? AND status IN ('PENDING','FAILED_RETRYABLE')
       ORDER BY createdAtMillis ASC LIMIT ?`,
      [businessId, limit],
    ),
  delete: (db: SqlDb, id: string) => db.run('DELETE FROM sync_operations WHERE id = ?', [id]),
  markFailed: (db: SqlDb, id: string, status: SyncOpRow['status'], error: string | null, now: number) =>
    db.run(`UPDATE sync_operations SET status = ?, attempts = attempts + 1, lastError = ?, updatedAtMillis = ? WHERE id = ?`, [status, error, now, id]),
  resetPermanentFailures: (db: SqlDb) => db.run(`UPDATE sync_operations SET status = 'PENDING' WHERE status = 'FAILED_PERMANENT'`),
  async counts(db: SqlDb): Promise<{ pending: number; failed: number; total: number; lastError: string | null }> {
    const r = await db.first<{ pending: number; failed: number; total: number }>(
      `SELECT SUM(status IN ('PENDING','FAILED_RETRYABLE')) AS pending, SUM(status = 'FAILED_PERMANENT') AS failed, COUNT(*) AS total FROM sync_operations`,
    );
    const e = await db.first<{ lastError: string }>(
      'SELECT lastError FROM sync_operations WHERE lastError IS NOT NULL ORDER BY updatedAtMillis DESC LIMIT 1',
    );
    return { pending: r?.pending ?? 0, failed: r?.failed ?? 0, total: r?.total ?? 0, lastError: e?.lastError ?? null };
  },
  cursor: (db: SqlDb, businessId: string, collection: string) =>
    db.first<{ lastSeconds: number; lastNanos: number; lastDocumentId: string }>(
      'SELECT lastSeconds, lastNanos, lastDocumentId FROM sync_cursors WHERE businessId = ? AND collection = ?',
      [businessId, collection],
    ),
  saveCursor: (db: SqlDb, businessId: string, collection: string, c: { seconds: number; nanos: number; documentId: string }) =>
    db.run(
      `INSERT INTO sync_cursors (businessId, collection, lastSeconds, lastNanos, lastDocumentId) VALUES (?,?,?,?,?)
       ON CONFLICT(businessId, collection) DO UPDATE SET lastSeconds = excluded.lastSeconds, lastNanos = excluded.lastNanos, lastDocumentId = excluded.lastDocumentId`,
      [businessId, collection, c.seconds, c.nanos, c.documentId],
    ),
  async getKv(db: SqlDb, key: string): Promise<string | null> {
    return (await db.first<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [key]))?.value ?? null;
  },
  setKv: (db: SqlDb, key: string, value: string | null) =>
    db.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]),
};
