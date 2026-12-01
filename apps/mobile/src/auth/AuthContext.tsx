import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiClient } from '../api/client';
import { API_BASE_URL } from '../config';
import { AuthSession, type AuthState } from './session';
import { SecureSessionStorage } from './storage';

interface AuthContextValue {
  state: AuthState;
  session: AuthSession;
  api: ApiClient;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { session, api } = useMemo(() => {
    const fetchImpl = (input: string, init?: RequestInit) => fetch(input, init);
    const session = new AuthSession({
      baseUrl: API_BASE_URL,
      storage: new SecureSessionStorage(SecureStore),
      fetchImpl,
    });
    const api = new ApiClient({ baseUrl: API_BASE_URL, session, fetchImpl });
    return { session, api };
  }, []);
  const [state, setState] = useState<AuthState>(session.getState());

  useEffect(() => {
    const unsubscribe = session.subscribe(setState);
    void session.restore();
    return unsubscribe;
  }, [session]);

  const value = useMemo(() => ({ state, session, api }), [state, session, api]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
