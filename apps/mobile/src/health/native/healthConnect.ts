import {
  aggregateRecord,
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  readRecords,
  requestPermission,
  RecordingMethod,
  SdkAvailabilityStatus,
} from 'react-native-health-connect';
import type { HealthConnectClient } from '../HealthConnectAdapter';

const STEPS_READ = { accessType: 'read', recordType: 'Steps' } as const;
const SLEEP_READ = { accessType: 'read', recordType: 'SleepSession' } as const;

export async function isHealthConnectAvailable(): Promise<boolean> {
  try {
    return (await getSdkStatus()) === SdkAvailabilityStatus.SDK_AVAILABLE;
  } catch {
    return false;
  }
}

export const healthConnectClient: HealthConnectClient = {
  isSdkAvailable: isHealthConnectAvailable,
  async requestStepReadPermission() {
    if (!(await initialize())) return false;
    // Sleep is asked for alongside steps; only steps are required to use the app.
    const granted = await requestPermission([STEPS_READ, SLEEP_READ]);
    return granted.some((p) => 'recordType' in p && p.recordType === 'Steps');
  },
  async hasStepReadPermission() {
    try {
      if (!(await initialize())) return false;
      const granted = await getGrantedPermissions();
      return granted.some((p) => 'recordType' in p && p.recordType === 'Steps' && p.accessType === 'read');
    } catch {
      return false;
    }
  },
  async getStepTotal(from, to) {
    const result = await aggregateRecord({
      recordType: 'Steps',
      timeRangeFilter: { operator: 'between', startTime: from.toISOString(), endTime: to.toISOString() },
    });
    return result.COUNT_TOTAL ?? 0;
  },
  async getStepRecords(from, to) {
    const out: { startTime: string; endTime: string; count: number; manualEntry: boolean }[] = [];
    let pageToken: string | undefined;
    do {
      const page = await readRecords('Steps', {
        timeRangeFilter: { operator: 'between', startTime: from.toISOString(), endTime: to.toISOString() },
        ascendingOrder: true,
        pageSize: 1000,
        pageToken,
      });
      for (const r of page.records) {
        out.push({
          startTime: r.startTime,
          endTime: r.endTime,
          count: r.count,
          manualEntry: r.metadata?.recordingMethod === RecordingMethod.RECORDING_METHOD_MANUAL_ENTRY,
        });
      }
      pageToken = page.pageToken;
    } while (pageToken);
    return out;
  },
};
