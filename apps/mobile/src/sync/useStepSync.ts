import { useEffect } from 'react';
import { AppState } from 'react-native';
import type { ApiClient } from '../api/client';
import { uploadFixes } from '../location/tracking';
import { syncDeviceMetrics } from '../metrics/sync';
import { registerStepSyncBackgroundTask, unregisterStepSyncBackgroundTask } from './background';
import { createStepSyncService, setActiveStepSyncService } from './runtime';

/**
 * While signed in: syncs steps, screen time and sleep on mount and every time the app returns to the foreground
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
      // Steps first (they create the day's score), then the walk fixes that verify them,
      // then device screen time and sleep.
      const syncAll = () =>
        void service
          .sync()
          .then(() => uploadFixes(api))
          .finally(() => void syncDeviceMetrics(api));
      syncAll();
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') syncAll();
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
