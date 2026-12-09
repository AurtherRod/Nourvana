import { computeScore, streakMultiplier } from '@fitbro/shared';
import type { Queryable } from '../db.js';
import { appendTransaction } from '../ledger/service.js';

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

/**
 * Recomputes one day's score from synced steps, manual log and the member's screen limit,
 * then pays any increase into the wallet. Points already paid are never clawed back, so
 * lowering a manual entry cannot reduce the balance. Caller owns the DB transaction.
 */
export async function settleDay(q: Queryable, userId: string, day: string): Promise<SettleResult | null> {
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

  const [auto, log, limit] = await Promise.all([
    q.query<{ accepted_steps: number }>(
      `SELECT accepted_steps FROM user_daily_counters WHERE user_id = $1 AND day = $2::date`,
      [userId, day],
    ),
    q.query<{ manual_steps: number | null; screen_minutes: number | null }>(
      `SELECT manual_steps, screen_minutes FROM daily_logs WHERE user_id = $1 AND day = $2::date`,
      [userId, day],
    ),
    q.query<{ screen_limit_minutes: number | null }>(`SELECT screen_limit_minutes FROM users WHERE id = $1`, [userId]),
  ]);
  const steps = Math.max(auto.rows[0]?.accepted_steps ?? 0, log.rows[0]?.manual_steps ?? 0);
  const screen = log.rows[0]?.screen_minutes ?? null;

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
  const s = computeScore({ steps, screenMinutes: screen, screenLimitMinutes: limit.rows[0]?.screen_limit_minutes ?? null, streakDays });
  const awardedBefore = existing.rows[0]?.awarded ?? 0;
  const delta = Math.max(0, s.total - awardedBefore);
  if (delta > 0) {
    await appendTransaction(q, { userId, amount: delta, type: 'earn', reference: `score:${day}` });
  }
  await q.query(
    `INSERT INTO daily_scores (user_id, day, steps, step_points, screen_points, discipline_points,
                               streak_days, multiplier, points, awarded)
     VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (user_id, day) DO UPDATE SET steps = $3, step_points = $4, screen_points = $5,
       discipline_points = $6, multiplier = $8, points = $9, awarded = daily_scores.awarded + $11`,
    [userId, day, steps, s.stepPoints, s.screenPoints, s.disciplinePoints, streakDays, streakMultiplier(streakDays), s.total, awardedBefore + delta, delta],
  );
  return { points: s.total, awarded: awardedBefore + delta };
}
