import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';

export interface ApiData<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload(): void;
}

/** GETs `path` (relative to the Admin_API base) whenever it changes; `null` skips the request. */
export function useApiData<T>(path: string | null): ApiData<T> {
  const { api } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (path === null) return;
    let active = true;
    setLoading(true);
    api
      .json<T>(path)
      .then((d) => {
        if (!active) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => active && setError(e instanceof Error ? e.message : 'Request failed.'))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [api, path, tick]);

  return { data, error, loading, reload };
}

export const toQuery = (params: Record<string, string | number | undefined>): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
};
