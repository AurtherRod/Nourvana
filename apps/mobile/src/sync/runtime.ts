import * as SecureStore from 'expo-secure-store';
import { ApiClient } from '../api/client';
import { AuthSession } from '../auth/session';
import { SecureSessionStorage } from '../auth/storage';
import { API_BASE_URL } from '../config';
import { createHealthAdapter } from '../health/createAdapter';
import type { HealthSourceAdapter } from '../health/types';
import { asyncKeyValueStorage } from './asyncStorage';
import { StepSyncQueue } from './queue';
import { StepSyncService } from './StepSyncService';

let adapterPromise: Promise<HealthSourceAdapter | null> | null = null;

/** One adapter per process: the pedometer adapter is stateful. */
export function getHealthAdapter(): Promise<HealthSourceAdapter | null> {
  adapterPromise ??= createHealthAdapter().catch(() => null);
  return adapterPromise;
}

let activeService: StepSyncService | null = null;
let activeApi: ApiClient | null = null;
let backgroundApi: ApiClient | null = null;

/** API client for background runs (the foreground one when the app is alive). */
export function getBackgroundApi(): ApiClient | null {
  return activeApi ?? backgroundApi;
}
const queue = new StepSyncQueue(asyncKeyValueStorage);

/** Builds a sync service over the app's own (authenticated) ApiClient. */
export async function createStepSyncService(api: ApiClient): Promise<StepSyncService | null> {
  activeApi = api;
  const adapter = await getHealthAdapter();
  return adapter ? new StepSyncService({ adapter, api, queue }) : null;
}

/** Registers the foreground service so headless background runs reuse it while the process is alive. */
export function setActiveStepSyncService(service: StepSyncService | null): void {
  activeService = service;
}

/**
 * Service for a background task. If the app process is alive, reuses the foreground service
 * (and its session, so refresh tokens are not rotated from two places). Otherwise builds one
 * from the stored session.
 */
export async function getBackgroundStepSyncService(): Promise<StepSyncService | null> {
  if (activeService) return activeService;
  const fetchImpl = (input: string, init?: RequestInit) => fetch(input, init);
  const session = new AuthSession({
    baseUrl: API_BASE_URL,
    storage: new SecureSessionStorage(SecureStore),
    fetchImpl,
  });
  await session.restore();
  if (session.getState().status !== 'signedIn') return null;
  backgroundApi = new ApiClient({ baseUrl: API_BASE_URL, session, fetchImpl });
  return createStepSyncService(backgroundApi);
}
