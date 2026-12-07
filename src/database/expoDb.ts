import * as SQLite from 'expo-sqlite';
import type { SqlDb, SqlParam } from './db';
import { migrate } from './schema';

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
    await migrate(db);
    return db;
  })();
  return instance;
}
