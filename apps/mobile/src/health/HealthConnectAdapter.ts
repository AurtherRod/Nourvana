import type { StepInterval } from '@fitbro/shared';
import type { HealthAdapterDeps } from './HealthKitAdapter';
import { startOfLocalDay, type HealthSourceAdapter } from './types';

export interface HealthConnectStepRecord {
  startTime: string;
  endTime: string;
  count: number;
  /** True when Health Connect recording method is MANUAL_ENTRY. */
  manualEntry: boolean;
}

/** Thin boundary over react-native-health-connect (see native/healthConnect.ts). */
export interface HealthConnectClient {
  /** True when the Health Connect SDK is installed and ready. */
  isSdkAvailable(): Promise<boolean>;
  requestStepReadPermission(): Promise<boolean>;
  hasStepReadPermission(): Promise<boolean>;
  /** De-duplicated aggregate step total between two dates. */
  getStepTotal(from: Date, to: Date): Promise<number>;
  /** Reads all step records (handles paging) in the range. */
  getStepRecords(from: Date, to: Date): Promise<HealthConnectStepRecord[]>;
}

export class HealthConnectAdapter implements HealthSourceAdapter {
  readonly dataSource = 'health_connect' as const;
  private readonly now: () => Date;

  constructor(
    private readonly client: HealthConnectClient,
    private readonly deps: HealthAdapterDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  requestPermission(): Promise<boolean> {
    return this.client.requestStepReadPermission();
  }

  hasPermission(): Promise<boolean> {
    return this.client.hasStepReadPermission();
  }
  isAvailable(): Promise<boolean> {
    return this.client.isSdkAvailable();
  }

  async getTodaySteps(): Promise<number> {
    const now = this.now();
    return Math.max(0, Math.floor(await this.client.getStepTotal(startOfLocalDay(now), now)));
  }

  async getIntervalsSince(since: Date): Promise<StepInterval[]> {
    const [records, deviceId, tamperIndicator] = await Promise.all([
      this.client.getStepRecords(since, this.now()),
      this.deps.getDeviceId(),
      this.deps.detectTamper(),
    ]);
    return records
      .filter((r) => r.count > 0)
      .map((r) => ({
        startTime: new Date(r.startTime).toISOString(),
        endTime: new Date(r.endTime).toISOString(),
        steps: Math.floor(r.count),
        dataSource: this.dataSource,
        deviceId,
        manualEntry: r.manualEntry,
        tamperIndicator,
      }));
  }
}
