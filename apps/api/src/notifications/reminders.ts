import type { Queryable } from '../db.js';
import { stdoutSink, type LogSink } from '../logging.js';
import type { NotificationService } from './service.js';

/** A reminder is only sent within this many minutes after the user's chosen local time. */
export const DEFAULT_REMINDER_WINDOW_MINUTES = 60;

/**
 * Daily reminder job (9.5). Run it periodically (e.g. every minute). For each opted-in, active
 * user whose local time has reached their chosen reminder time (within the window), who has
 * earned 0 Coins so far on their local day and has not been reminded today, it sends a reminder.
 * Users are claimed with a single UPDATE so concurrent runs never double-send.
 * Returns the ids of the users a reminder was scheduled for.
 */
export async function runDailyReminders(
  db: Queryable,
  notifications: Pick<NotificationService, 'dailyReminder'>,
  now: Date = new Date(),
  windowMinutes: number = DEFAULT_REMINDER_WINDOW_MINUTES,
): Promise<string[]> {
  const { rows } = await db.query<{ user_id: string }>(
    `UPDATE notification_settings s
        SET last_reminder_date = ($1::timestamptz AT TIME ZONE s.timezone)::date
       FROM users u
      WHERE u.id = s.user_id
        AND u.user_status = 'active'
        AND u.deleted_at IS NULL
        AND s.daily_reminder
        AND ($1::timestamptz AT TIME ZONE s.timezone)::time >= s.reminder_time
        AND ($1::timestamptz AT TIME ZONE s.timezone)::time - s.reminder_time < make_interval(mins => $2::int)
        AND s.last_reminder_date IS DISTINCT FROM ($1::timestamptz AT TIME ZONE s.timezone)::date
        AND NOT EXISTS (
          SELECT 1 FROM transactions t
           WHERE t.user_id = s.user_id
             AND t.type = 'earn'
             AND t.created_at >= date_trunc('day', $1::timestamptz AT TIME ZONE s.timezone) AT TIME ZONE s.timezone
             AND t.created_at <= $1::timestamptz
        )
    RETURNING s.user_id`,
    [now.toISOString(), windowMinutes],
  );
  const ids = rows.map((r) => r.user_id);
  for (const id of ids) notifications.dailyReminder(id);
  return ids;
}

/** Simple in-process scheduler. Returns a function that stops it. */
export function startReminderScheduler(
  db: Queryable,
  notifications: Pick<NotificationService, 'dailyReminder'>,
  intervalMs = 60_000,
  log: LogSink = stdoutSink,
): () => void {
  const timer = setInterval(() => {
    runDailyReminders(db, notifications).catch((err: unknown) => {
      log({ level: 'error', msg: 'reminder_job_failed', errorMessage: err instanceof Error ? err.message : String(err) });
    });
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
