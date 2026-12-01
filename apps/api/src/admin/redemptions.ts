import {
  AdminRedemptionListQuerySchema,
  FailRedemptionRequestSchema,
  FulfillRedemptionRequestSchema,
  IsoTimestampSchema,
  RedemptionSchema,
  UuidSchema,
  paginated,
  type FulfillmentDetails,
} from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import type { Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { failRedemptionTx } from '../rewards/refund.js';
import type { AdminContext } from './index.js';

/** Shared list query plus the reward and date-range filters (21.1). */
const ListQuerySchema = AdminRedemptionListQuerySchema.extend({
  rewardId: UuidSchema.optional(),
  from: IsoTimestampSchema.optional(),
  to: IsoTimestampSchema.optional(),
});
type ListQuery = z.infer<typeof ListQuerySchema>;

const AdminRedemptionSchema = RedemptionSchema.extend({ userId: UuidSchema });
const ListResponseSchema = paginated(AdminRedemptionSchema);
const ParamsSchema = z.object({ id: UuidSchema });

interface Row {
  id: string;
  user_id: string;
  reward_id: string;
  title: string;
  coin_price: number;
  status: string;
  fulfillment_details: FulfillmentDetails | null;
  created_at: Date;
}

const SELECT = `SELECT r.id, r.user_id, r.reward_id, w.title, r.coin_price, r.status,
                       r.fulfillment_details, r.created_at
                  FROM redemptions r JOIN rewards w ON w.id = r.reward_id`;

const toView = (r: Row) => ({
  id: r.id,
  userId: r.user_id,
  rewardId: r.reward_id,
  rewardTitle: r.title,
  coinPrice: r.coin_price,
  status: r.status,
  fulfillmentDetails: r.fulfillment_details ?? null,
  createdAt: r.created_at.toISOString(),
});

const notFound = () => new AppError(404, 'REDEMPTION_NOT_FOUND', 'Redemption not found.');

/** Key-order-independent JSON, so jsonb round-trips compare equal. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

async function getView(db: Queryable, id: string) {
  const { rows } = await db.query<Row>(`${SELECT} WHERE r.id = $1`, [id]);
  if (!rows[0]) throw notFound();
  return toView(rows[0]);
}

/** Fire-and-forget push after commit (21.2, 21.3); never affects the request outcome. */
function notifyRedemption(ctx: AdminContext, userId: string, status: string, rewardTitle: string): void {
  try {
    const n = ctx.notifier as
      | { redemptionStatusChanged?: (u: string, s: string, r?: string) => Promise<void> }
      | undefined;
    void n?.redemptionStatusChanged?.(userId, status, rewardTitle)?.catch(() => undefined);
  } catch {
    /* notification problems must not fail the admin action */
  }
}

export function registerRedemptionRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;

  route({
    method: 'get',
    path: '/redemptions',
    summary: 'List Redemptions with status, reward and date filters; Administrator or higher',
    query: ListQuerySchema,
    responses: { 200: ListResponseSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const q = req.query as ListQuery;
      const where: string[] = [];
      const args: unknown[] = [];
      // A failed Redemption is stored as `refunded`.
      if (q.status) where.push(`r.status = $${args.push(q.status === 'failed' ? 'refunded' : q.status)}`);
      if (q.rewardId) where.push(`r.reward_id = $${args.push(q.rewardId)}`);
      if (q.from) where.push(`r.created_at >= $${args.push(q.from)}`);
      if (q.to) where.push(`r.created_at <= $${args.push(q.to)}`);
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const count = await db.query<{ n: string }>(`SELECT count(*) AS n FROM redemptions r ${whereSql}`, args);
      const limit = `$${args.push(q.pageSize)}`;
      const offset = `$${args.push((q.page - 1) * q.pageSize)}`;
      const rows = await db.query<Row>(
        `${SELECT} ${whereSql} ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit} OFFSET ${offset}`,
        args,
      );
      return {
        items: rows.rows.map(toView),
        page: q.page,
        pageSize: q.pageSize,
        total: Number(count.rows[0]?.n ?? 0),
      };
    },
  });

  route({
    method: 'post',
    path: '/redemptions/:id/fulfill',
    summary: 'Fulfill a pending Redemption with fulfillment details; idempotent for identical details',
    params: ParamsSchema,
    body: FulfillRedemptionRequestSchema,
    responses: { 200: AdminRedemptionSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const id = idOf(req);
      const { fulfillmentDetails } = req.body as z.infer<typeof FulfillRedemptionRequestSchema>;
      const caller = req.caller!;
      const out = await withAudit(db, async (tx, audit) => {
        const { rows } = await tx.query<Row>(`${SELECT} WHERE r.id = $1 FOR UPDATE OF r`, [id]);
        const row = rows[0];
        if (!row) throw notFound();
        if (row.status === 'fulfilled') {
          if (canonical(row.fulfillment_details) === canonical(fulfillmentDetails)) {
            return { view: toView(row), changed: false };
          }
          throw new AppError(409, 'REDEMPTION_ALREADY_FULFILLED', 'Redemption is already fulfilled with different details.');
        }
        if (row.status !== 'pending') {
          throw new AppError(409, 'REDEMPTION_NOT_PENDING', 'Redemption is no longer pending.');
        }
        await tx.query(
          `UPDATE redemptions SET status = 'fulfilled', fulfillment_details = $2::jsonb WHERE id = $1`,
          [id, JSON.stringify(fulfillmentDetails)],
        );
        await audit({
          adminId: caller.userId,
          actionType: 'redemption_fulfill',
          targetType: 'redemption',
          targetId: id,
          before: { status: 'pending' },
          after: { status: 'fulfilled', fulfillmentDetails },
          requestId: req.id,
        });
        return {
          view: toView({ ...row, status: 'fulfilled', fulfillment_details: fulfillmentDetails }),
          changed: true,
        };
      });
      if (out.changed) notifyRedemption(ctx, out.view.userId, 'fulfilled', out.view.rewardTitle);
      return out.view;
    },
  });

  route({
    method: 'post',
    path: '/redemptions/:id/fail',
    summary: 'Fail a pending Redemption and fully refund it; reason required',
    params: ParamsSchema,
    body: FailRedemptionRequestSchema,
    responses: { 200: AdminRedemptionSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const id = idOf(req);
      const { reason } = req.body as z.infer<typeof FailRedemptionRequestSchema>;
      const caller = req.caller!;
      const result = await withAudit(db, async (tx, audit) => {
        const r = await failRedemptionTx(tx, { redemptionId: id, reason, adminId: caller.userId });
        await audit({
          adminId: caller.userId,
          actionType: 'redemption_fail',
          targetType: 'redemption',
          targetId: id,
          reason,
          before: { status: 'pending' },
          after: { status: 'refunded', refundedAmount: r.refundedAmount, refundTransactionId: r.refundTransactionId },
          requestId: req.id,
        });
        return r;
      });
      notifyRedemption(ctx, result.userId, 'failed', result.rewardTitle);
      return getView(db, id);
    },
  });
}
