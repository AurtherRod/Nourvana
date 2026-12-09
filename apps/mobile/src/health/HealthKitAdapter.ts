import type { StepInterval } from '@fitbro/shared';
import { startOfLocalDay, type DeviceIdProvider, type HealthSourceAdapter, type TamperDetector } from './types';

export interface HealthKitStepSample {
  startDate: Date;
  endDate: Date;
  steps: number;
  /** HKWasUserEntered metadata flag. */
  wasUserEntered: boolean;
}

/** Thin boundary over @kingstinct/react-native-healthkit (see native/healthkit.ts). */
export interface HealthKitClient {
  isAvailable(): Promise<boolean>;
  requestStepReadAuthorization(): Promise<boolean>;
  /** De-duplicated cumulative step total between two dates. */
  getStepTotal(from: Date, to: Date): Promise<number>;
  getStepSamples(from: Date, to: Date): Promise<HealthKitStepSample[]>;
}

export interface HealthAdapterDeps {
  getDeviceId: DeviceIdProvider;
  detectTamper: TamperDetector;
  now?: () => Date;
}

export class HealthKitAdapter implements HealthSourceAdapter {
  readonly dataSource = 'healthkit' as const;
  private readonly now: () => Date;

  constructor(
    private readonly client: HealthKitClient,
    private readonly deps: HealthAdapterDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  requestPermission(): Promise<boolean> {
    return this.client.requestStepReadAuthorization();
  }

  /**
   * iOS never reveals whether read access was granted. Re-requesting is silent after the first
   * prompt, so this confirms the request was made; denied access simply yields no data (no points).
   */
  hasPermission(): Promise<boolean> {
    return this.client.requestStepReadAuthorization();
  }
  isAvailable(): Promise<boolean> {
    return this.client.isAvailable();
  }

  async getTodaySteps(): Promise<number> {
    const now = this.now();
    return Math.max(0, Math.floor(await this.client.getStepTotal(startOfLocalDay(now), now)));
  }

  async getIntervalsSince(since: Date): Promise<StepInterval[]> {
    const [samples, deviceId, tamperIndicator] = await Promise.all([
      this.client.getStepSamples(since, this.now()),
      this.deps.getDeviceId(),
      this.deps.detectTamper(),
    ]);
    return samples
      .filter((s) => s.steps > 0)
      .map((s) => ({
        startTime: s.startDate.toISOString(),
        endTime: s.endDate.toISOString(),
        steps: Math.floor(s.steps),
        dataSource: this.dataSource,
        deviceId,
        manualEntry: s.wasUserEntered,
        tamperIndicator,
      }));
  }
}
