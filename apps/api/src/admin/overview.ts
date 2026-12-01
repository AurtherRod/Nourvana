import { IsoDateSchema, TrendPointSchema, TrendQuerySchema } from '@fitbro/shared';
import { z } from 'zod';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import type { AdminContext } from './index.js';

/** Maximum trend range in UTC calendar days, inclusive (23.3). */
export const MAX_TREND_DAYS = 90;
const DAY_MS = 86_400_000;

export const OverviewResponseSchema = z.object({
  totalUsers: z.number().int().min(0),
  dailyActiveUsers: z.number().int().min(0),
  acceptedStepsToday: z.number().int().min(0),
  totalCoinsIssued: z.number().int().min(0),
  totalCoinsRedeemed: z.number().int().min(0),
  pendingRedemptions: z.number().int().min(0),
  reviewQueueCount: z.number().int().min(0),
});
export type OverviewResponse = z.infer<typeof OverviewResponseSchema>;

export const TrendsResponseSchema = z.object({ days: z.array(TrendPointSchema) });
export type TrendPoint = z.infer<typeof TrendPointSchema>;

/**
 * Overview metrics (23.1, 23.2). "Today" is the current UTC calendar day. Coins issued are
 * `earn` Transactions and Coins redeemed are `redeem` Transactions (absolute value).
 */
export async function getOverview(db: Pick<Db, 'query'>): Promise<OverviewResponse> {
  const { rows } = await db.query<Record<string, string>>(
    `SELECT
       (SELECT count(*) FROM users WHERE deleted_at IS NULL) AS total_users,
       (SELECT count(DISTINCT user_id) FROM step_records
          WHERE (received_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date) AS dau,
       (SELECT COALESCE(sum(steps), 0) FROM step_records
          WHERE status = 'accepted'
            AND (received_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date) AS steps_today,
       (SELECT COALESCE(sum(amount), 0) FROM transactions WHERE type = 'earn') AS issued,
       (SELECT COALESCE(-sum(amount), 0) FROM transactions WHERE type = 'redeem') AS redeemed,
       (SELECT count(*) FROM redemptions WHERE status = 'pending') AS pending,
       (SELECT count(*) FROM step_records WHERE status = 'flagged' AND NOT reviewed) AS queue`,
  );
  const r = rows[0]!;
  return {
    totalUsers: Number(r.total_users),
    dailyActiveUsers: Number(r.dau),
    acceptedStepsToday: Number(r.steps_today),
    totalCoinsIssued: Number(r.issued),
    totalCoinsRedeemed: Number(r.redeemed),
    pendingRedemptions: Number(r.pending),
    reviewQueueCount: Number(r.queue),
  };
}

const parseDay = (s: string): number => {
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
      { path: 'from', message: 'Expected a valid calendar date.' },
    ]);
  }
  return t;
};

/** Per-UTC-day trends over `from`..`to` inclusive, at most 90 days (23.3). Days with no activity are zero. */
export async function getTrends(db: Pick<Db, 'query'>, from: string, to: string): Promise<TrendPoint[]> {
  const f = parseDay(from);
  const t = parseDay(to);
  const days = Math.round((t - f) / DAY_MS) + 1;
  if (days < 1 || days > MAX_TREND_DAYS) {
    throw new AppError(400, 'VALIDATION_ERROR', `Date range must be 1 to ${MAX_TREND_DAYS} days.`, [
      { path: 'to', message: `Range must start on or before the end date and span at most ${MAX_TREND_DAYS} days.` },
    ]);
  }
  const { rows } = await db.query<Record<string, string>>(
    `WITH d AS (SELECT generate_series($1::date, $2::date, interval '1 day')::date AS day)
     SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
       (SELECT count(*) FROM users u WHERE (u.created_at AT TIME ZONE 'UTC')::date = d.day) AS new_users,
       (SELECT count(DISTINCT s.user_id) FROM step_records s
          WHERE (s.received_at AT TIME ZONE 'UTC')::date = d.day) AS dau,
       (SELECT COALESCE(sum(s.steps), 0) FROM step_records s
          WHERE s.status = 'accepted' AND (s.received_at AT TIME ZONE 'UTC')::date = d.day) AS steps,
       (SELECT COALESCE(sum(x.amount), 0) FROM transactions x
          WHERE x.type = 'earn' AND (x.created_at AT TIME ZONE 'UTC')::date = d.day) AS issued,
       (SELECT COALESCE(-sum(x.amount), 0) FROM transactions x
          WHERE x.type = 'redeem' AND (x.created_at AT TIME ZONE 'UTC')::date = d.day) AS redeemed
     FROM d ORDER BY d.day`,
    [from, to],
  );
  return rows.map((r) => ({
    date: r.date!,
    newUsers: Number(r.new_users),
    dailyActiveUsers: Number(r.dau),
    acceptedSteps: Number(r.steps),
    coinsIssued: Number(r.issued),
    coinsRedeemed: Number(r.redeemed),
  }));
}

export function registerOverviewRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  route({
    method: 'get',
    path: '/overview',
    summary: 'Overview metrics; Support Administrator or higher',
    responses: { 200: OverviewResponseSchema },
    preHandler: [guard('support')],
    handler: async () => getOverview(db),
  });
  route({
    method: 'get',
    path: '/overview/trends',
    summary: 'Daily metric trends for up to 90 UTC days; Support Administrator or higher',
    query: TrendQuerySchema,
    responses: { 200: TrendsResponseSchema },
    preHandler: [guard('support')],
    handler: async (req) => {
      const q = req.query as z.infer<typeof TrendQuerySchema>;
      return { days: await getTrends(db, IsoDateSchema.parse(q.from), q.to) };
    },
  });
}
