import { useEffect } from 'react';
import { AppState } from 'react-native';
import type { ApiClient } from '../api/client';
import { registerStepSyncBackgroundTask, unregisterStepSyncBackgroundTask } from './background';
import { createStepSyncService, setActiveStepSyncService } from './runtime';

/**
 * While signed in: syncs on mount and every time the app returns to the foreground
 * (fallback when background tasks do not fire), and registers the background task.
 */
export function useStepSync(api: ApiClient, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    let removeListener: (() => void) | null = null;

    void (async () => {
      const service = await createStepSyncService(api);
      if (cancelled || !service) return;
      setActiveStepSyncService(service);
      void service.sync();
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') void service.sync();
      });
      removeListener = () => sub.remove();
      await registerStepSyncBackgroundTask();
    })();

    return () => {
      cancelled = true;
      removeListener?.();
      setActiveStepSyncService(null);
    };
  }, [api, enabled]);

  useEffect(() => {
    if (!enabled) void unregisterStepSyncBackgroundTask();
  }, [enabled]);
}
