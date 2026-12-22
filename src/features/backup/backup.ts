import { type SqlDb, dbEvents } from '@/database/db';
import { insertEntry } from '@/database/ledgerDao';
import { SCHEMA_VERSION as DB_SCHEMA_VERSION } from '@/database/schema';
import {
  DOCUMENTS, JOURNAL_ENTRIES, RECORDS, type AuditLogDto, type DocumentDto, type JournalEntryDto, type RecordDto,
  isBalanced, isValidDocumentDto,
} from '@/firebase/dtos';
import { isRecordKind } from '@/features/documents/types';
import { deriveMovements, insertAudit, insertDocRow, upsertRecordRow } from '@/repositories/businessRepository';

/**
 * Local backup file (JSON). Contains every business record on this phone. Product photos are not
 * included (they are files on the phone). Restoring never overwrites or deletes anything: financial
 * records are insert-only (duplicates skipped by id) and master data keeps whichever version is newer.
 */
export const BACKUP_FORMAT = 'neh-backup';
export const BACKUP_VERSION = 1;

type Synced<T> = T & { synced: boolean };
export interface BackupData {
  journal_entries: Synced<JournalEntryDto>[];
  documents: Synced<DocumentDto>[];
  records: Synced<RecordDto>[];
  audit_logs: AuditLogDto[];
}
export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  dbSchemaVersion: number;
  businessId: string;
  businessName: string;
  exportedAt: number;
  exportedBy: string;
  appVersion: string;
  counts: Record<keyof BackupData, number>;
  /** FNV-1a checksum of JSON(data): detects a damaged or hand-edited file. */
  checksum: string;
  data: BackupData;
}

/** 64-bit FNV-1a as hex (integrity, not security). */
export function checksumOf(text: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n, mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, '0');
}

export async function createBackup(db: SqlDb, meta: { businessId: string; businessName: string; exportedBy: string; appVersion: string }, now = Date.now()): Promise<BackupFile> {
  const bid = meta.businessId;
  const entries = await db.all<{
    id: string; businessId: string; branchId: string; divisionId: string | null; type: string; entryEpochDay: number; amountPaise: number; sourceId: string | null; narration: string;
    reversesEntryId: string | null; createdBy: string; createdAtMillis: number; synced: number;
  }>('SELECT * FROM journal_entries WHERE businessId = ? ORDER BY createdAtMillis, id', [bid]);
  const lines = await db.all<{ entryId: string; accountCode: string; debitPaise: number; creditPaise: number; partyId: string | null; tag: string | null; divisionId: string | null }>(
    'SELECT entryId, accountCode, debitPaise, creditPaise, partyId, tag, divisionId FROM journal_lines WHERE businessId = ? ORDER BY entryId, lineNo', [bid]);
  const byEntry = new Map<string, JournalEntryDto['lines']>();
  for (const l of lines) {
    if (!byEntry.has(l.entryId)) byEntry.set(l.entryId, []);
    byEntry.get(l.entryId)!.push({ a: l.accountCode, d: l.debitPaise, c: l.creditPaise, p: l.partyId, t: l.tag, v: l.divisionId });
  }
  const journal_entries = entries.map((e) => {
    const ls = byEntry.get(e.id) ?? [];
    const td = ls.reduce((s, l) => s + l.d, 0), tc = ls.reduce((s, l) => s + l.c, 0);
    return {
      id: e.id, businessId: e.businessId, branchId: e.branchId, divisionId: e.divisionId, type: e.type, epochDay: e.entryEpochDay, amountPaise: e.amountPaise, sourceId: e.sourceId,
      narration: e.narration, reversesEntryId: e.reversesEntryId, createdBy: e.createdBy, createdAtMillis: e.createdAtMillis,
      totalDebitPaise: td, totalCreditPaise: tc, lines: ls, synced: !!e.synced,
    };
  });
  const documents = (await db.all<{
    id: string; businessId: string; branchId: string; divisionId: string | null; docType: string; entryEpochDay: number; number: string | null; partyId: string | null;
    journalEntryId: string | null; refId: string | null; bodyJson: string; createdBy: string; createdAtMillis: number; synced: number;
  }>('SELECT * FROM documents WHERE businessId = ? ORDER BY createdAtMillis, id', [bid])).map((d) => ({
    id: d.id, businessId: d.businessId, branchId: d.branchId, divisionId: d.divisionId, docType: d.docType, epochDay: d.entryEpochDay, number: d.number, partyId: d.partyId,
    journalEntryId: d.journalEntryId, refId: d.refId, body: JSON.parse(d.bodyJson), createdBy: d.createdBy, createdAtMillis: d.createdAtMillis, synced: !!d.synced,
  }));
  const records = (await db.all<{
    id: string; businessId: string; kind: string; dataJson: string; active: number; updatedAtMillis: number; updatedBy: string; createdAtMillis: number; synced: number;
  }>('SELECT * FROM records WHERE businessId = ? ORDER BY createdAtMillis, id', [bid])).map((r) => ({
    id: r.id, businessId: r.businessId, kind: r.kind, data: JSON.parse(r.dataJson), active: !!r.active, updatedAtMillis: r.updatedAtMillis,
    updatedBy: r.updatedBy, createdAtMillis: r.createdAtMillis, synced: !!r.synced,
  }));
  const audit_logs = (await db.all<{
    id: string; businessId: string; userId: string; action: string; recordType: string; recordId: string; timestampMillis: number;
    beforeJson: string | null; afterJson: string | null; reason: string | null;
  }>('SELECT * FROM audit_logs WHERE businessId = ? ORDER BY timestampMillis, id', [bid])).map((a) => ({
    id: a.id, businessId: a.businessId, userId: a.userId, action: a.action, recordType: a.recordType, recordId: a.recordId,
    timestampMillis: a.timestampMillis, before: a.beforeJson, after: a.afterJson, reason: a.reason,
  }));
  const data: BackupData = { journal_entries, documents, records, audit_logs };
  return {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, dbSchemaVersion: DB_SCHEMA_VERSION, businessId: bid, businessName: meta.businessName,
    exportedAt: now, exportedBy: meta.exportedBy, appVersion: meta.appVersion,
    counts: { journal_entries: journal_entries.length, documents: documents.length, records: records.length, audit_logs: audit_logs.length },
    checksum: checksumOf(JSON.stringify(data)), data,
  };
}

