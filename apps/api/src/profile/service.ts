import type { DailyStatsResponse, Profile, SummaryStatsResponse } from '@fitbro/shared';
import { withTransaction, type Db, type Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { revokeAllRefreshTokens } from '../auth/revoke.js';
import { computeStreak } from './streak.js';
import { validateDisplayName } from './validation.js';

interface UserRow {
  id: string;
  email: string | null;
  display_name: string | null;
  avatar_url: string | null;
  created_at: Date;
  deleted_at: Date | null;
}

const notFound = (): AppError => new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');

const toProfile = (u: UserRow): Profile => ({
  id: u.id,
  displayName: u.display_name ?? '',
  avatarUrl: u.avatar_url,
  email: u.email ?? '',
  createdAt: u.created_at.toISOString(),
});

const PROFILE_COLUMNS = 'id, email, display_name, avatar_url, created_at, deleted_at';

export async function getProfile(db: Pick<Db, 'query'>, userId: string): Promise<Profile> {
  const { rows } = await db.query<UserRow>(`SELECT ${PROFILE_COLUMNS} FROM users WHERE id = $1`, [userId]);
  const user = rows[0];
  if (!user || user.deleted_at) throw notFound();
  return toProfile(user);
}

/** Updates the display name after validating it with the shared validator (8.2, 8.3). */
export async function updateDisplayName(
  db: Pick<Db, 'query'>,
  userId: string,
  displayName: unknown,
): Promise<Profile> {
  const name = validateDisplayName(displayName);
  const { rows } = await db.query<UserRow>(
    `UPDATE users SET display_name = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING ${PROFILE_COLUMNS}`,
    [userId, name],
  );
  if (!rows[0]) throw notFound();
  return toProfile(rows[0]);
}

const dateString = (d: Date): string => d.toISOString().slice(0, 10);

/** Per-day accepted steps and Coins earned for [from, to] (UTC days), zero-filled (8.4). */
export async function getDailyStats(
  db: Pick<Db, 'query'>,
  userId: string,
  from: string,
  to: string,
): Promise<DailyStatsResponse> {
  const { rows } = await db.query<{ day: string; accepted_steps: number; coins_earned: number }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, accepted_steps, coins_earned
       FROM user_daily_counters WHERE user_id = $1 AND day BETWEEN $2::date AND $3::date`,
    [userId, from, to],
  );
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const days: DailyStatsResponse['days'] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const date = dateString(new Date(t));
    const r = byDay.get(date);
    days.push({ date, acceptedSteps: r?.accepted_steps ?? 0, coinsEarned: r?.coins_earned ?? 0 });
  }
  return { days };
}

/** Lifetime totals and the current streak (8.4). `now` is injectable for tests. */
export async function getSummaryStats(
  db: Pick<Db, 'query'>,
  userId: string,
  now: Date = new Date(),
): Promise<SummaryStatsResponse> {
  const [totals, ledger, earnedDays] = await Promise.all([
    db.query<{ steps: string }>(
      `SELECT COALESCE(sum(accepted_steps), 0) AS steps FROM user_daily_counters WHERE user_id = $1`,
      [userId],
    ),
    db.query<{ earned: string; redeemed: string; refunded: string }>(
      `SELECT COALESCE(sum(amount) FILTER (WHERE type = 'earn'), 0) AS earned,
              COALESCE(-sum(amount) FILTER (WHERE type = 'redeem'), 0) AS redeemed,
              COALESCE(sum(amount) FILTER (WHERE type = 'refund'), 0) AS refunded
         FROM transactions WHERE user_id = $1`,
      [userId],
    ),
    db.query<{ day: string }>(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day FROM user_daily_counters
        WHERE user_id = $1 AND coins_earned >= 1`,
      [userId],
    ),
  ]);
  const l = ledger.rows[0];
  return {
    lifetimeSteps: Number(totals.rows[0]?.steps ?? 0),
    lifetimeCoinsEarned: Number(l?.earned ?? 0),
    // Net of refunds: a refunded redemption is not coins redeemed.
    totalCoinsRedeemed: Math.max(0, Number(l?.redeemed ?? 0) - Number(l?.refunded ?? 0)),
    currentStreakDays: computeStreak(
      earnedDays.rows.map((r) => r.day),
      dateString(now),
    ),
  };
}

/**
 * Deletes the account's personal data in one transaction (8.5, 8.7). The users row is kept
 * as an anonymous identifier (Ledger foreign keys are RESTRICT and transactions are
 * append-only), with PII columns nulled and deleted_at set. Idempotent for repeat calls.
 */
export async function deleteAccount(db: Pick<Db, 'connect'>, userId: string): Promise<void> {
  await withTransaction(db, async (tx: Queryable) => {
    const { rows } = await tx.query<{ deleted_at: Date | null }>(
      `SELECT deleted_at FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    if (!rows[0]) throw notFound();
    await anonymizeUser(tx, userId);
  });
}

/**
 * Shared anonymization step for self-deletion (8.7) and Super_Admin deletion (26.1). Runs on
 * the caller's transaction; the caller is responsible for locking/validating the user row.
 */
export async function anonymizeUser(tx: Queryable, userId: string): Promise<void> {
  await tx.query(
    `UPDATE users
        SET email = NULL, password_hash = NULL, display_name = NULL, avatar_url = NULL,
            mfa_secret = NULL, mfa_enabled = false,
            date_of_birth = NULL, sex = NULL, height_cm = NULL, weight_kg = NULL,
            city = NULL, country = NULL, invite_code = NULL,
            deleted_at = COALESCE(deleted_at, now())
      WHERE id = $1`,
    [userId],
  );
  await tx.query(`DELETE FROM device_tokens WHERE user_id = $1`, [userId]);
  await tx.query(`DELETE FROM social_identities WHERE user_id = $1`, [userId]);
  await tx.query(`DELETE FROM notification_settings WHERE user_id = $1`, [userId]);
  await tx.query(`DELETE FROM notification_failures WHERE user_id = $1`, [userId]);
  // Health and location data. The consent log is kept as the record of what was agreed.
  await tx.query(`DELETE FROM location_samples WHERE user_id = $1`, [userId]);
  await tx.query(`DELETE FROM daily_logs WHERE user_id = $1`, [userId]);
  await revokeAllRefreshTokens(tx, userId);
}
