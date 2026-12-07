/**
 * Minimal async SQL interface. The app uses expo-sqlite (expoDb.ts); unit tests use sql.js
 * (testDb.ts) so the same queries and transactions are tested on a real SQLite engine.
 */
export type SqlParam = string | number | null;

export interface SqlDb {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: SqlParam[]): Promise<T[]>;
  first<T>(sql: string, params?: SqlParam[]): Promise<T | null>;
  /** All-or-nothing. Every query inside must use `tx`. */
  transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T>;
}

type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();

/**
 * Change notifications (the SQLite equivalent of Room's Flow): writers call notify('ledger'),
 * screens re-query. Topics: 'ledger' | 'sync'.
 */
export const dbEvents = {
  on(topic: string, l: Listener): () => void {
    if (!listeners.has(topic)) listeners.set(topic, new Set());
    listeners.get(topic)!.add(l);
    return () => listeners.get(topic)?.delete(l);
  },
  notify(...topics: string[]) {
    for (const t of topics) listeners.get(t)?.forEach((l) => l());
  },
};
