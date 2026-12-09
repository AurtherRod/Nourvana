import type { StepInterval } from '@fitbro/shared';
import type { HealthAdapterDeps } from './HealthKitAdapter';
import { startOfLocalDay, type HealthSourceAdapter } from './types';

/**
 * Thin boundary over expo-sensors Pedometer (see native/pedometer.ts). On Android the OS
 * cannot answer historical queries, so the client reports live step deltas via `subscribe`.
 */
export interface PedometerClient {
  isAvailable(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  hasPermission(): Promise<boolean>;
  /** Calls `onSteps` with the number of new steps since the previous call. Returns unsubscribe. */
  subscribe(onSteps: (newSteps: number) => void): () => void;
}

/** Persisted counter state so steps survive the app being closed and reopened. */
export interface PedometerState {
  /** Local day key (YYYY-M-D) the counts belong to. */
  day: string;
  todaySteps: number;
  pendingSteps: number;
  pendingStart: string | null;
}

export interface PedometerStore {
  load(): Promise<PedometerState | null>;
  save(state: PedometerState): Promise<void>;
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * Android fallback (Requirement 3.3). Counts steps observed while the app process is
 * alive; steps taken in the background are not recoverable from the sensor API.
 */
export class PedometerAdapter implements HealthSourceAdapter {
  readonly dataSource = 'pedometer' as const;
  private readonly now: () => Date;
  private unsubscribe: (() => void) | null = null;
  private dayStart: Date;
  private todaySteps = 0;
  /** Steps counted but not yet reported through getIntervalsSince. */
  private pendingSteps = 0;
  private pendingStart: Date | null = null;

  constructor(
    private readonly client: PedometerClient,
    private readonly deps: HealthAdapterDeps,
    private readonly store?: PedometerStore,
  ) {
    this.now = deps.now ?? (() => new Date());
    this.dayStart = startOfLocalDay(this.now());
    this.ready = this.hydrate();
  }

  private readonly ready: Promise<void>;

  private async hydrate(): Promise<void> {
    const saved = await this.store?.load().catch(() => null);
    if (!saved || saved.day !== dayKey(this.now())) return;
    this.todaySteps = Math.max(this.todaySteps, saved.todaySteps);
    this.pendingSteps += saved.pendingSteps;
    if (saved.pendingStart && !this.pendingStart) this.pendingStart = new Date(saved.pendingStart);
  }

  private persist(): void {
    void this.store
      ?.save({
        day: dayKey(this.dayStart),
        todaySteps: this.todaySteps,
        pendingSteps: this.pendingSteps,
        pendingStart: this.pendingStart ? this.pendingStart.toISOString() : null,
      })
      .catch(() => undefined);
  }

  hasPermission(): Promise<boolean> {
    return this.client.hasPermission();
  }
  requestPermission(): Promise<boolean> {
    return this.client.requestPermission();
  }

  isAvailable(): Promise<boolean> {
    return this.client.isAvailable();
  }

  private ensureWatching(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.client.subscribe((newSteps) => {
      if (newSteps <= 0) return;
      const now = this.now();
      this.rollDay(now);
      this.todaySteps += newSteps;
      this.pendingStart ??= now;
      this.pendingSteps += newSteps;
      this.persist();
    });
  }

  private rollDay(now: Date): void {
    const day = startOfLocalDay(now);
    if (day.getTime() !== this.dayStart.getTime()) {
      this.dayStart = day;
      this.todaySteps = 0;
      this.persist();
    }
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  async getTodaySteps(): Promise<number> {
    await this.ready;
    this.ensureWatching();
    this.rollDay(this.now());
    return this.todaySteps;
  }

  async getIntervalsSince(since: Date): Promise<StepInterval[]> {
    await this.ready;
    this.ensureWatching();
    if (this.pendingSteps <= 0 || !this.pendingStart) return [];
    const end = this.now();
    const start = this.pendingStart < since ? since : this.pendingStart;
    const [deviceId, tamperIndicator] = await Promise.all([this.deps.getDeviceId(), this.deps.detectTamper()]);
    const interval: StepInterval = {
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      steps: this.pendingSteps,
      dataSource: this.dataSource,
      deviceId,
      manualEntry: false,
      tamperIndicator,
    };
    this.pendingSteps = 0;
    this.pendingStart = null;
    this.persist();
    return [interval];
  }
}
