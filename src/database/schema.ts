import type { SqlDb } from './db';
import { classifyUnassigned } from '@/features/divisions/classify';

/**
 * Versioned schema. Each migration runs once, in order, inside a transaction; the version is kept
 * in PRAGMA user_version. Never drop or recreate tables with unsynced financial data.
 */
export type Migration = string | ((tx: SqlDb) => Promise<void>);
export const MIGRATIONS: Migration[] = [
  // v1 — Phase 1
  `
  CREATE TABLE IF NOT EXISTS journal_entries (
    id TEXT PRIMARY KEY NOT NULL,
    businessId TEXT NOT NULL,
    branchId TEXT NOT NULL,
    type TEXT NOT NULL,
    entryEpochDay INTEGER NOT NULL,
    amountPaise INTEGER NOT NULL,
    sourceId TEXT,
    narration TEXT NOT NULL,
    reversesEntryId TEXT,
    createdBy TEXT NOT NULL,
    createdAtMillis INTEGER NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_je_business_day ON journal_entries(businessId, entryEpochDay);
  CREATE INDEX IF NOT EXISTS ix_je_business_type ON journal_entries(businessId, type);
  CREATE INDEX IF NOT EXISTS ix_je_reverses ON journal_entries(reversesEntryId);

  CREATE TABLE IF NOT EXISTS journal_lines (
    entryId TEXT NOT NULL,
    lineNo INTEGER NOT NULL,
    businessId TEXT NOT NULL,
    entryEpochDay INTEGER NOT NULL,
    entryType TEXT NOT NULL,
    createdBy TEXT NOT NULL,
    accountCode TEXT NOT NULL,
    debitPaise INTEGER NOT NULL CHECK (debitPaise >= 0),
    creditPaise INTEGER NOT NULL CHECK (creditPaise >= 0),
    partyId TEXT,
    tag TEXT,
    PRIMARY KEY (entryId, lineNo)
  );
  CREATE INDEX IF NOT EXISTS ix_jl_business_day_acct ON journal_lines(businessId, entryEpochDay, accountCode);
  CREATE INDEX IF NOT EXISTS ix_jl_business_acct_party ON journal_lines(businessId, accountCode, partyId);

  CREATE TABLE IF NOT EXISTS sync_operations (
    id TEXT PRIMARY KEY NOT NULL,
    businessId TEXT NOT NULL,
    collection TEXT NOT NULL,
    documentId TEXT NOT NULL,
    payloadJson TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    lastError TEXT,
    createdAtMillis INTEGER NOT NULL,
    updatedAtMillis INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_sync_status ON sync_operations(status, createdAtMillis);

  CREATE TABLE IF NOT EXISTS sync_cursors (
    businessId TEXT NOT NULL,
    collection TEXT NOT NULL,
    lastSeconds INTEGER NOT NULL,
    lastNanos INTEGER NOT NULL,
    lastDocumentId TEXT NOT NULL,
    PRIMARY KEY (businessId, collection)
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY NOT NULL,
    businessId TEXT NOT NULL,
    userId TEXT NOT NULL,
    action TEXT NOT NULL,
    recordType TEXT NOT NULL,
    recordId TEXT NOT NULL,
    timestampMillis INTEGER NOT NULL,
    beforeJson TEXT,
    afterJson TEXT,
    reason TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_audit_business_time ON audit_logs(businessId, timestampMillis);

  CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT
  );
  `,

  // v2 — business modules: documents, master data, stock, attachments, idempotency
  `
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY NOT NULL,
    businessId TEXT NOT NULL,
    branchId TEXT NOT NULL,
    docType TEXT NOT NULL,
    entryEpochDay INTEGER NOT NULL,
    number TEXT,
    partyId TEXT,
    journalEntryId TEXT,
    refId TEXT,
    bodyJson TEXT NOT NULL,
    createdBy TEXT NOT NULL,
    createdAtMillis INTEGER NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_doc_business_type_day ON documents(businessId, docType, entryEpochDay);
  CREATE INDEX IF NOT EXISTS ix_doc_ref ON documents(refId);
  CREATE INDEX IF NOT EXISTS ix_doc_party ON documents(businessId, partyId);
  CREATE INDEX IF NOT EXISTS ix_doc_entry ON documents(journalEntryId);

  CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY NOT NULL,
    businessId TEXT NOT NULL,
    kind TEXT NOT NULL,
    subKind TEXT,
    name TEXT NOT NULL,
    dataJson TEXT NOT NULL,
    active INTEGER NOT NULL,
    updatedAtMillis INTEGER NOT NULL,
    updatedBy TEXT NOT NULL,
    createdAtMillis INTEGER NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_rec_business_kind ON records(businessId, kind, subKind, name);

  -- Derived from documents (rebuildable): quantity on hand = SUM(qty).
  CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY NOT NULL,
    businessId TEXT NOT NULL,
    productId TEXT NOT NULL,
    documentId TEXT NOT NULL,
    docType TEXT NOT NULL,
    qty INTEGER NOT NULL,
    entryEpochDay INTEGER NOT NULL,
    createdAtMillis INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_sm_product ON stock_movements(businessId, productId);
  CREATE INDEX IF NOT EXISTS ix_sm_document ON stock_movements(documentId);

  -- Photos and receipts stay on this phone (no paid storage).
  CREATE TABLE IF NOT EXISTS local_files (
    id TEXT PRIMARY KEY NOT NULL,
    businessId TEXT NOT NULL,
    ownerType TEXT NOT NULL,
    ownerId TEXT NOT NULL,
    uri TEXT NOT NULL,
    createdAtMillis INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_files_owner ON local_files(ownerType, ownerId);

  -- Idempotency: one row per completed operation id; a repeated id writes nothing.
  CREATE TABLE IF NOT EXISTS committed_ops (
    id TEXT PRIMARY KEY NOT NULL,
    createdAtMillis INTEGER NOT NULL
  );
  `,

  // v3 — two divisions (NEW / OLD furniture) under one business. Additive only: existing rows keep
  // everything they had; divisionId is filled in only where it is certain (see classify.ts).
  async (tx) => {
    await tx.exec(`
      ALTER TABLE journal_entries ADD COLUMN divisionId TEXT;
      ALTER TABLE journal_lines ADD COLUMN divisionId TEXT;
      ALTER TABLE documents ADD COLUMN divisionId TEXT;
      ALTER TABLE records ADD COLUMN divisionId TEXT;
      CREATE INDEX IF NOT EXISTS ix_jl_business_div_acct_day ON journal_lines(businessId, divisionId, accountCode, entryEpochDay);
      CREATE INDEX IF NOT EXISTS ix_jl_business_div_acct_party ON journal_lines(businessId, divisionId, accountCode, partyId);
      CREATE INDEX IF NOT EXISTS ix_je_business_div_day ON journal_entries(businessId, divisionId, entryEpochDay);
      CREATE INDEX IF NOT EXISTS ix_doc_business_div_type ON documents(businessId, divisionId, docType, entryEpochDay);
      CREATE INDEX IF NOT EXISTS ix_rec_business_kind_div ON records(businessId, kind, divisionId);
    `);
    await classifyUnassigned(tx);
  },
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function migrate(db: SqlDb): Promise<void> {
  const row = await db.first<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  for (let v = current; v < MIGRATIONS.length; v++) {
    await db.transaction(async (tx) => {
      const m = MIGRATIONS[v];
      if (typeof m === 'string') await tx.exec(m);
      else await m(tx);
      await tx.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

/** Wipes all business data (sign-out). */
export async function clearAll(db: SqlDb): Promise<void> {
  await db.transaction(async (tx) => {
    for (const t of [
      'journal_lines', 'journal_entries', 'sync_operations', 'sync_cursors', 'audit_logs', 'kv', 'documents', 'records',
      'stock_movements', 'local_files', 'committed_ops',
    ]) {
      await tx.run(`DELETE FROM ${t}`);
    }
  });
}
