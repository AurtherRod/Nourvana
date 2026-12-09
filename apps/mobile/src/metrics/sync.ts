import { NourvanaMeSchema, type NourvanaMe } from '@fitbro/shared';
import type { ApiClient } from '../api/client';
import { detectTamper, getDeviceId } from '../health/native/device';
import { collectDeviceMetrics } from './collect';
import { screenTimeMs, sleepSpans } from './native';

/** Reads device screen time and sleep and reports them. Returns the refreshed member, or null. */
export async function syncDeviceMetrics(api: ApiClient): Promise<NourvanaMe | null> {
  try {
    const body = await collectDeviceMetrics({ screenTimeMs, sleepSpans, getDeviceId, detectTamper, now: () => Date.now() });
    if (body.days.length === 0) return null;
    return await api.post('/me/device-metrics', { body, schema: NourvanaMeSchema });
  } catch {
    return null;
  }
}
