import type { SqlDb } from '@/database/db';
import { ledgerDao, syncDao } from '@/database/ledgerDao';
import {
  AUDIT_LOGS, DOCUMENTS, JOURNAL_ENTRIES, RECORDS, type JournalEntryDto, auditFromFirestore, documentFromFirestore, isBalanced,
  recordFromFirestore,
} from '@/firebase/dtos';
import { createBusinessRepository } from '@/repositories/businessRepository';
import { can, READABLE_ENTRY_TYPES, type Role } from '@/types/roles';
import type { Division } from '@/features/accounting/ledger';
import { classifyUnassigned } from '@/features/divisions/classify';
import { dbEvents } from '@/database/db';

export interface RemoteCursor { seconds: number; nanos: number; documentId: string }
export interface PulledPage { entries: JournalEntryDto[]; last: RemoteCursor | null; rawCount: number }
export interface PulledDocs { docs: { id: string; data: Record<string, any> }[]; last: RemoteCursor | null; rawCount: number }
/** `divisions`: only entries of these divisions (staff restricted to one division). */
export interface JournalFilter { createdBy?: string | null; types?: string[] | null; divisions?: string[] | null }
export type PullCollection = typeof DOCUMENTS | typeof RECORDS | typeof AUDIT_LOGS;

/** Abstraction over Firestore so the engine is unit-testable with a fake. */
export interface RemoteSyncDataSource {
  /** Creates the document only if absent (idempotent). True if created now. */
  createIfAbsent(businessId: string, collection: string, documentId: string, data: Record<string, unknown>): Promise<boolean>;
  /** Writes a record unless the server copy is newer (last-writer-wins). */
  upsertRecord(businessId: string, documentId: string, data: Record<string, unknown>): Promise<'written' | 'stale'>;
  pullJournal(businessId: string, after: RemoteCursor | null, filter: JournalFilter, limit: number): Promise<PulledPage>;
  /** `division`: only documents of that division (staff restricted to one division). */
  pullCollection(businessId: string, collection: PullCollection, after: RemoteCursor | null, limit: number, division?: string | null): Promise<PulledDocs>;
  memberRole(businessId: string, uid: string): Promise<Role | null>;
  /** Divisions the member works in (both for the owner and unrestricted staff). */
  memberDivisions(businessId: string, uid: string): Promise<Division[]>;
}

