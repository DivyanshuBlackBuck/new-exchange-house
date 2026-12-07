import { useCallback, useRef, useState } from 'react';
import type { AppError, Result } from '@/types/models';

/**
 * Runs an async action once at a time (ignores taps while busy) and keeps the last error.
 * Field errors are read with fieldError(name); other errors with bannerError.
 */
export function useSubmit<T>() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const inFlight = useRef(false);
  const run = useCallback(async (fn: () => Promise<Result<T>>): Promise<Result<T> | null> => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      if (!r.ok) setError(r.error);
      return r;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);
  return {
    busy,
    error,
    clear: () => setError(null),
    run,
    fieldError: (field: string) => (error?.code === 'validation' && error.field === field ? error.reason : null),
    bannerError: error && error.code !== 'validation' ? error : null,
  };
}
