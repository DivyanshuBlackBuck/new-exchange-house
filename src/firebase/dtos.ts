import { type JournalEntry, accountByCode, ACCOUNTS, totalCredit, totalDebit } from '@/features/accounting/ledger';
import { type BusinessDocument, type BusinessRecord, MAX_DOC_ITEMS, isDocType, isRecordKind } from '@/features/documents/types';

/**
 * Wire formats stored in the outbox (JSON) and in Firestore. Field names are validated by
 * firestore.rules — change both together and bump SCHEMA_VERSION. Identical to the Phase-1
 * Kotlin format, so the same rules and rules tests apply.
 */
export const SCHEMA_VERSION = 1;
export const JOURNAL_ENTRIES = 'journal_entries';
export const AUDIT_LOGS = 'audit_logs';

export interface JournalLineDto { a: string; d: number; c: number; p: string | null; t: string | null }
export interface JournalEntryDto {
  id: string; businessId: string; branchId: string; type: string; epochDay: number; amountPaise: number;
  sourceId: string | null; narration: string; reversesEntryId: string | null; createdBy: string; createdAtMillis: number;
  totalDebitPaise: number; totalCreditPaise: number; lines: JournalLineDto[];
}
export interface AuditLogDto {
  id: string; businessId: string; userId: string; action: string; recordType: string; recordId: string;
  timestampMillis: number; before: string | null; after: string | null; reason: string | null;
}

