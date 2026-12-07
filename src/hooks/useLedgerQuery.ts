import { useEffect, useEffectEvent, useState } from 'react';
import { dbEvents } from '@/database/db';

/**
 * Runs an async query against local data and re-runs it whenever the ledger changes (local post or
 * sync download) or one of `deps` changes. The SQLite equivalent of observing a Room Flow.
 */
export function useLedgerQuery<T>(query: () => Promise<T>, deps: unknown[]): { data: T | null; error: unknown; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reloads, setReloads] = useState(0);
  const depKey = JSON.stringify(deps);

  const runQuery = useEffectEvent((isCurrent: () => boolean) => {
    query().then(
      (d) => { if (isCurrent()) { setData(d); setError(null); } },
      (e) => { if (isCurrent()) setError(e); },
    );
  });

  useEffect(() => {
    let generation = 0;
    const run = () => {
      const mine = ++generation;
      runQuery(() => mine === generation);
    };
    run();
    const off = dbEvents.on('ledger', run);
    return () => {
      generation = -1; // ignore late results after unmount / dependency change
      off();
    };
  }, [depKey, reloads]);

  return { data, error, reload: () => setReloads((n) => n + 1) };
}
