import { describe, expect, it } from 'vitest';
import { collectDeviceMetrics, unionMinutes, utcDayStart, type MetricsDeps } from './collect';

const H = 3_600_000;
const now = Date.parse('2026-12-09T15:00:00Z');
const deps = (over: Partial<MetricsDeps> = {}): MetricsDeps => ({
  screenTimeMs: async (s, e) => (e - s) / 10,
  sleepSpans: async () => [],
  getDeviceId: async () => 'dev',
  detectTamper: async () => false,
  now: () => now,
  ...over,
});

describe('unionMinutes', () => {
  it('counts overlapping sources once', () => {
    expect(unionMinutes([{ start: 0, end: 60 * 60_000 }, { start: 30 * 60_000, end: 90 * 60_000 }, { start: 120 * 60_000, end: 150 * 60_000 }])).toBe(120);
    expect(unionMinutes([])).toBe(0);
  });
});

describe('collectDeviceMetrics', () => {
  it('reports yesterday (full day) and today (so far) in UTC days', async () => {
    const r = await collectDeviceMetrics(deps());
    expect(r.days).toEqual([
      { day: '2026-12-08', screenMinutes: 144 },
      { day: '2026-12-09', screenMinutes: 90 },
    ]);
    expect(r).toMatchObject({ deviceId: 'dev', tamperIndicator: false });
  });
  it('sends nothing for screen time when it cannot be read (iOS / no access)', async () => {
    const r = await collectDeviceMetrics(deps({ screenTimeMs: async () => null }));
    expect(r.days).toEqual([]);
  });
  it('attributes sleep to the wake-up day and merges overlaps', async () => {
    const wake = utcDayStart('2026-12-09') + 2 * H;
    const r = await collectDeviceMetrics(
      deps({
        screenTimeMs: async () => null,
        sleepSpans: async () => [
          { start: wake - 7 * H, end: wake },
          { start: wake - 6 * H, end: wake - H },
        ],
      }),
    );
    expect(r.days).toEqual([{ day: '2026-12-09', sleepMinutes: 420 }]);
  });
  it('treats a failing reader as no data', async () => {
    const r = await collectDeviceMetrics(deps({ screenTimeMs: async () => { throw new Error('x'); }, detectTamper: async () => { throw new Error('y'); } }));
    expect(r).toEqual({ deviceId: 'dev', tamperIndicator: false, days: [] });
  });
});
