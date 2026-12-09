import {
  AdjustmentReasonSchema,
  PaginationQuerySchema,
  ReviewDecisionRequestSchema,
  ReviewQueueResponseSchema,
  UuidSchema,
  type ReviewDecisionRequest,
} from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import { settleDay, utcDayString } from '../nourvana/score.js';
import { dispatchAwardNotifications, processStepRecord, type CoinAwardResult } from '../coins/engine.js';
import { AppError } from '../errors.js';
import { noopNotifier } from '../notifications/types.js';
import type { AdminContext } from './index.js';

const IdParamsSchema = z.object({ id: UuidSchema });
const QueueQuerySchema = PaginationQuerySchema;

const SuspensionDecisionRequestSchema = z.object({
  decision: z.enum(['lift', 'confirm']),
  reason: AdjustmentReasonSchema,
});
type SuspensionDecisionRequest = z.infer<typeof SuspensionDecisionRequestSchema>;

const StepReviewResponseSchema = z.object({
  id: UuidSchema,
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().nullable(),
  /** Coins awarded by this request (0 on a repeated decision). */
  coins: z.number().int().min(0),
});
const SuspensionReviewResponseSchema = z.object({
  id: UuidSchema,
  userId: UuidSchema,
  status: z.enum(['confirmed', 'lifted']),
});

interface QueueRow {
  id: string;
  kind: 'step_record' | 'suspension';
  user_id: string;
  reason_code: string | null;
  created_at: Date;
}

interface StepReviewRow {
  id: string;
  user_id: string;
  status: string;
  reviewed: boolean;
  review_decision: 'approved' | 'rejected' | null;
  review_reason: string | null;
}

interface SuspensionRow {
  id: string;
  user_id: string;
  status: 'pending_review' | 'confirmed' | 'lifted';
}

/** Fire-and-forget push after commit; never affects the request outcome. */
function notifyStatus(ctx: AdminContext, userId: string, status: string): void {
  try {
    void ctx.notifier?.userStatusChanged?.(userId, status)?.catch(() => undefined);
  } catch {
    /* notification problems must not fail the admin action */
  }
}

