import { NourvanaMeSchema, type NourvanaMe } from '@fitbro/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';

export type MemberStatus = 'unknown' | 'error' | 'ready';
interface MemberContextValue {
  status: MemberStatus;
  me: NourvanaMe | null;
  error: unknown;
  refresh(): Promise<NourvanaMe | null>;
  /** Replace the cached member with a server response (e.g. after a PUT that returns /me). */
  set(me: NourvanaMe): void;
}
const MemberContext = createContext<MemberContextValue | null>(null);

/** Loads the signed-in member's dashboard state from GET /me. Must be inside AuthProvider. */
export function MemberProvider({ children }: { children: ReactNode }) {
  const { state, api } = useAuth();
  const userId = state.status === 'signedIn' ? state.user.id : null;
  const [entry, setEntry] = useState<{ userId: string; me: NourvanaMe | null; error: unknown } | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) return null;
    try {
      const me = await api.get('/me', { schema: NourvanaMeSchema });
      setEntry({ userId, me, error: null });
      return me;
    } catch (error) {
      setEntry((prev) => ({ userId, me: prev?.userId === userId ? prev.me : null, error }));
      return null;
    }
  }, [api, userId]);

  useEffect(() => {
    if (userId) void refresh();
  }, [userId, refresh]);

  const set = useCallback((me: NourvanaMe) => {
    if (userId) setEntry({ userId, me, error: null });
  }, [userId]);

  const current = entry && entry.userId === userId ? entry : null;
  const status: MemberStatus = !current ? 'unknown' : current.me ? 'ready' : 'error';
  const value = useMemo(
    () => ({ status, me: current?.me ?? null, error: current?.error ?? null, refresh, set }),
    [status, current, refresh, set],
  );
  return <MemberContext.Provider value={value}>{children}</MemberContext.Provider>;
}

export function useMember(): MemberContextValue {
  const ctx = useContext(MemberContext);
  if (!ctx) throw new Error('useMember must be used within MemberProvider');
  return ctx;
}
