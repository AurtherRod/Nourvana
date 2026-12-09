import type { DataSource, StepInterval } from '@fitbro/shared';

/** Common contract for every step source (Requirements 3.1-3.3). */
export interface HealthSourceAdapter {
  readonly dataSource: DataSource;
  /** Asks the user for read access. Resolves true when step data may be read. */
  requestPermission(): Promise<boolean>;
  /** Whether read access is currently granted (no prompt). */
  hasPermission(): Promise<boolean>;
  /** Whether this source can supply steps on this device right now. */
  isAvailable(): Promise<boolean>;
  /** Total steps for the current local day. */
  getTodaySteps(): Promise<number>;
  /**
   * Step intervals recorded since `since`. Each interval carries data source, device id,
   * manual entry flag and tamper indicator (Requirements 3.6, 4.8).
   */
  getIntervalsSince(since: Date): Promise<StepInterval[]>;
}

/** Returns true when the device is rooted/jailbroken, mocks location or is an emulator. */
export type TamperDetector = () => Promise<boolean>;

export type DeviceIdProvider = () => Promise<string>;

export function startOfLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