export function entryToDto(e: JournalEntry): JournalEntryDto {
  return {
    id: e.id, businessId: e.businessId, branchId: e.branchId, type: e.type, epochDay: e.date, amountPaise: e.amount,
    sourceId: e.sourceId ?? null, narration: e.narration, reversesEntryId: e.reversesEntryId ?? null, createdBy: e.createdBy,
    createdAtMillis: e.createdAtMillis, totalDebitPaise: totalDebit(e), totalCreditPaise: totalCredit(e),
    lines: e.lines.map((l) => ({ a: ACCOUNTS[l.account].code, d: l.debit, c: l.credit, p: l.partyId ?? null, t: l.tag ?? null })),
  };
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Parses a downloaded document defensively; returns null for anything malformed. */
export function dtoFromFirestore(id: string, d: Record<string, any>): JournalEntryDto | null {
  if (!Array.isArray(d.lines)) return null;
  const lines: JournalLineDto[] = [];
  for (const l of d.lines) {
    if (typeof l?.a !== 'string' || !isInt(l.d) || !isInt(l.c)) return null;
    lines.push({ a: l.a, d: l.d, c: l.c, p: str(l.p), t: str(l.t) });
  }
  const required = [d.businessId, d.branchId, d.type, d.createdBy];
  if (required.some((v) => typeof v !== 'string')) return null;
  if (![d.epochDay, d.amountPaise, d.createdAtMillis, d.totalDebitPaise, d.totalCreditPaise].every(isInt)) return null;
  return {
    id, businessId: d.businessId, branchId: d.branchId, type: d.type, epochDay: d.epochDay, amountPaise: d.amountPaise,
    sourceId: str(d.sourceId), narration: str(d.narration) ?? '', reversesEntryId: str(d.reversesEntryId), createdBy: d.createdBy,
    createdAtMillis: d.createdAtMillis, totalDebitPaise: d.totalDebitPaise, totalCreditPaise: d.totalCreditPaise, lines,
  };
}

/** Integrity check for downloaded entries; corrupt or unbalanced docs are never imported. */
export function isBalanced(dto: JournalEntryDto): boolean {
  if (dto.lines.length < 2) return false;
  let d = 0, c = 0;
  for (const l of dto.lines) {
    if (l.d < 0 || l.c < 0 || (l.d > 0) === (l.c > 0)) return false;
    if (!accountByCode(l.a)) return false;
    d += l.d; c += l.c;
  }
  return d === c && d === dto.totalDebitPaise;
}

// ---------------------------------------------------------------------------------------------
// Business documents (immutable) and records (editable master data, last-writer-wins).

export const DOCUMENTS = 'documents';
export const RECORDS = 'records';

export interface DocumentDto {
  id: string; businessId: string; branchId: string; docType: string; epochDay: number; number: string | null;
  partyId: string | null; journalEntryId: string | null; refId: string | null; body: Record<string, unknown>;
  createdBy: string; createdAtMillis: number;
}
export interface RecordDto {
  id: string; businessId: string; kind: string; data: Record<string, unknown>; active: boolean;
  updatedAtMillis: number; updatedBy: string; createdAtMillis: number;
}

export function documentToDto(d: BusinessDocument): DocumentDto {
  return {
    id: d.id, businessId: d.businessId, branchId: d.branchId, docType: d.docType, epochDay: d.date, number: d.number,
    partyId: d.partyId, journalEntryId: d.journalEntryId, refId: d.refId, body: d.body as unknown as Record<string, unknown>,
    createdBy: d.createdBy, createdAtMillis: d.createdAtMillis,
  };
}
export function dtoToDocument(dto: DocumentDto): BusinessDocument | null {
  if (!isDocType(dto.docType)) return null;
  return {
    id: dto.id, businessId: dto.businessId, branchId: dto.branchId, docType: dto.docType, date: dto.epochDay, number: dto.number,
    partyId: dto.partyId, journalEntryId: dto.journalEntryId, refId: dto.refId, body: dto.body as never, createdBy: dto.createdBy,
    createdAtMillis: dto.createdAtMillis,
  };
}
export function recordToDto(r: BusinessRecord): RecordDto {
  return {
    id: r.id, businessId: r.businessId, kind: r.kind, data: r.data as unknown as Record<string, unknown>, active: r.active,
    updatedAtMillis: r.updatedAtMillis, updatedBy: r.updatedBy, createdAtMillis: r.createdAtMillis,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Firestore → plain JSON (Timestamps and other class instances are dropped). */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (isObj(v)) {
    if (Object.getPrototypeOf(v) !== Object.prototype) return null;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  }
  return v;
}

/** Parses a downloaded document defensively; returns null for anything malformed. */
export function documentFromFirestore(id: string, d: Record<string, any>): DocumentDto | null {
  if (![d.businessId, d.branchId, d.docType, d.createdBy].every((v) => typeof v === 'string')) return null;
  if (!isDocType(d.docType) || !isInt(d.epochDay) || !isInt(d.createdAtMillis) || !isObj(d.body)) return null;
  const dto: DocumentDto = {
    id, businessId: d.businessId, branchId: d.branchId, docType: d.docType, epochDay: d.epochDay, number: str(d.number),
    partyId: str(d.partyId), journalEntryId: str(d.journalEntryId), refId: str(d.refId), body: plain(d.body) as Record<string, unknown>,
    createdBy: d.createdBy, createdAtMillis: d.createdAtMillis,
  };
  return isValidDocumentDto(dto) ? dto : null;
}

export function recordFromFirestore(id: string, d: Record<string, any>): RecordDto | null {
  if (![d.businessId, d.kind, d.updatedBy].every((v) => typeof v === 'string')) return null;
  if (!isRecordKind(d.kind) || !isInt(d.updatedAtMillis) || !isInt(d.createdAtMillis) || typeof d.active !== 'boolean' || !isObj(d.data)) return null;
  if (typeof d.data.name !== 'string') return null;
  return {
    id, businessId: d.businessId, kind: d.kind, data: plain(d.data) as Record<string, unknown>, active: d.active,
    updatedAtMillis: d.updatedAtMillis, updatedBy: d.updatedBy, createdAtMillis: d.createdAtMillis,
  };
}

export function auditFromFirestore(id: string, d: Record<string, any>): AuditLogDto | null {
  if (![d.businessId, d.userId, d.action, d.recordType, d.recordId].every((v) => typeof v === 'string') || !isInt(d.timestampMillis)) return null;
  return {
    id, businessId: d.businessId, userId: d.userId, action: d.action, recordType: d.recordType, recordId: d.recordId,
    timestampMillis: d.timestampMillis, before: str(d.before), after: str(d.after), reason: str(d.reason),
  };
}

/** Structural integrity of a document (item quantities and money are whole numbers, sizes bounded). */
export function isValidDocumentDto(dto: DocumentDto): boolean {
  if (!isDocType(dto.docType)) return false;
  const items = (dto.body as { items?: unknown }).items;
  if (items !== undefined) {
    if (!Array.isArray(items) || items.length > MAX_DOC_ITEMS) return false;
    for (const i of items) {
      if (!isObj(i) || typeof i.productId !== 'string' || !isInt(i.qty) || (i.qty as number) <= 0) return false;
      for (const k of ['unitPaise', 'netPaise', 'taxPaise', 'costPaise']) if (i[k] !== undefined && !isInt(i[k])) return false;
    }
  }
  if (dto.docType === 'void' && typeof (dto.body as { voidsId?: unknown }).voidsId !== 'string') return false;
  if (dto.docType === 'stock_adjustment' && !isInt((dto.body as { qtyDelta?: unknown }).qtyDelta)) return false;
  return true;
}
