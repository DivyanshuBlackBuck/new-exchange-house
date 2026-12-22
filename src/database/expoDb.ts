import * as SQLite from 'expo-sqlite';
import type { SqlDb, SqlParam } from './db';
import { Directory, File, Paths } from 'expo-file-system';
import { SCHEMA_VERSION, migrate } from './schema';

/** Copies the database file to Documents/db-backups/ before migrating (never deleted automatically). */
async function backupBeforeMigration(raw: SQLite.SQLiteDatabase, fromVersion: number) {
  try {
    await raw.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
    const dir = new Directory(Paths.document, 'db-backups');
    if (!dir.exists) dir.create({ intermediates: true });
    const dest = new File(dir, `new_exchange_house.v${fromVersion}.${Date.now()}.db`);
    new File(raw.databasePath).copySync(dest);
  } catch {
    // A failed copy must not stop the app; the migration itself is additive and transactional.
  }
}

type ExpoConn = Pick<SQLite.SQLiteDatabase, 'execAsync' | 'runAsync' | 'getAllAsync' | 'getFirstAsync'>;

function wrap(conn: ExpoConn, root?: SQLite.SQLiteDatabase): SqlDb {
  const self: SqlDb = {
    exec: (sql) => conn.execAsync(sql),
    run: async (sql, params: SqlParam[] = []) => ({ changes: (await conn.runAsync(sql, params)).changes }),
    all: <T,>(sql: string, params: SqlParam[] = []) => conn.getAllAsync<T>(sql, params),
    first: <T,>(sql: string, params: SqlParam[] = []) => conn.getFirstAsync<T>(sql, params),
    async transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T> {
      if (!root) return fn(self); // already inside a transaction
      let result!: T;
      // Exclusive: runs on its own connection so unrelated async queries can't join it.
      await root.withExclusiveTransactionAsync(async (txn) => {
        result = await fn(wrap(txn));
      });
      return result;
    },
  };
  return self;
}

let instance: Promise<SqlDb> | null = null;

/** Opens (once) the app database and applies migrations. */
export function getDb(): Promise<SqlDb> {
  instance ??= (async () => {
    const raw = await SQLite.openDatabaseAsync('new_exchange_house.db');
    await raw.execAsync('PRAGMA journal_mode = WAL;');
    const db = wrap(raw, raw);
    // Before a schema upgrade, keep a copy of the database file (rollback = restore that file).
    const v = (await raw.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
    if (v > 0 && v < SCHEMA_VERSION) await backupBeforeMigration(raw, v);
    await migrate(db);
    return db;
  })();
  return instance;
}
