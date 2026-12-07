import initSqlJs, { type Database } from 'sql.js';
import type { SqlDb, SqlParam } from './db';
import { migrate } from './schema';

/** sql.js-backed SqlDb for unit tests (real SQLite engine, in memory or from bytes). */
export async function createTestDb(bytes?: Uint8Array): Promise<SqlDb & { export(): Uint8Array; close(): void }> {
  const SQL = await initSqlJs();
  const raw: Database = bytes ? new SQL.Database(bytes) : new SQL.Database();
  const rows = <T,>(sql: string, params: SqlParam[] = []): T[] => {
    const st = raw.prepare(sql);
    try {
      st.bind(params);
      const out: T[] = [];
      while (st.step()) out.push(st.getAsObject() as T);
      return out;
    } finally {
      st.free();
    }
  };
  let inTx = false;
  const db = {
    exec: async (sql: string) => { raw.exec(sql); },
    run: async (sql: string, params: SqlParam[] = []) => { raw.run(sql, params); return { changes: raw.getRowsModified() }; },
    all: async <T,>(sql: string, params?: SqlParam[]) => rows<T>(sql, params),
    first: async <T,>(sql: string, params?: SqlParam[]) => rows<T>(sql, params)[0] ?? null,
    async transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T> {
      if (inTx) return fn(db);
      inTx = true;
      raw.exec('BEGIN');
      try {
        const r = await fn(db);
        raw.exec('COMMIT');
        return r;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      } finally {
        inTx = false;
      }
    },
    export: () => raw.export(),
    close: () => raw.close(),
  };
  await migrate(db);
  return db;
}
