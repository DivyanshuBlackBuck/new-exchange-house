import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { getDb } from '@/database/expoDb';
import { dbEvents } from '@/database/db';
import { syncDao } from '@/database/ledgerDao';
import { firestoreRemote } from '@/firebase/remoteSync';
import { firebaseAuth, isFirebaseConfigured } from '@/firebase/client';
import { createSyncEngine } from './syncEngine';
import type { SyncStatus } from '@/types/models';

export const BACKGROUND_SYNC_TASK = 'neh-background-sync';
const LAST_SESSION_KEY = 'session:last';

let running: Promise<void> | null = null;
let rerun = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let backoffMs = 30_000;
const MAX_BACKOFF = 30 * 60_000;

export const useSyncStatus = create<SyncStatus>(() => ({ pending: 0, failed: 0, lastSuccessMillis: null, lastError: null, running: false }));

export async function refreshSyncStatus() {
  const db = await getDb();
  const c = await syncDao.counts(db);
  const last = await syncDao.getKv(db, 'sync_last_success');
  const lastErr = c.lastError ?? (await syncDao.getKv(db, 'sync_last_error'));
  useSyncStatus.setState({ pending: c.pending, failed: c.failed, lastSuccessMillis: last ? Number(last) : null, lastError: lastErr });
}

async function runOnce(businessId: string): Promise<'success' | 'retry' | 'skipped'> {
  const uid = firebaseAuth().currentUser?.uid;
  if (!uid) return 'skipped';
  const engine = createSyncEngine(await getDb(), firestoreRemote);
  return (await engine.run(businessId, uid)).kind;
}

/**
 * Sync now (single-flight). Called after every local write, when the app returns to the
 * foreground and when the network comes back. Transient failures retry with exponential backoff
 * (30 s → 30 min). Nothing is lost meanwhile: pending operations stay in SQLite.
 */
export function requestSync(businessId: string) {
  if (!isFirebaseConfigured()) return;
  if (running) {
    rerun = true;
    return;
  }
  useSyncStatus.setState({ running: true });
  running = (async () => {
    try {
      do {
        rerun = false;
        const net = await NetInfo.fetch();
        if (net.isConnected === false) break; // the NetInfo listener will trigger us when online
        const result = await runOnce(businessId);
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = null;
        if (result === 'retry') {
          retryTimer = setTimeout(() => requestSync(businessId), backoffMs);
          backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF);
          break;
        }
        backoffMs = 30_000;
      } while (rerun);
    } catch {
      // never crash the app because of sync; status shows the last error
    } finally {
      running = null;
      useSyncStatus.setState({ running: false });
      refreshSyncStatus().catch(() => undefined);
    }
  })();
}

/** Manual "Sync now": also re-queues operations that previously failed permanently. */
export async function retryFailedAndSync(businessId: string) {
  await syncDao.resetPermanentFailures(await getDb());
  backoffMs = 30_000;
  requestSync(businessId);
}

/** Starts foreground triggers for the active business. Returns a stop function. */
export function startSyncTriggers(businessId: string): () => void {
  requestSync(businessId);
  refreshSyncStatus().catch(() => undefined);
  const offNet = NetInfo.addEventListener((s) => { if (s.isConnected) requestSync(businessId); });
  const appSub = AppState.addEventListener('change', (st) => { if (st === 'active') requestSync(businessId); });
  const offDb = dbEvents.on('sync', () => { refreshSyncStatus().catch(() => undefined); });
  BackgroundTask.registerTaskAsync(BACKGROUND_SYNC_TASK, { minimumInterval: 15 }).catch(() => undefined);
  return () => {
    offNet();
    appSub.remove();
    offDb();
    if (retryTimer) clearTimeout(retryTimer);
  };
}

export async function stopBackgroundSync() {
  if (await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK)) await BackgroundTask.unregisterTaskAsync(BACKGROUND_SYNC_TASK);
}

/**
 * Background sync (Android WorkManager via expo-background-task, ≥ 15 min, inexact). Uploads
 * operations queued offline even if the app is never reopened. Must be defined at module scope.
 */
TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
  try {
    if (!isFirebaseConfigured()) return BackgroundTask.BackgroundTaskResult.Success;
    const last = await AsyncStorage.getItem(LAST_SESSION_KEY);
    if (!last) return BackgroundTask.BackgroundTaskResult.Success;
    await firebaseAuth().authStateReady();
    const { businessId } = JSON.parse(last) as { businessId: string };
    const r = await runOnce(businessId);
    return r === 'retry' ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
