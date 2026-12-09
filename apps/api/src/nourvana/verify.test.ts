import { describe, expect, it } from 'vitest';
import { MIN_STRIDE_M, haversine, verifiedSteps, walkedMetres, type LocationSample } from './verify';

const T0 = Date.parse('2026-12-09T06:00:00Z');
const MIN = 60_000;
/** Walk north at `speed` m/s, one fix every 30 s, for `minutes`. ~111,195 m per degree latitude. */
function track(minutes: number, speed: number, over: Partial<LocationSample> = {}): LocationSample[] {
  const out: LocationSample[] = [];
  for (let s = 0; s <= minutes * 60; s += 30) {
    out.push({ t: T0 + s * 1000, lat: 22.5 + (speed * s) / 111_195, lon: 88.3, accuracy: 10, mocked: false, ...over });
  }
  return out;
}

describe('GPS step verification', () => {
  it('haversine is roughly right', () => {
    expect(Math.round(haversine({ lat: 22.5, lon: 88.3 }, { lat: 22.501, lon: 88.3 }))).toBe(111);
  });

  it('fully credits an honest 20 minute walk', () => {
    // 1.3 m/s for 20 min = 1,560 m; 2,000 steps need 900 m at the minimum stride.
    const samples = track(20, 1.3);
    expect(Math.round(walkedMetres(samples, T0, T0 + 20 * MIN))).toBeGreaterThan(1_500);
    expect(verifiedSteps([{ start: T0, end: T0 + 20 * MIN, steps: 2_000 }], samples)).toBe(2_000);
  });

  it('credits nothing for steps while standing still (phone shaking, treadmill)', () => {
    // Jitter around one spot: hops of ~3 m, below the 10 m accuracy.
    const samples = track(20, 0).map((s, i) => ({ ...s, lat: s.lat + (i % 2) * 0.00003 }));
    expect(verifiedSteps([{ start: T0, end: T0 + 20 * MIN, steps: 5_000 }], samples)).toBe(0);
  });

  it('credits nothing in a moving vehicle', () => {
    expect(verifiedSteps([{ start: T0, end: T0 + 20 * MIN, steps: 3_000 }], track(20, 12))).toBe(0);
  });

  it('ignores mocked and inaccurate fixes', () => {
    const steps = [{ start: T0, end: T0 + 20 * MIN, steps: 2_000 }];
    expect(verifiedSteps(steps, track(20, 1.3, { mocked: true }))).toBe(0);
    expect(verifiedSteps(steps, track(20, 1.3, { accuracy: 80 }))).toBe(0);
  });

  it('gives partial credit when steps exceed the distance walked', () => {
    // 5 minutes at 1.3 m/s ≈ 390 m → ~866 steps backed, out of 4,000 claimed.
    const credited = verifiedSteps([{ start: T0, end: T0 + 5 * MIN, steps: 4_000 }], track(5, 1.3));
    expect(credited).toBeGreaterThan(800);
    expect(credited).toBeLessThan(Math.ceil(400 / MIN_STRIDE_M));
  });

  it('only counts movement during the step record', () => {
    const samples = track(60, 1.3);
    const late = verifiedSteps([{ start: T0 + 50 * MIN, end: T0 + 52 * MIN, steps: 5_000 }], samples);
    // 2 min record + 2 min slack each side = 6 min at 1.3 m/s ≈ 468 m (8 min track is cut at 60).
    expect(late).toBeLessThan(1_100);
  });

  it('treats long gaps between fixes as no evidence', () => {
    const a: LocationSample = { t: T0, lat: 22.5, lon: 88.3, accuracy: 10, mocked: false };
    const b: LocationSample = { ...a, t: T0 + 30 * MIN, lat: 22.51 };
    expect(verifiedSteps([{ start: T0, end: T0 + 30 * MIN, steps: 3_000 }], [a, b])).toBe(0);
  });
});
