import { getDb } from '@/database/expoDb';
import { syncDao } from '@/database/ledgerDao';
import { dbEvents } from '@/database/db';
import { authService } from '@/firebase/authService';
import { clearCachedSession } from '@/stores/sessionStore';
import { stopBackgroundSync } from '@/services/sync/syncService';

/** Number of changes not yet uploaded (shown as a warning before sign-out). */
export async function unsyncedCount(): Promise<number> {
  return (await syncDao.counts(await getDb())).total;
}

/**
 * Signs out. The New Exchange House data on this phone (SQLite) is KEPT: it is only shown after a
 * signed-in, active member is verified again, and changes not yet uploaded stay queued until the
 * person who made them signs in again. Nothing is deleted from the phone or the cloud.
 */
export async function signOut(uid: string | undefined) {
  await stopBackgroundSync().catch(() => undefined);
  if (uid) await clearCachedSession(uid);
  dbEvents.notify('ledger', 'sync');
  await authService.signOut();
}
