import type { DeviceMetricsRequest } from '@fitbro/shared';

/** Half-open time range in epoch milliseconds. */
export interface Span {
  start: number;
  end: number;
}

const DAY_MS = 86_400_000;
export const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const utcDayStart = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Total minutes covered by the union of spans (overlapping sources are counted once). */
export function unionMinutes(spans: readonly Span[]): number {
  const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  let total = 0;
  let cur: Span | null = null;
  for (const s of sorted) {
    if (!cur || s.start > cur.end) {
      if (cur) total += cur.end - cur.start;
      cur = { ...s };
    } else if (s.end > cur.end) {
      cur.end = s.end;
    }
  }
  if (cur) total += cur.end - cur.start;
  return Math.round(total / 60_000);
}

export interface MetricsDeps {
  /** Foreground ms in a range, or null when screen time cannot be read (iOS, no Usage access). */
  screenTimeMs(start: number, end: number): Promise<number | null>;
  /** Asleep spans from the health store, manual entries already excluded. */
  sleepSpans(start: number, end: number): Promise<Span[]>;
  getDeviceId(): Promise<string>;
  detectTamper(): Promise<boolean>;
  now(): number;
}

/**
 * Builds the device-metrics report for yesterday and today (UTC days). Yesterday's screen time is
 * final once the day is over, which is when its screen and discipline points get paid. Sleep is
 * attributed to the day the member woke up.
 */
export async function collectDeviceMetrics(deps: MetricsDeps): Promise<DeviceMetricsRequest> {
  const now = deps.now();
  const today = utcDay(now);
  const yesterday = utcDay(utcDayStart(today) - DAY_MS);
  const safe = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch {
      return fallback;
    }
  };
  const sleep = await safe(deps.sleepSpans(utcDayStart(yesterday) - DAY_MS / 2, now), [] as Span[]);
  const days: DeviceMetricsRequest['days'] = [];
  for (const day of [yesterday, today]) {
    const start = utcDayStart(day);
    const end = Math.min(start + DAY_MS, now);
    const screenMs = await safe(deps.screenTimeMs(start, end), null);
    const woke = sleep.filter((s) => s.end > start && s.end <= start + DAY_MS);
    const entry: DeviceMetricsRequest['days'][number] = { day };
    if (screenMs !== null && screenMs >= 0) entry.screenMinutes = Math.min(1440, Math.round(screenMs / 60_000));
    if (woke.length > 0) entry.sleepMinutes = Math.min(1440, unionMinutes(woke));
    if (entry.screenMinutes !== undefined || entry.sleepMinutes !== undefined) days.push(entry);
  }
  const [deviceId, tamperIndicator] = await Promise.all([deps.getDeviceId(), safe(deps.detectTamper(), false)]);
  return { deviceId, tamperIndicator, days };
}