export function registerReviewRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  const callerOf = (req: { caller?: { userId: string } }) => req.caller!;

  route({
    method: 'get',
    path: '/review-queue',
    summary: 'List pending flagged Step_Records and automatic Suspensions, oldest first (Support or higher)',
    query: QueueQuerySchema,
    responses: { 200: ReviewQueueResponseSchema },
    preHandler: [guard('support')],
    handler: async (req) => {
      const q = req.query as z.infer<typeof QueueQuerySchema>;
      const source = `
        SELECT id, 'step_record' AS kind, user_id, reason_code, created_at
          FROM step_records WHERE status = 'flagged' AND NOT reviewed
        UNION ALL
        SELECT id, 'suspension' AS kind, user_id, reason AS reason_code, created_at
          FROM suspensions WHERE status = 'pending_review' AND source = 'automatic'`;
      const count = await db.query<{ n: string }>(`SELECT count(*) AS n FROM (${source}) x`);
      const rows = await db.query<QueueRow>(
        `SELECT * FROM (${source}) x ORDER BY created_at ASC, id ASC LIMIT $1 OFFSET $2`,
        [q.pageSize, (q.page - 1) * q.pageSize],
      );
      return {
        items: rows.rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          userId: r.user_id,
          ...(r.kind === 'step_record' ? { status: 'flagged' as const } : {}),
          reasonCode: r.reason_code,
          createdAt: r.created_at.toISOString(),
        })),
        page: q.page,
        pageSize: q.pageSize,
        total: Number(count.rows[0]?.n ?? 0),
      };
    },
  });

  route({
    method: 'post',
    path: '/review-queue/step-records/:id/decision',
    summary: 'Approve (triggers Coin_Engine for the record\'s UTC day) or reject a flagged Step_Record (Support or higher)',
    params: IdParamsSchema,
    body: ReviewDecisionRequestSchema,
    responses: { 200: StepReviewResponseSchema },
    preHandler: [guard('support')],
    handler: async (req) => {
      const { id } = req.params as { id: string };
      const { decision, reason } = req.body as ReviewDecisionRequest;
      const caller = callerOf(req);
      const wanted = decision === 'approve' ? 'approved' : 'rejected';

      let award: CoinAwardResult | null = null;
      const out = await withAudit(db, async (tx, audit) => {
        const found = await tx.query<StepReviewRow>(
          `SELECT id, user_id, status, reviewed, review_decision, review_reason
             FROM step_records WHERE id = $1 FOR UPDATE`,
          [id],
        );
        const rec = found.rows[0];
        if (!rec) throw new AppError(404, 'STEP_RECORD_NOT_FOUND', 'Step record not found.');
        if (rec.status !== 'flagged') {
          throw new AppError(409, 'NOT_FLAGGED', 'Only flagged step records can be reviewed.');
        }
        // 18.8: an existing decision is returned as-is: no change, no Audit_Entry, no award.
        if (rec.review_decision) {
          return { id, decision: rec.review_decision, reason: rec.review_reason, coins: 0 };
        }
        await tx.query(
          `UPDATE step_records
              SET reviewed = true, review_decision = $2, reviewed_by = $3, reviewed_at = now(), review_reason = $4
            WHERE id = $1`,
          [id, wanted, caller.userId, reason],
        );
        let coins = 0;
        if (wanted === 'approved') {
          award = await processStepRecord(tx, id);
          coins = award.coins;
          const dayRow = await tx.query<{ start_time: Date }>(`SELECT start_time FROM step_records WHERE id = $1`, [id]);
          if (dayRow.rows[0]) await settleDay(tx, rec.user_id, utcDayString(dayRow.rows[0].start_time));
        }
        await audit({
          adminId: caller.userId,
          actionType: wanted === 'approved' ? 'step_record_approve' : 'step_record_reject',
          targetType: 'step_record',
          targetId: id,
          reason,
          before: { status: 'flagged', reviewed: false, decision: null },
          after: { status: 'flagged', reviewed: true, decision: wanted, coins },
          requestId: req.id,
        });
        return { id, decision: wanted, reason, coins };
      });
      if (award) dispatchAwardNotifications(ctx.notifier ?? noopNotifier, award);
      return out;
    },
  });

  route({
    method: 'post',
    path: '/review-queue/suspensions/:id/decision',
    summary: 'Lift or confirm an automatic Suspension (Administrator or higher)',
    params: IdParamsSchema,
    body: SuspensionDecisionRequestSchema,
    responses: { 200: SuspensionReviewResponseSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const { id } = req.params as { id: string };
      const { decision, reason } = req.body as SuspensionDecisionRequest;
      const caller = callerOf(req);
      const target = decision === 'lift' ? 'lifted' : 'confirmed';

      let statusChange: string | null = null;
      const out = await withAudit(db, async (tx, audit) => {
        const found = await tx.query<SuspensionRow>(
          `SELECT id, user_id, status FROM suspensions WHERE id = $1 FOR UPDATE`,
          [id],
        );
        const s = found.rows[0];
        if (!s) throw new AppError(404, 'SUSPENSION_NOT_FOUND', 'Suspension not found.');
        if (s.status === target) return { id, userId: s.user_id, status: target } as const;
        if (s.status !== 'pending_review') {
          throw new AppError(409, 'SUSPENSION_ALREADY_DECIDED', `Suspension is already ${s.status}.`);
        }
        await tx.query(
          `UPDATE suspensions SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`,
          [id, target, caller.userId],
        );
        if (target === 'confirmed') {
          const u = await tx.query(
            `UPDATE users SET user_status = 'suspended', updated_at = now()
              WHERE id = $1 AND user_status = 'active' RETURNING id`,
            [s.user_id],
          );
          if (u.rows[0]) statusChange = 'suspended';
        }
        await audit({
          adminId: caller.userId,
          actionType: target === 'lifted' ? 'suspension_lift' : 'suspension_confirm',
          targetType: 'suspension',
          targetId: id,
          reason,
          before: { status: s.status },
          after: { status: target },
          requestId: req.id,
        });
        return { id, userId: s.user_id, status: target } as const;
      });
      if (statusChange) notifyStatus(ctx, out.userId, statusChange);
      return out;
    },
  });
}
