import type { Queryable } from '../db.js';

/** Flagged records within the trailing window that trigger an automatic suspension (4.12). */
export const SUSPENSION_FLAG_THRESHOLD = 5;
export const SUSPENSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface SuspensionCheckResult {
  flaggedCount: number;
  /** True only when this call inserted a new suspension (which doubles as the Review_Queue entry). */
  suspended: boolean;
}

/**
 * Runs after a flagged Step_Record is stored. Counts the user's flagged records received in the
 * trailing 7 days; at 5 or more, suspends Coin earning by inserting a `pending_review` suspension
 * with source `automatic`. That row is the Review_Queue entry. The partial unique index
 * `suspensions_one_active_per_user` allows one non-lifted suspension per user, so an existing
 * active suspension makes the insert a no-op.
 *
 * Pass the caller's transaction client so the check commits or rolls back with the Step_Record.
 */
export async function checkSuspension(
  q: Queryable,
  userId: string,
  now: Date = new Date(),
): Promise<SuspensionCheckResult> {
  const since = new Date(now.getTime() - SUSPENSION_WINDOW_MS);
  const count = await q.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM step_records
      WHERE user_id = $1 AND status = 'flagged' AND received_at > $2 AND received_at <= $3`,
    [userId, since, now],
  );
  const flaggedCount = Number(count.rows[0]?.n ?? 0);
  if (flaggedCount < SUSPENSION_FLAG_THRESHOLD) return { flaggedCount, suspended: false };

  const inserted = await q.query(
    `INSERT INTO suspensions (user_id, status, source, reason)
     VALUES ($1, 'pending_review', 'automatic', $2)
     ON CONFLICT (user_id) WHERE status <> 'lifted' DO NOTHING`,
    [userId, `${flaggedCount} flagged Step_Records in the trailing 7 days`],
  );
  return { flaggedCount, suspended: (inserted.rowCount ?? 0) > 0 };
}
