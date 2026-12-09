import { randomBytes } from 'node:crypto';
import {
  AdminMemberSchema,
  ClubStatsSchema,
  TIERS,
  TIER_THRESHOLDS,
  UuidSchema,
  WaitlistApproveRequestSchema,
  WaitlistEntrySchema,
  WaitlistQuerySchema,
  paginated,
  type AdminMember,
  type ClubStats,
  type RewardCategory,
  type WaitlistApproveRequest,
  type WaitlistEntry,
} from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { getConsent, getMe } from '../nourvana/service.js';
import type { AdminContext } from './index.js';

interface WaitlistRow {
  id: string;
  email: string;
  status: 'pending' | 'approved';
  invite_code: string | null;
  approved_at: Date | null;
  used_at: Date | null;
  created_at: Date;
}
const toEntry = (r: WaitlistRow): WaitlistEntry => ({
  id: r.id,
  email: r.email,
  status: r.status,
  inviteCode: r.invite_code,
  approvedAt: r.approved_at?.toISOString() ?? null,
  usedAt: r.used_at?.toISOString() ?? null,
  createdAt: r.created_at.toISOString(),
});
const newCode = () => randomBytes(5).toString('hex').toUpperCase();

export async function getClubStats(db: Pick<Db, 'query'>): Promise<ClubStats> {
  const [lifetime, misc, cats] = await Promise.all([
    db.query<{ pts: string }>(
      `SELECT COALESCE((SELECT sum(t.amount) FROM transactions t WHERE t.user_id = u.id AND t.type = 'earn'), 0) AS pts
         FROM users u WHERE u.deleted_at IS NULL AND u.role = 'user'`,
    ),
    db.query<Record<string, string>>(
      `SELECT
         (SELECT count(*) FROM waitlist WHERE status = 'pending') AS wl_pending,
         (SELECT count(*) FROM waitlist WHERE status = 'approved') AS wl_approved,
         (SELECT count(*) FROM users WHERE setup_completed_at IS NOT NULL AND deleted_at IS NULL) AS setup,
         (SELECT count(*) FROM (
            SELECT DISTINCT ON (user_id) granted FROM consent_log
             WHERE purpose = 'partner_sharing' ORDER BY user_id, created_at DESC, id DESC) p WHERE p.granted) AS partner,
         (SELECT count(*) FROM daily_scores WHERE day = (now() AT TIME ZONE 'UTC')::date) AS logged`,
    ),
    db.query<{ c: RewardCategory; n: string }>(
      `SELECT c, count(*) AS n FROM users, unnest(reward_categories) AS c WHERE deleted_at IS NULL GROUP BY c`,
    ),
  ]);
  const tiers = { nour: 0, rise: 0, flow: 0, nirvana: 0 };
  for (const r of lifetime.rows) {
    const p = Number(r.pts);
    const tier = [...TIERS].reverse().find((t) => p >= TIER_THRESHOLDS[t]) ?? 'nour';
    tiers[tier]++;
  }
  const categories = { entertainment: 0, food_beverage: 0, e_commerce: 0, travel: 0 };
  for (const r of cats.rows) categories[r.c] = Number(r.n);
  const m = misc.rows[0]!;
  return {
    tiers,
    waitlistPending: Number(m.wl_pending),
    waitlistApproved: Number(m.wl_approved),
    setupComplete: Number(m.setup),
    partnerSharingOptIn: Number(m.partner),
    loggedToday: Number(m.logged),
    categories,
  };
}

