import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AdminLoginRequest, Role } from '@fitbro/shared';
import { ADMIN_API_BASE_URL, IDLE_TIMEOUT_MS } from '../config.js';
import { createAdminApi, type AdminApi, type AdminSession } from './api.js';
import { useIdleLogout, type IdleClock } from './idleTimer.js';
import { can, type Action } from './permissions.js';

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

export interface AuthContextValue {
  user: AuthUser | null;
  /** True until the initial cookie-based session restore has finished. */
  loading: boolean;
  /** Set when the last logout was caused by inactivity; shown on the login screen. */
  idleLoggedOut: boolean;
  api: AdminApi;
  login(input: AdminLoginRequest): Promise<void>;
  logout(): Promise<void>;
  can(action: Action): boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  idleTimeoutMs?: number;
  idleClock?: IdleClock;
  /** Skip the cookie-based restore attempt on mount (tests). */
  restoreSession?: boolean;
}

export function AuthProvider({
  children,
  baseUrl = ADMIN_API_BASE_URL,
  fetchImpl,
  idleTimeoutMs = IDLE_TIMEOUT_MS,
  idleClock,
  restoreSession = true,
}: AuthProviderProps) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(restoreSession);
  const [idleLoggedOut, setIdleLoggedOut] = useState(false);

  const onSession = useCallback((session: AdminSession | null) => setUser(session?.user ?? null), []);
  const fetchRef = useRef(fetchImpl);
  fetchRef.current = fetchImpl;
  const api = useMemo(
    () => createAdminApi({ baseUrl, fetchImpl: (...a) => (fetchRef.current ?? fetch)(...a), onSession }),
    [baseUrl, onSession],
  );

  useEffect(() => {
    if (!restoreSession) return;
    let active = true;
    api
      .refresh()
      .catch(() => undefined)
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [api, restoreSession]);

  const login = useCallback(
    async (input: AdminLoginRequest) => {
      await api.login(input);
      setIdleLoggedOut(false);
    },
    [api],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // State is cleared by the client regardless; the cookie expires server-side.
    }
  }, [api]);

  const onIdle = useCallback(() => {
    setIdleLoggedOut(true);
    void logout();
  }, [logout]);

  useIdleLogout({ enabled: user !== null, timeoutMs: idleTimeoutMs, onIdle, clock: idleClock });

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, idleLoggedOut, api, login, logout, can: (action) => can(user?.role, action) }),
    [user, loading, idleLoggedOut, api, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}
