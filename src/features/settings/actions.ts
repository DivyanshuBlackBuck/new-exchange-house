import { getDb } from '@/database/expoDb';
import { clearAll } from '@/database/schema';
import { syncDao } from '@/database/ledgerDao';
import { dbEvents } from '@/database/db';
import { authService } from '@/firebase/authService';
import { clearCachedSession } from '@/stores/sessionStore';
import { stopBackgroundSync } from '@/services/sync/syncService';

/** Number of changes not yet uploaded (shown as a warning before sign-out). */
export async function unsyncedCount(): Promise<number> {
  return (await syncDao.counts(await getDb())).total;
}

/** Signs out and wipes this user's cached business data from the phone (cloud copy is unaffected). */
export async function signOut(uid: string | undefined) {
  await stopBackgroundSync().catch(() => undefined);
  await clearAll(await getDb());
  if (uid) await clearCachedSession(uid);
  dbEvents.notify('ledger', 'sync');
  await authService.signOut();
}
