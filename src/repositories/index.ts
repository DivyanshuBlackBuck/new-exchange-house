import { getDb } from '@/database/expoDb';
import { requestSync } from '@/services/sync/syncService';
import { createLedgerRepository, type LedgerRepository } from './ledgerRepository';
import { createBusinessRepository, type BusinessRepository } from './businessRepository';

let ledger: Promise<LedgerRepository> | null = null;
let business: Promise<BusinessRepository> | null = null;

/** App-wide ledger repository (SQLite-backed, schedules sync after each write). */
export function getLedgerRepository(): Promise<LedgerRepository> {
  ledger ??= getDb().then((db) => createLedgerRepository(db, requestSync));
  return ledger;
}

/** App-wide business repository: documents, records, stock and atomic commits. */
export function getBusinessRepository(): Promise<BusinessRepository> {
  business ??= getDb().then((db) => createBusinessRepository(db, requestSync));
  return business;
}
