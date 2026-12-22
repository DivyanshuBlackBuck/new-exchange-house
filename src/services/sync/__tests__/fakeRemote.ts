import type { JournalFilter, PullCollection, PulledDocs, PulledPage, RemoteCursor, RemoteSyncDataSource } from '../syncEngine';
import { JOURNAL_ENTRIES, type JournalEntryDto } from '@/firebase/dtos';
import type { Role } from '@/types/roles';

/** In-memory stand-in for Firestore with the same semantics the app relies on. */
export class FakeRemote implements RemoteSyncDataSource {
  docs = new Map<string, Record<string, unknown>>();
  failure: unknown = null;
  role: Role | null = 'owner';
  remoteEntries: JournalEntryDto[] = [];
  journalFilters: JournalFilter[] = [];
  /** Server-ordered log per collection (like syncedAt order). */
  log = new Map<string, { id: string; data: Record<string, any>; seq?: number }[]>();
  private seq = 0;
  private append(c: string, id: string, data: Record<string, unknown>) {
    const l = this.log.get(c) ?? [];
    // Like syncedAt: every write moves the document to the end of the server order.
    this.log.set(c, [...l.filter((x) => x.id !== id), { id, data, seq: ++this.seq }]);
  }
  async createIfAbsent(b: string, c: string, id: string, data: Record<string, unknown>) {
    if (this.failure) throw this.failure;
    const k = `${b}/${c}/${id}`;
    if (this.docs.has(k)) return false;
    this.docs.set(k, data);
    if (c === JOURNAL_ENTRIES) this.remoteEntries.push(data as unknown as JournalEntryDto);
    else this.append(c, id, data);
    return true;
  }
  async upsertRecord(b: string, id: string, data: Record<string, unknown>) {
    if (this.failure) throw this.failure;
    const k = `${b}/records/${id}`;
    const cur = this.docs.get(k);
    if (cur && (cur.updatedAtMillis as number) > (data.updatedAtMillis as number)) return 'stale' as const;
    this.docs.set(k, data);
    this.append('records', id, data);
    return 'written' as const;
  }
  async pullJournal(_b: string, after: RemoteCursor | null, f: JournalFilter, limit: number): Promise<PulledPage> {
    this.journalFilters.push(f);
    const list = this.remoteEntries.filter((e) => (!f.createdBy || e.createdBy === f.createdBy) && (!f.types || f.types.includes(e.type))
      && (!f.divisions || f.divisions.includes(String(e.divisionId))));
    const start = after ? list.findIndex((e) => e.id === after.documentId) + 1 : 0;
    const page = list.slice(start, start + limit);
    const last = page.at(-1);
    return { entries: page, last: last ? { seconds: 1, nanos: 0, documentId: last.id } : null, rawCount: page.length };
  }
  async pullCollection(_b: string, c: PullCollection, after: RemoteCursor | null, limit: number, division?: string | null): Promise<PulledDocs> {
    const list = (this.log.get(c) ?? []).filter((e) => !division || e.data.divisionId === division).map((e, i) => ({ ...e, seq: e.seq ?? -1000 + i }));
    const page = list.filter((e) => !after || e.seq > after.seconds).slice(0, limit);
    const last = page.at(-1);
    return { docs: page.map(({ id, data }) => ({ id, data })), last: last ? { seconds: last.seq, nanos: 0, documentId: last.id } : null, rawCount: page.length };
  }
  divisions: ('NEW' | 'OLD')[] = ['NEW', 'OLD'];
  async memberRole() { return this.role; }
  async memberDivisions() { return this.divisions; }
}
