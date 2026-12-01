import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';
import { completeOnboarding, shouldShowOnboarding } from './flow';
import { KeyValueOnboardingStorage } from './storage';

export type OnboardingStatus = 'unknown' | 'required' | 'done';

interface OnboardingContextValue {
  status: OnboardingStatus;
  complete(): Promise<void>;
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

/** Resolves onboarding status for the signed-in account; must be inside AuthProvider. */
export function OnboardingProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const storage = useMemo(() => new KeyValueOnboardingStorage(SecureStore), []);
  const userId = state.status === 'signedIn' ? state.user.id : null;
  const [resolved, setResolved] = useState<{ userId: string; status: 'required' | 'done' } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void shouldShowOnboarding(storage, userId).then((show) => {
      if (!cancelled) setResolved({ userId, status: show ? 'required' : 'done' });
    });
    return () => {
      cancelled = true;
    };
  }, [userId, storage]);

  const complete = useCallback(async () => {
    if (!userId) return;
    try {
      await completeOnboarding(storage, userId);
    } catch {
      // Still let the user in this session; they will be asked again next launch.
    }
    setResolved({ userId, status: 'done' });
  }, [userId, storage]);

  const status: OnboardingStatus = resolved && resolved.userId === userId ? resolved.status : 'unknown';
  const value = useMemo(() => ({ status, complete }), [status, complete]);
  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingContextValue {
  const ctx = useContext(OnboardingContext);
  if (!ctx) throw new Error('useOnboarding must be used within OnboardingProvider');
  return ctx;
}
