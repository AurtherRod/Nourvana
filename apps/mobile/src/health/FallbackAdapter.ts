import type { StepInterval } from '@fitbro/shared';
import type { HealthSourceAdapter } from './types';

/**
 * Uses `primary` (Health Connect) while it reports step data, and switches to `fallback`
 * (on-device pedometer) when Health Connect is unavailable, denied or empty. This covers
 * phones whose built-in step counter does not write into Health Connect.
 */
export class FallbackAdapter implements HealthSourceAdapter {
  private active: HealthSourceAdapter;

  constructor(
    private readonly primary: HealthSourceAdapter,
    private readonly fallback: HealthSourceAdapter,
  ) {
    this.active = primary;
  }

  get dataSource() {
    return this.active.dataSource;
  }

  async requestPermission(): Promise<boolean> {
    const primaryOk = await this.primary.requestPermission().catch(() => false);
    const fallbackOk = await this.fallback.requestPermission().catch(() => false);
    return primaryOk || fallbackOk;
  }

  async hasPermission(): Promise<boolean> {
    const [p, f] = await Promise.all([
      this.primary.hasPermission().catch(() => false),
      this.fallback.hasPermission().catch(() => false),
    ]);
    return p || f;
  }
  async isAvailable(): Promise<boolean> {
    const [p, f] = await Promise.all([
      this.primary.isAvailable().catch(() => false),
      this.fallback.isAvailable().catch(() => false),
    ]);
    return p || f;
  }

  async getTodaySteps(): Promise<number> {
    const steps = await this.primary.getTodaySteps().catch(() => 0);
    if (steps > 0) {
      this.active = this.primary;
      return steps;
    }
    this.active = this.fallback;
    return this.fallback.getTodaySteps().catch(() => 0);
  }

  async getIntervalsSince(since: Date): Promise<StepInterval[]> {
    const intervals = await this.primary.getIntervalsSince(since).catch(() => [] as StepInterval[]);
    if (intervals.length > 0) {
      this.active = this.primary;
      return intervals;
    }
    this.active = this.fallback;
    return this.fallback.getIntervalsSince(since).catch(() => []);
  }
}