export async function getAdminMember(db: Pick<Db, 'query'>, userId: string): Promise<AdminMember> {
  const exists = await db.query<{ invited_by_email: string | null; deleted_at: Date | null }>(
    `SELECT (SELECT email FROM users i WHERE i.id = u.invited_by) AS invited_by_email, u.deleted_at
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  const row = exists.rows[0];
  if (!row || row.deleted_at) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  const [me, consent, log, days] = await Promise.all([
    getMe(db, userId),
    getConsent(db, userId),
    db.query<{ purpose: 'required' | 'partner_sharing'; granted: boolean; policy_version: string; language: 'en' | 'hi' | 'bn'; created_at: Date }>(
      `SELECT purpose, granted, policy_version, language, created_at FROM consent_log
        WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50`,
      [userId],
    ),
    db.query<{ date: string; steps: number; verified_steps: number; points: number; screen_minutes: number | null; untrusted: boolean | null }>(
      `SELECT to_char(s.day, 'YYYY-MM-DD') AS date, s.steps, s.verified_steps, s.points, l.screen_minutes, l.untrusted
         FROM daily_scores s LEFT JOIN daily_logs l ON l.user_id = s.user_id AND l.day = s.day
        WHERE s.user_id = $1 ORDER BY s.day DESC LIMIT 7`,
      [userId],
    ),
  ]);
  return {
    recentDays: days.rows.map((d) => ({
      date: d.date,
      steps: d.steps,
      verifiedSteps: d.verified_steps,
      screenMinutes: d.screen_minutes,
      points: d.points,
      untrusted: d.untrusted ?? false,
    })),
    tier: me.tier,
    lifetimePoints: me.lifetimePoints,
    balance: me.balance,
    streakDays: me.streakDays,
    setupComplete: me.setupComplete,
    details: me.details,
    bmi: me.bmi,
    categories: me.categories,
    screenLimitMinutes: me.screenLimitMinutes,
    inviteCode: me.inviteCode,
    invitedBy: row.invited_by_email,
    consent,
    consentLog: log.rows.map((r) => ({
      purpose: r.purpose,
      granted: r.granted,
      policyVersion: r.policy_version,
      language: r.language,
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export function registerClubRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;

  route({
    method: 'get',
    path: '/club/stats',
    summary: 'Nourvana Club stats: tier distribution, waitlist, consent and logging; Support or higher',
    responses: { 200: ClubStatsSchema },
    preHandler: [guard('support')],
    handler: async () => getClubStats(db),
  });

  route({
    method: 'get',
    path: '/users/:id/member',
    summary: 'Nourvana member view: tier, BMI, categories, consent state and log; Support or higher',
    params: z.object({ id: UuidSchema }),
    responses: { 200: AdminMemberSchema },
    preHandler: [guard('support')],
    handler: async (req) => getAdminMember(db, (req.params as { id: string }).id),
  });

  route({
    method: 'get',
    path: '/waitlist',
    summary: 'Waitlist entries, oldest first; Administrator or higher',
    query: WaitlistQuerySchema,
    responses: { 200: paginated(WaitlistEntrySchema) },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const { status, page, pageSize } = req.query as z.infer<typeof WaitlistQuerySchema>;
      const where = status ? `WHERE status = $3` : '';
      const params: unknown[] = [pageSize, (page - 1) * pageSize, ...(status ? [status] : [])];
      const [count, rows] = await Promise.all([
        db.query<{ n: string }>(`SELECT count(*) AS n FROM waitlist ${status ? 'WHERE status = $1' : ''}`, status ? [status] : []),
        db.query<WaitlistRow>(
          `SELECT id, email, status, invite_code, approved_at, used_at, created_at FROM waitlist ${where}
            ORDER BY created_at ASC, id ASC LIMIT $1 OFFSET $2`,
          params,
        ),
      ]);
      return { items: rows.rows.map(toEntry), page, pageSize, total: Number(count.rows[0]?.n ?? 0) };
    },
  });

  route({
    method: 'post',
    path: '/waitlist/approve',
    summary: 'Approve waitlist entries (by id, or the N oldest pending as a weekly batch); issues invite codes',
    body: WaitlistApproveRequestSchema,
    responses: { 200: z.object({ approved: z.array(WaitlistEntrySchema) }) },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const body = req.body as WaitlistApproveRequest;
      const caller = (req as { caller?: { userId: string } }).caller!;
      const approved = await withAudit(db, async (tx, audit) => {
        const pick = 'ids' in body
          ? await tx.query<{ id: string }>(`SELECT id FROM waitlist WHERE id = ANY($1) AND status = 'pending' FOR UPDATE`, [body.ids])
          : await tx.query<{ id: string }>(
              `SELECT id FROM waitlist WHERE status = 'pending' ORDER BY created_at ASC, id ASC LIMIT $1 FOR UPDATE SKIP LOCKED`,
              [body.oldest],
            );
        const out: WaitlistEntry[] = [];
        for (const { id } of pick.rows) {
          const { rows } = await tx.query<WaitlistRow>(
            `UPDATE waitlist SET status = 'approved', approved_at = now(), approved_by = $2, invite_code = $3
              WHERE id = $1 RETURNING id, email, status, invite_code, approved_at, used_at, created_at`,
            [id, caller.userId, newCode()],
          );
          out.push(toEntry(rows[0]!));
        }
        if (out.length > 0) {
          await audit({
            adminId: caller.userId,
            actionType: 'waitlist_approve',
            targetType: 'waitlist',
            before: null,
            after: { count: out.length, emails: out.map((e) => e.email) },
            requestId: req.id,
          });
        }
        return out;
      });
      return { approved };
    },
  });
}
