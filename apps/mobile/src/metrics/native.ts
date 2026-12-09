import { HKCategoryTypeIdentifier, HKCategoryValueSleepAnalysis, queryCategorySamples } from '@kingstinct/react-native-healthkit';
import { Platform } from 'react-native';
import { getGrantedPermissions, readRecords, RecordingMethod, SleepStageType } from 'react-native-health-connect';
import { NourvanaUsage } from '../../modules/nourvana-usage';
import { isHealthConnectAvailable } from '../health/native/healthConnect';
import type { Span } from './collect';

/** True when this build can read screen time (Android with the native module). */
export const screenTimeSupported = Platform.OS === 'android' && NourvanaUsage !== null;

export function hasUsageAccess(): boolean {
  try {
    return NourvanaUsage?.hasUsageAccess() ?? false;
  } catch {
    return false;
  }
}
export function openUsageAccessSettings(): void {
  NourvanaUsage?.openUsageAccessSettings();
}

export async function screenTimeMs(start: number, end: number): Promise<number | null> {
  if (!screenTimeSupported || !hasUsageAccess()) return null;
  const ms = await NourvanaUsage!.getScreenTimeMs(start, end);
  return ms < 0 ? null : ms;
}

const ASLEEP_HK = new Set<number>([
  HKCategoryValueSleepAnalysis.asleepUnspecified,
  HKCategoryValueSleepAnalysis.asleepCore,
  HKCategoryValueSleepAnalysis.asleepDeep,
  HKCategoryValueSleepAnalysis.asleepREM,
]);
const NOT_ASLEEP_HC = new Set<number>([SleepStageType.AWAKE, SleepStageType.OUT_OF_BED]);

/** Asleep spans from Health Connect or HealthKit. Records typed in by hand are ignored. */
export async function sleepSpans(start: number, end: number): Promise<Span[]> {
  if (Platform.OS === 'ios') {
    const samples = await queryCategorySamples(HKCategoryTypeIdentifier.sleepAnalysis, { from: new Date(start), to: new Date(end), ascending: true });
    return samples
      .filter((s) => ASLEEP_HK.has(s.value as number) && s.metadata?.HKWasUserEntered !== true)
      .map((s) => ({ start: s.startDate.getTime(), end: s.endDate.getTime() }));
  }
  if (!(await isHealthConnectAvailable())) return [];
  const granted = await getGrantedPermissions();
  if (!granted.some((p) => 'recordType' in p && p.recordType === 'SleepSession')) return [];
  const out: Span[] = [];
  let pageToken: string | undefined;
  do {
    const page = await readRecords('SleepSession', {
      timeRangeFilter: { operator: 'between', startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString() },
      pageSize: 200,
      pageToken,
    });
    for (const r of page.records) {
      if (r.metadata?.recordingMethod === RecordingMethod.RECORDING_METHOD_MANUAL_ENTRY) continue;
      const stages = r.stages ?? [];
      if (stages.length > 0) {
        for (const st of stages) {
          if (!NOT_ASLEEP_HC.has(st.stage)) out.push({ start: Date.parse(st.startTime), end: Date.parse(st.endTime) });
        }
      } else {
        out.push({ start: Date.parse(r.startTime), end: Date.parse(r.endTime) });
      }
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return out;
}
