import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { appendPage, hasMorePages } from '../wallet/format';

export interface LoadState<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
}

/** Loads data each time the screen gains focus. `load` must be stable (wrap in useCallback). */
export function useLoadOnFocus<T>(load: () => Promise<T>): LoadState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await load());
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [load]);
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  return { data, error, loading, reload };
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PagedState<T extends { id: string }> {
  items: T[];
  error: unknown;
  loading: boolean;
  hasMore: boolean;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
}

/** Paginated list: refreshes on focus, loadMore appends the next page. */
export function usePagedList<T extends { id: string }>(
  fetchPage: (page: number) => Promise<Page<T>>,
): PagedState<T> {
  const [items, setItems] = useState<T[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const last = useRef(0);
  const busy = useRef(false);

  const run = useCallback(
    async (page: number) => {
      if (busy.current) return;
      busy.current = true;
      setLoading(true);
      try {
        const res = await fetchPage(page);
        setItems((prev) => (page === 1 ? res.items : appendPage(prev, res.items)));
        last.current = page;
        setHasMore(hasMorePages(res.page, res.pageSize, res.total));
        setError(null);
      } catch (e) {
        setError(e);
      } finally {
        busy.current = false;
        setLoading(false);
      }
    },
    [fetchPage],
  );
  const refresh = useCallback(() => run(1), [run]);
  const loadMore = useCallback(() => (hasMore ? run(last.current + 1) : Promise.resolve()), [hasMore, run]);
  useFocusEffect(
    useCallback(() => {
      void run(1);
    }, [run]),
  );
  return { items, error, loading, hasMore, refresh, loadMore };
}
