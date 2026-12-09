/**
 * GPS step verification (Sweatcoin-style). Steps earn points only when location samples show
 * the member actually moving on foot while the steps were counted. Shaking the phone, treadmill
 * or desk steps, and steps taken in a moving vehicle are not credited.
 *
 * Credited steps for a step record = min(steps, distance walked during it / MIN_STRIDE_M).
 */

export interface LocationSample {
  /** Epoch ms. */
  t: number;
  lat: number;
  lon: number;
  /** Horizontal accuracy radius in metres. */
  accuracy: number;
  mocked: boolean;
}
export interface StepSpan {
  start: number;
  end: number;
  steps: number;
}

/** Samples less accurate than this are ignored (indoor GPS drift). */
export const MAX_ACCURACY_M = 35;
/** Faster than a fast run: the segment is a vehicle (or a teleport) and is not walking. */
export const MAX_FOOT_SPEED_MS = 6.5;
/** A short stride, so honest walkers are fully credited. */
export const MIN_STRIDE_M = 0.45;
/** Location points slightly outside a step record still describe it. */
export const SLACK_MS = 2 * 60_000;
/** A segment this long between fixes is a gap, not a walk. */
export const MAX_GAP_MS = 10 * 60_000;

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;
export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const usable = (s: LocationSample) =>
  !s.mocked && s.accuracy > 0 && s.accuracy <= MAX_ACCURACY_M && Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180;

/** On-foot metres covered within [start, end], from sorted usable samples. */
export function walkedMetres(samples: readonly LocationSample[], start: number, end: number): number {
  const from = start - SLACK_MS;
  const to = end + SLACK_MS;
  let metres = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    if (b.t <= from || a.t >= to) continue;
    const dt = b.t - a.t;
    if (dt <= 0 || dt > MAX_GAP_MS) continue;
    const d = haversine(a, b);
    // GPS jitter: a hop smaller than the fixes' own uncertainty is not movement.
    if (d < (a.accuracy + b.accuracy) / 2) continue;
    if (d / (dt / 1000) > MAX_FOOT_SPEED_MS) continue;
    const overlap = Math.min(b.t, to) - Math.max(a.t, from);
    metres += d * Math.max(0, Math.min(1, overlap / dt));
  }
  return metres;
}

/** Steps backed by movement, summed over the day's step records. */
export function verifiedSteps(records: readonly StepSpan[], rawSamples: readonly LocationSample[]): number {
  const samples = rawSamples.filter(usable).sort((a, b) => a.t - b.t);
  if (samples.length < 2) return 0;
  let total = 0;
  for (const r of records) {
    if (r.steps <= 0) continue;
    const backed = Math.floor(walkedMetres(samples, r.start, r.end) / MIN_STRIDE_M);
    total += Math.min(r.steps, backed);
  }
  return total;
}