/** Errors that will not fix themselves by retrying (rules rejected the data, bad payload…). */
export const isPermanentError = (e: unknown): boolean => {
  const code = (e as { code?: string })?.code ?? '';
  return ['permission-denied', 'invalid-argument', 'failed-precondition', 'unauthenticated'].includes(code.replace(/^firestore\//, '')) ||
    e instanceof SyntaxError;
};

export type SyncOutcome = { kind: 'success' } | { kind: 'retry'; reason: string };

const PUSH_BATCH = 25, PULL_PAGE = 200, MAX_PAGES = 10;
const describe = (e: unknown) => {
  const err = e as { code?: string; message?: string; name?: string };
  return (err?.code ?? err?.name ?? 'Error') + (err?.message ? `: ${String(err.message).slice(0, 120)}` : '');
};

/**
 * SQLite ⇄ Firestore synchronisation.
 * PUSH: outbox oldest-first. Journal entries, documents and audit logs are immutable and uploaded
 *   as create-if-absent (retries never duplicate). Records (editable master data) are uploaded
 *   last-writer-wins: an older local edit never overwrites a newer server copy. Success deletes the
 *   op. Rule/validation rejections are parked FAILED_PERMANENT (visible, manually retryable);
 *   network errors stay retryable and stop the run (caller backs off).
 * PULL: by (syncedAt, docId) cursor per collection, insert-or-ignore (immutable) or LWW (records).
 *   Every journal entry is verified to balance and to belong to this business before import.
 *   Non-finance staff pull only the journal entry types their role needs (rules enforce the same).
 */
export function createSyncEngine(db: SqlDb, remote: RemoteSyncDataSource, now: () => number = Date.now) {
  const repo = createBusinessRepository(db, () => undefined, now);

  /** Who made a queued change (the rules only accept uploads by their author). */
  const authorOf = (data: Record<string, unknown>) => String(data.createdBy ?? data.userId ?? data.updatedBy ?? '');

  async function push(businessId: string, uid: string | null = null): Promise<string | null> {
    const attempted = new Set<string>();
    for (;;) {
      // Skipped items stay queued, so ask for enough rows to always reach new ones.
      const batch = (await syncDao.nextBatch(db, businessId, PUSH_BATCH + attempted.size)).filter((o) => !attempted.has(o.id));
      if (!batch.length) return null;
      for (const op of batch) {
        attempted.add(op.id);
        try {
          const data = JSON.parse(op.payloadJson) as Record<string, unknown>;
          // Another person's change (shared phone): keep it queued until they sign in again.
          if (uid && authorOf(data) && authorOf(data) !== uid) continue;
          if (op.collection === RECORDS) {
            await remote.upsertRecord(op.businessId, op.documentId, data);
            // Written or stale: either way the server now holds the winner; pull brings it down.
            await repo.markRecordSynced(op.documentId, Number(data.updatedAtMillis));
          } else if (op.collection === JOURNAL_ENTRIES || op.collection === AUDIT_LOGS || op.collection === DOCUMENTS) {
            await remote.createIfAbsent(op.businessId, op.collection, op.documentId, data);
            if (op.collection === JOURNAL_ENTRIES) await ledgerDao.markSynced(db, op.documentId);
            if (op.collection === DOCUMENTS) await repo.markDocumentSynced(op.documentId);
          } else {
            throw new SyntaxError(`No codec for ${op.collection}`);
          }
          await syncDao.delete(db, op.id);
        } catch (e) {
          const permanent = isPermanentError(e);
          await syncDao.markFailed(db, op.id, permanent ? 'FAILED_PERMANENT' : 'FAILED_RETRYABLE', describe(e), now());
          if (!permanent) return describe(e); // probably offline: stop and back off
        }
      }
    }
  }

  async function cursorOf(businessId: string, key: string): Promise<RemoteCursor | null> {
    const saved = await syncDao.cursor(db, businessId, key);
    return saved ? { seconds: saved.lastSeconds, nanos: saved.lastNanos, documentId: saved.lastDocumentId } : null;
  }

  async function pullJournalWith(businessId: string, key: string, filter: JournalFilter) {
    let cursor = await cursorOf(businessId, key);
    for (let page = 0; page < MAX_PAGES; page++) {
      const p = await remote.pullJournal(businessId, cursor, filter, PULL_PAGE);
      for (const dto of p.entries) {
        if (dto.businessId !== businessId || !isBalanced(dto)) continue; // never import corrupt data
        if (!(await ledgerDao.insertRemote(db, dto))) await ledgerDao.markSynced(db, dto.id);
      }
      if (!p.last) return;
      cursor = p.last;
      await syncDao.saveCursor(db, businessId, key, p.last);
      if (p.rawCount < PULL_PAGE) return;
    }
  }

  async function pullOther(businessId: string, collection: PullCollection, division: Division | null = null) {
    const key = division ? `${collection}@${division}` : collection;
    let cursor = await cursorOf(businessId, key);
    for (let page = 0; page < MAX_PAGES; page++) {
      const p = await remote.pullCollection(businessId, collection, cursor, PULL_PAGE, division);
      for (const { id, data } of p.docs) {
        if (collection === DOCUMENTS) {
          const dto = documentFromFirestore(id, data);
          if (dto && dto.businessId === businessId) await repo.importDocument(dto);
        } else if (collection === RECORDS) {
          const dto = recordFromFirestore(id, data);
          if (dto && dto.businessId === businessId) await repo.importRecord(dto);
        } else {
          const dto = auditFromFirestore(id, data);
          if (dto && dto.businessId === businessId) await repo.importAudit(dto);
        }
      }
      if (!p.last) return;
      cursor = p.last;
      await syncDao.saveCursor(db, businessId, key, p.last);
      if (p.rawCount < PULL_PAGE) return;
    }
  }

  async function pull(businessId: string, uid: string): Promise<void> {
    const role = await remote.memberRole(businessId, uid);
    if (!role) return;
    const divisions = await remote.memberDivisions(businessId, uid);
    // Staff limited to one division only ever download that division (the rules enforce the same).
    const only: Division | null = divisions.length === 1 ? divisions[0] : null;
    // Master data first, so documents and entries that reference products/parties find them.
    await pullOther(businessId, RECORDS);
    await pullOther(businessId, DOCUMENTS, only);
    if (can(role, 'view_financial_summary')) {
      if (only) await pullJournalWith(businessId, `${JOURNAL_ENTRIES}%${only}`, { divisions: [only, 'SHARED'] });
      else await pullJournalWith(businessId, JOURNAL_ENTRIES, {});
      await pullOther(businessId, AUDIT_LOGS);
    } else {
      await pullJournalWith(businessId, `${JOURNAL_ENTRIES}#${uid}`, { createdBy: uid });
      const types = READABLE_ENTRY_TYPES[role];
      if (types?.length) await pullJournalWith(businessId, `${JOURNAL_ENTRIES}@${role}${only ? `%${only}` : ''}`, { types, divisions: only ? [only] : null });
    }
    // Older cloud data without a division: classify what is certain (the rest is flagged).
    await db.transaction((tx) => classifyUnassigned(tx));
  }

  return {
    push,
    pull,
    async run(businessId: string, uid: string): Promise<SyncOutcome> {
      const pushProblem = await push(businessId, uid);
      let pullProblem: string | null = null;
      try {
        await pull(businessId, uid);
      } catch (e) {
        pullProblem = describe(e);
      }
      dbEvents.notify('ledger', 'sync');
      const problem = pushProblem ?? pullProblem;
      if (problem) {
        await syncDao.setKv(db, 'sync_last_error', problem);
        return { kind: 'retry', reason: problem };
      }
      await syncDao.setKv(db, 'sync_last_success', String(now()));
      await syncDao.setKv(db, 'sync_last_error', null);
      return { kind: 'success' };
    },
  };
}
export type SyncEngine = ReturnType<typeof createSyncEngine>;
