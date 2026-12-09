import { computeScore, streakMultiplier } from '@fitbro/shared';
import type { Queryable } from '../db.js';
import { appendTransaction } from '../ledger/service.js';
import { verifiedSteps, type LocationSample } from './verify.js';

const DAY_MS = 86_400_000;
export const utcDayString = (d: Date): string => d.toISOString().slice(0, 10);
const shiftDay = (day: string, delta: number): string =>
  utcDayString(new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS));

/** Consecutive logged days ending at `day` (inclusive). */
async function streakEndingAt(q: Queryable, userId: string, day: string): Promise<number> {
  const { rows } = await q.query<{ day: string }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day FROM daily_scores
      WHERE user_id = $1 AND day <= $2::date AND day > ($2::date - 400) ORDER BY day DESC`,
    [userId, day],
  );
  let streak = 0;
  let expected = day;
  for (const r of rows) {
    if (r.day !== expected) break;
    streak++;
    expected = shiftDay(expected, -1);
  }
  return streak;
}

/** Current streak: counts today if logged, otherwise yesterday's run (still alive until today ends). */
export async function currentStreak(q: Queryable, userId: string, today: string): Promise<number> {
  const t = await streakEndingAt(q, userId, today);
  return t > 0 ? t : streakEndingAt(q, userId, shiftDay(today, -1));
}

export interface SettleResult {
  points: number;
  awarded: number;
}

const DAY_MS_V = 86_400_000;

/** Accepted step records on the day, checked against the member's location fixes. */
async function verifiedStepsForDay(q: Queryable, userId: string, day: string): Promise<number> {
  const dayStart = Date.parse(`${day}T00:00:00Z`);
  const records = await q.query<{ start_time: Date; end_time: Date; steps: number }>(
    `SELECT start_time, end_time, steps FROM step_records
      WHERE user_id = $1 AND start_time >= $2 AND start_time < $3
        AND (status = 'accepted' OR (status = 'flagged' AND review_decision = 'approved'))`,
    [userId, new Date(dayStart), new Date(dayStart + DAY_MS_V)],
  );
  if (records.rows.length === 0) return 0;
  const from = Math.min(...records.rows.map((r) => r.start_time.getTime())) - 15 * 60_000;
  const to = Math.max(...records.rows.map((r) => r.end_time.getTime())) + 15 * 60_000;
  const fixes = await q.query<{ recorded_at: Date; lat: number; lon: number; accuracy: number; mocked: boolean }>(
    `SELECT recorded_at, lat, lon, accuracy, mocked FROM location_samples
      WHERE user_id = $1 AND recorded_at BETWEEN $2 AND $3 ORDER BY recorded_at`,
    [userId, new Date(from), new Date(to)],
  );
  const samples: LocationSample[] = fixes.rows.map((f) => ({ t: f.recorded_at.getTime(), lat: f.lat, lon: f.lon, accuracy: f.accuracy, mocked: f.mocked }));
  return verifiedSteps(
    records.rows.map((r) => ({ start: r.start_time.getTime(), end: r.end_time.getTime(), steps: r.steps })),
    samples,
  );
}

/** Trusted device screen time for a day, or null when there is none. */
async function trustedScreen(q: Queryable, userId: string, day: string): Promise<number | null> {
  const { rows } = await q.query<{ screen_minutes: number | null; untrusted: boolean }>(
    `SELECT screen_minutes, untrusted FROM daily_logs WHERE user_id = $1 AND day = $2::date`,
    [userId, day],
  );
  const r = rows[0];
  return r && !r.untrusted ? r.screen_minutes : null;
}

/**
 * Recomputes one day's score from device data only and pays any increase into the wallet:
 * - Steps: accepted synced step records (Health Connect / HealthKit / pedometer), credited only
 *   as far as GPS shows the member walking (see verify.ts). Never typed.
 * - Screen time and the discipline bonus: only once the day is over (`day < today`), from the
 *   device's final Usage access reading. A day with no trusted reading earns no screen points.
 * Points already paid are never clawed back. Caller owns the DB transaction.
 */
export async function settleDay(
  q: Queryable,
  userId: string,
  day: string,
  now: Date = new Date(),
): Promise<SettleResult | null> {
  const mode = await q.query<{ scoring_mode: string }>(`SELECT scoring_mode FROM system_config WHERE id = 1`);
  if (mode.rows[0]?.scoring_mode === 'legacy') return null;
  const wallet = await q.query(`SELECT 1 FROM wallets WHERE user_id = $1 FOR UPDATE`, [userId]);
  if (wallet.rows.length === 0) return null;
  const restricted = await q.query(
    `SELECT 1 FROM users WHERE id = $1 AND user_status IN ('suspended', 'banned')
     UNION ALL SELECT 1 FROM suspensions WHERE user_id = $1 AND status <> 'lifted'`,
    [userId],
  );
  if (restricted.rows.length > 0) return null;

  const closed = day < utcDayString(now);
  const [auto, screen, limit] = await Promise.all([
    q.query<{ accepted_steps: number }>(
      `SELECT accepted_steps FROM user_daily_counters WHERE user_id = $1 AND day = $2::date`,
      [userId, day],
    ),
    closed ? trustedScreen(q, userId, day) : Promise.resolve(null),
    q.query<{ screen_limit_minutes: number | null }>(`SELECT screen_limit_minutes FROM users WHERE id = $1`, [userId]),
  ]);
  const steps = auto.rows[0]?.accepted_steps ?? 0;
  // Only steps that location confirms were walked earn points.
  const verified = Math.min(steps, await verifiedStepsForDay(q, userId, day));

  const existing = await q.query<{ streak_days: number; awarded: number }>(
    `SELECT streak_days, awarded FROM daily_scores WHERE user_id = $1 AND day = $2::date`,
    [userId, day],
  );
  let streakDays: number;
  if (existing.rows[0]) streakDays = existing.rows[0].streak_days;
  else {
    const prev = await streakEndingAt(q, userId, shiftDay(day, -1));
    streakDays = prev + 1;
  }
  const s = computeScore({ steps: verified, screenMinutes: screen, screenLimitMinutes: limit.rows[0]?.screen_limit_minutes ?? null, streakDays });
  const awardedBefore = existing.rows[0]?.awarded ?? 0;
  const delta = Math.max(0, s.total - awardedBefore);
  if (delta > 0) {
    await appendTransaction(q, { userId, amount: delta, type: 'earn', reference: `score:${day}` });
  }
  await q.query(
    `INSERT INTO daily_scores (user_id, day, steps, step_points, screen_points, discipline_points,
                               streak_days, multiplier, points, awarded, verified_steps)
     VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $12)
     ON CONFLICT (user_id, day) DO UPDATE SET steps = $3, step_points = $4, screen_points = $5,
       discipline_points = $6, multiplier = $8, points = $9, awarded = daily_scores.awarded + $11,
       verified_steps = $12`,
    [userId, day, steps, s.stepPoints, s.screenPoints, s.disciplinePoints, streakDays, streakMultiplier(streakDays), s.total, awardedBefore + delta, delta, verified],
  );
  return { points: s.total, awarded: awardedBefore + delta };
}