export type BackupProblem =
  | 'not_json' | 'wrong_format' | 'newer_version' | 'checksum' | 'counts' | 'other_business' | 'invalid_entry' | 'invalid_document' | 'invalid_record';

const isInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v);
const isStr = (v: unknown) => typeof v === 'string';

/** Parses and fully validates a backup file before anything touches the database. */
export function parseBackup(text: string, businessId: string): { ok: true; backup: BackupFile } | { ok: false; problem: BackupProblem; detail?: string } {
  let b: BackupFile;
  try {
    b = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, problem: 'not_json' };
  }
  if (!b || b.format !== BACKUP_FORMAT || !b.data || typeof b.data !== 'object') return { ok: false, problem: 'wrong_format' };
  if (!isInt(b.version) || b.version > BACKUP_VERSION) return { ok: false, problem: 'newer_version' };
  for (const k of ['journal_entries', 'documents', 'records', 'audit_logs'] as const) if (!Array.isArray(b.data[k])) return { ok: false, problem: 'wrong_format' };
  if (checksumOf(JSON.stringify(b.data)) !== b.checksum) return { ok: false, problem: 'checksum' };
  if (b.businessId !== businessId) return { ok: false, problem: 'other_business' };
  for (const k of ['journal_entries', 'documents', 'records', 'audit_logs'] as const) {
    if (b.counts?.[k] !== b.data[k].length) return { ok: false, problem: 'counts' };
  }
  for (const e of b.data.journal_entries) {
    if (!isStr(e.id) || e.businessId !== businessId || !isStr(e.type) || !isInt(e.epochDay) || !isInt(e.amountPaise) || !Array.isArray(e.lines)
      || e.lines.some((l) => !isStr(l.a) || !isInt(l.d) || !isInt(l.c)) || !isBalanced(e)) return { ok: false, problem: 'invalid_entry', detail: String(e.id) };
  }
  for (const d of b.data.documents) {
    if (!isStr(d.id) || d.businessId !== businessId || !isInt(d.epochDay) || !d.body || !isValidDocumentDto(d)) return { ok: false, problem: 'invalid_document', detail: String(d.id) };
  }
  for (const r of b.data.records) {
    if (!isStr(r.id) || r.businessId !== businessId || !isRecordKind(r.kind) || !r.data || !isStr((r.data as { name?: unknown }).name) || !isInt(r.updatedAtMillis))
      return { ok: false, problem: 'invalid_record', detail: String(r.id) };
  }
  return { ok: true, backup: b };
}

