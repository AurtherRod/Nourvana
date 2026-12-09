import * as BackgroundFetch from 'expo-background-fetch';
import * as TaskManager from 'expo-task-manager';
import { uploadFixes } from '../location/tracking';
import { syncDeviceMetrics } from '../metrics/sync';
import { getBackgroundApi, getBackgroundStepSyncService } from './runtime';

export const STEP_SYNC_TASK = 'fitbro.step-sync';
const MIN_INTERVAL_SECONDS = 15 * 60;

// Must be defined at module scope so it exists when the OS launches the app headlessly.
TaskManager.defineTask(STEP_SYNC_TASK, async () => {
  try {
    const service = await getBackgroundStepSyncService();
    if (!service) return BackgroundFetch.BackgroundFetchResult.NoData;
    const result = await service.sync();
    const api = getBackgroundApi();
    if (api) {
      await uploadFixes(api);
      await syncDeviceMetrics(api);
    }
    if (result.error) return BackgroundFetch.BackgroundFetchResult.Failed;
    return result.submitted > 0 ? BackgroundFetch.BackgroundFetchResult.NewData : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch {
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

/** Registers periodic background sync. Foreground sync-on-resume covers devices where this is unavailable. */
export async function registerStepSyncBackgroundTask(): Promise<void> {
  try {
    const status = await BackgroundFetch.getStatusAsync();
    if (status !== BackgroundFetch.BackgroundFetchStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(STEP_SYNC_TASK)) return;
    await BackgroundFetch.registerTaskAsync(STEP_SYNC_TASK, {
      minimumInterval: MIN_INTERVAL_SECONDS,
      stopOnTerminate: false,
      startOnBoot: true,
    });
  } catch {
    // Background execution unavailable (e.g. restricted by the OS); foreground sync still works.
  }
}

export async function unregisterStepSyncBackgroundTask(): Promise<void> {
  try {
    if (await TaskManager.isTaskRegisteredAsync(STEP_SYNC_TASK)) {
      await BackgroundFetch.unregisterTaskAsync(STEP_SYNC_TASK);
    }
  } catch {
    // Nothing to clean up.
  }
}
