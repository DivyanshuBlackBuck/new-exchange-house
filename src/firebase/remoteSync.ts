import {
  Timestamp, collection, doc, documentId, getDoc, getDocsFromServer, limit as qLimit, orderBy, query, runTransaction,
  serverTimestamp, startAfter, where, type QueryConstraint, type QuerySnapshot,
} from 'firebase/firestore';
import { firestore } from './client';
import { SCHEMA_VERSION, JOURNAL_ENTRIES, RECORDS, dtoFromFirestore } from './dtos';
import type { RemoteCursor, RemoteSyncDataSource } from '@/services/sync/syncEngine';
import { isRole } from '@/types/roles';
import { parseDivisions } from '@/types/models';

const page = (after: RemoteCursor | null, limit: number): QueryConstraint[] => [
  orderBy('syncedAt'), orderBy(documentId()),
  ...(after ? [startAfter(new Timestamp(after.seconds, after.nanos), after.documentId)] : []),
  qLimit(limit),
];
const lastOf = (snap: QuerySnapshot): RemoteCursor | null => {
  const lastDoc = snap.docs.at(-1);
  const ts = lastDoc?.get('syncedAt');
  return lastDoc && ts instanceof Timestamp ? { seconds: ts.seconds, nanos: ts.nanoseconds, documentId: lastDoc.id } : null;
};

/** Firestore implementation of the sync remote (uses only Spark-plan features). */
export const firestoreRemote: RemoteSyncDataSource = {
  async createIfAbsent(businessId, coll, documentId_, data) {
    const ref = doc(firestore(), 'businesses', businessId, coll, documentId_);
    return runTransaction(firestore(), async (tx) => {
      if ((await tx.get(ref)).exists()) return false;
      tx.set(ref, { ...data, schemaVersion: SCHEMA_VERSION, syncedAt: serverTimestamp() });
      return true;
    });
  },

  async upsertRecord(businessId, id, data) {
    const ref = doc(firestore(), 'businesses', businessId, RECORDS, id);
    return runTransaction(firestore(), async (tx) => {
      const cur = await tx.get(ref);
      if (cur.exists()) {
        const remoteAt = Number(cur.get('updatedAtMillis') ?? 0);
        const localAt = Number(data.updatedAtMillis);
        if (remoteAt > localAt || (remoteAt === localAt && String(cur.get('updatedBy')) >= String(data.updatedBy))) return 'stale' as const;
      }
      // syncedAt changes on every write, so other phones' cursors pick the new version up.
      tx.set(ref, { ...data, schemaVersion: SCHEMA_VERSION, syncedAt: serverTimestamp() });
      return 'written' as const;
    });
  },

  async pullJournal(businessId, after, filter, limit) {
    const c: QueryConstraint[] = [];
    if (filter.createdBy) c.push(where('createdBy', '==', filter.createdBy));
    if (filter.types?.length) c.push(where('type', 'in', filter.types));
    if (filter.divisions?.length) c.push(filter.divisions.length === 1 ? where('divisionId', '==', filter.divisions[0]) : where('divisionId', 'in', filter.divisions));
    // From the server: the local cache must never count as "already downloaded".
    const snap = await getDocsFromServer(query(collection(firestore(), 'businesses', businessId, JOURNAL_ENTRIES), ...c, ...page(after, limit)));
    return { entries: snap.docs.flatMap((d) => dtoFromFirestore(d.id, d.data()) ?? []), last: lastOf(snap), rawCount: snap.size };
  },

  async pullCollection(businessId, coll, after, limit, division) {
    const c: QueryConstraint[] = division ? [where('divisionId', '==', division)] : [];
    const snap = await getDocsFromServer(query(collection(firestore(), 'businesses', businessId, coll), ...c, ...page(after, limit)));
    return { docs: snap.docs.map((d) => ({ id: d.id, data: d.data() })), last: lastOf(snap), rawCount: snap.size };
  },

  async memberRole(businessId, uid) {
    const d = await getDoc(doc(firestore(), 'businesses', businessId, 'members', uid));
    return d.get('active') === true && isRole(d.get('role')) ? d.get('role') : null;
  },

  async memberDivisions(businessId, uid) {
    const d = await getDoc(doc(firestore(), 'businesses', businessId, 'members', uid));
    return parseDivisions(d.get('divisions'), d.get('role'));
  },
};
