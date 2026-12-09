import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { checkAccess, type AccessState } from './access';

/** Live access state: re-checked on mount, when the app returns to the foreground, and on demand. */
export function useAccess(enabled: boolean): { access: AccessState | null; recheck: () => Promise<AccessState> } {
  const [access, setAccess] = useState<AccessState | null>(null);
  const recheck = useCallback(async () => {
    const a = await checkAccess();
    setAccess(a);
    return a;
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void recheck();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void recheck();
    });
    return () => sub.remove();
  }, [enabled, recheck]);
  return { access, recheck };
}
