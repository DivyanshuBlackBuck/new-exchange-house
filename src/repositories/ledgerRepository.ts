import { type SqlDb, dbEvents } from '@/database/db';
import { ledgerDao, type SyncOpRow } from '@/database/ledgerDao';
import { AUDIT_LOGS, JOURNAL_ENTRIES, entryToDto, type AuditLogDto } from '@/firebase/dtos';
import { type Division, type DivisionScope, type JournalEntry, type EntryType, accountByCode, isDivisionScope, isEntryType, validateEntry } from '@/features/accounting/ledger';
import type { AccountNet } from '@/features/accounting/calculator';
import { newId } from '@/utils/ids';
import type { DateRange, EpochDay } from '@/utils/dates';

export interface RecentEntry { id: string; type: EntryType; date: EpochDay; amount: number; narration: string; isReversed: boolean; division: DivisionScope | null }

const MIN_DAY = -1_000_000, MAX_DAY = 1_000_000;

/** Asks the sync layer to upload soon (injected so tests don't need a scheduler). */
export type SyncRequester = (businessId: string) => void;

const toNets = (rows: { accountCode: string; netPaise: number }[]): AccountNet[] =>
  rows.flatMap((r) => {
    const account = accountByCode(r.accountCode); // unknown codes from newer app versions are skipped
    return account ? [{ account, net: r.netPaise }] : [];
  });

export function createLedgerRepository(db: SqlDb, requestSync: SyncRequester, now: () => number = Date.now) {
  return {
    /**
     * Atomically stores the entry, its audit record and two outbox operations. Idempotent by
     * entry id: re-posting the same id (double tap, retry) changes nothing and still succeeds.
     */
    async post(entry: JournalEntry, auditAction: string): Promise<void> {
      validateEntry(entry);
      const dto = entryToDto(entry);
      const t = now();
      const audit: AuditLogDto = {
        id: newId(), businessId: entry.businessId, userId: entry.createdBy, action: auditAction, recordType: JOURNAL_ENTRIES,
        recordId: entry.id, timestampMillis: t, before: null,
        // Only a non-sensitive summary is logged; full detail lives in the entry itself.
        after: JSON.stringify({ type: entry.type, amountPaise: entry.amount }),
        reason: entry.reversesEntryId ? `reverses:${entry.reversesEntryId}` : null,
      };
      const op = (id: string, collection: string, documentId: string, payload: unknown, at: number): SyncOpRow => ({
        id, businessId: entry.businessId, collection, documentId, payloadJson: JSON.stringify(payload), status: 'PENDING',
        attempts: 0, lastError: null, createdAtMillis: at, updatedAtMillis: at,
      });
      await ledgerDao.postLocal(
        db, dto,
        { id: audit.id, businessId: audit.businessId, userId: audit.userId, action: audit.action, recordType: audit.recordType,
          recordId: audit.recordId, timestampMillis: t, beforeJson: null, afterJson: audit.after, reason: audit.reason },
        [op(`je_${entry.id}`, JOURNAL_ENTRIES, entry.id, dto, t), op(`al_${audit.id}`, AUDIT_LOGS, audit.id, audit, t + 1)],
      );
      dbEvents.notify('ledger', 'sync');
      requestSync(entry.businessId);
    },

    /** `division` null = combined (whole business); NEW / OLD = that division's books only. */
    async nets(businessId: string, range: DateRange | null, upTo: EpochDay | null, createdBy: string | null, division: Division | null = null): Promise<AccountNet[]> {
      return toNets(await ledgerDao.nets(db, businessId, range?.start ?? MIN_DAY, range?.end ?? upTo ?? MAX_DAY, createdBy, division));
    },
    async dailyNets(businessId: string, range: DateRange, createdBy: string | null, division: Division | null = null): Promise<Map<EpochDay, AccountNet[]>> {
      const m = new Map<EpochDay, AccountNet[]>();
      for (const r of await ledgerDao.dailyNets(db, businessId, range.start, range.end, createdBy, division)) {
        const account = accountByCode(r.accountCode);
        if (!account) continue;
        if (!m.has(r.entryEpochDay)) m.set(r.entryEpochDay, []);
        m.get(r.entryEpochDay)!.push({ account, net: r.netPaise });
      }
      return m;
    },
    async amountByType(businessId: string, range: DateRange, createdBy: string | null, division: Division | null = null): Promise<Partial<Record<EntryType, number>>> {
      const out: Partial<Record<EntryType, number>> = {};
      for (const r of await ledgerDao.amountByType(db, businessId, range.start, range.end, createdBy, division)) {
        if (isEntryType(r.type)) out[r.type] = r.amountPaise;
      }
      return out;
    },
    moneyReceived: (businessId: string, range: DateRange, createdBy: string | null, division: Division | null = null) =>
      ledgerDao.moneyReceived(db, businessId, range.start, range.end, createdBy, division),
    entryCount: (businessId: string, range: DateRange, createdBy: string | null, division: Division | null = null) =>
      ledgerDao.entryCount(db, businessId, range.start, range.end, createdBy, division),
    async recent(businessId: string, limit: number, createdBy: string | null, division: Division | null = null): Promise<RecentEntry[]> {
      return (await ledgerDao.recent(db, businessId, limit, createdBy, division)).flatMap((r) =>
        isEntryType(r.type)
          ? [{ id: r.id, type: r.type, date: r.entryEpochDay, amount: r.amountPaise, narration: r.narration, isReversed: !!r.reversed,
              division: (isDivisionScope(r.divisionId) ? r.divisionId : null) }]
          : [],
      );
    },
    hasActiveEntryOfType: (businessId: string, type: EntryType) => ledgerDao.hasActiveEntryOfType(db, businessId, type),
  };
}
export type LedgerRepository = ReturnType<typeof createLedgerRepository>;
