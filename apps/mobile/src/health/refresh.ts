import type { HealthSourceAdapter } from './types';

/** Requirement 3.4: refresh at intervals of 10 seconds or less. */
export const MAX_REFRESH_INTERVAL_MS = 10_000;

export interface TimerApi {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export const defaultTimer: TimerApi = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export interface TodayStepsRefresherOptions {
  adapter: Pick<HealthSourceAdapter, 'getTodaySteps'>;
  onSteps: (steps: number) => void;
  onError?: (error: unknown) => void;
  timer?: TimerApi;
  intervalMs?: number;
}

/** Polls today's step count while running. Start on foreground, stop on background. */
export class TodayStepsRefresher {
  private handle: unknown = null;
  private readonly timer: TimerApi;
  private readonly intervalMs: number;

  constructor(private readonly options: TodayStepsRefresherOptions) {
    this.timer = options.timer ?? defaultTimer;
    this.intervalMs = Math.min(options.intervalMs ?? MAX_REFRESH_INTERVAL_MS, MAX_REFRESH_INTERVAL_MS);
  }

  get running(): boolean {
    return this.handle !== null;
  }

  start(): void {
    if (this.running) return;
    void this.tick();
    this.handle = this.timer.setInterval(() => void this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.handle === null) return;
    this.timer.clearInterval(this.handle);
    this.handle = null;
  }

  private async tick(): Promise<void> {
    try {
      this.options.onSteps(await this.options.adapter.getTodaySteps());
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}

export interface AppStateSource {
  readonly currentState: string;
  addEventListener(type: 'change', listener: (state: string) => void): { remove(): void };
}

/** Runs the refresher only while the app state is 'active'. Returns a disposer. */
export function runWhileForeground(refresher: TodayStepsRefresher, appState: AppStateSource): () => void {
  const apply = (state: string): void => {
    if (state === 'active') refresher.start();
    else refresher.stop();
  };
  apply(appState.currentState);
  const sub = appState.addEventListener('change', apply);
  return () => {
    sub.remove();
    refresher.stop();
  };
}