export interface RestorePreview {
  businessName: string; exportedAt: number;
  journal_entries: { total: number; new: number }; documents: { total: number; new: number };
  records: { total: number; new: number; newer: number }; audit_logs: { total: number; new: number };
}

/** What a restore would add (duplicates are counted, never written twice). */
export async function previewRestore(db: SqlDb, b: BackupFile): Promise<RestorePreview> {
  const exists = async (table: string, ids: string[]) => {
    let n = 0;
    for (const id of ids) if (await db.first(`SELECT 1 AS x FROM ${table} WHERE id = ?`, [id])) n++;
    return n;
  };
  let newer = 0, fresh = 0;
  for (const r of b.data.records) {
    const cur = await db.first<{ updatedAtMillis: number }>('SELECT updatedAtMillis FROM records WHERE id = ?', [r.id]);
    if (!cur) fresh++;
    else if (r.updatedAtMillis > cur.updatedAtMillis) newer++;
  }
  const je = b.data.journal_entries.map((e) => e.id), docs = b.data.documents.map((d) => d.id), al = b.data.audit_logs.map((a) => a.id);
  return {
    businessName: b.businessName, exportedAt: b.exportedAt,
    journal_entries: { total: je.length, new: je.length - (await exists('journal_entries', je)) },
    documents: { total: docs.length, new: docs.length - (await exists('documents', docs)) },
    records: { total: b.data.records.length, new: fresh, newer },
    audit_logs: { total: al.length, new: al.length - (await exists('audit_logs', al)) },
  };
}

/**
 * Applies a validated backup in ONE transaction (all or nothing). Items that were never uploaded
 * when the backup was made are queued for sync (create-if-absent, so this is safe to repeat).
 */
export async function applyRestore(db: SqlDb, b: BackupFile, now = Date.now()): Promise<{ added: number }> {
  let added = 0;
  await db.transaction(async (tx) => {
    let seq = 0;
    const queue = async (collection: string, documentId: string, payload: unknown, id: string) => {
      await tx.run(
        `INSERT OR IGNORE INTO sync_operations (id, businessId, collection, documentId, payloadJson, status, attempts, lastError, createdAtMillis, updatedAtMillis)
         VALUES (?,?,?,?,?,'PENDING',0,NULL,?,?)`,
        [id, b.businessId, collection, documentId, JSON.stringify(payload), now + seq++, now],
      );
    };
    for (const { synced, ...r } of b.data.records) {
      const cur = await tx.first<{ updatedAtMillis: number }>('SELECT updatedAtMillis FROM records WHERE id = ?', [r.id]);
      if (cur && cur.updatedAtMillis >= r.updatedAtMillis) continue;
      await upsertRecordRow(tx, r, synced);
      added++;
      if (!synced) await queue(RECORDS, r.id, r, `${RECORDS}_${r.id}_${r.updatedAtMillis}`);
    }
    for (const { synced, ...e } of b.data.journal_entries) {
      if (await insertEntry(tx, e, synced)) {
        added++;
        if (!synced) await queue(JOURNAL_ENTRIES, e.id, e, `je_${e.id}`);
      }
    }
    for (const { synced, ...d } of b.data.documents) {
      if (await insertDocRow(tx, d, synced)) {
        await deriveMovements(tx, d);
        added++;
        if (!synced) await queue(DOCUMENTS, d.id, d, `${DOCUMENTS}_${d.id}`);
      }
    }
    for (const a of b.data.audit_logs) {
      if (!(await tx.first('SELECT 1 AS x FROM audit_logs WHERE id = ?', [a.id]))) {
        await insertAudit(tx, a);
        added++;
      }
    }
  });
  dbEvents.notify('ledger', 'sync');
  return { added };
}
