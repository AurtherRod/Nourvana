import {
  AdminUserIdParamsSchema,
  CoinAdjustmentRequestSchema,
  MAX_ADMIN_ADJUSTMENT,
  TransactionSchema,
  type Role,
  type Transaction,
} from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { appendTransaction } from '../ledger/service.js';
import type { AdminContext } from './index.js';

/** Body of POST /admin/users/:id/adjustments; the target user comes from the path. */
export const AdjustmentBodySchema = CoinAdjustmentRequestSchema.omit({ userId: true });
export type AdjustmentBody = z.infer<typeof AdjustmentBodySchema>;

export const AdjustmentResponseSchema = z.object({
  transaction: TransactionSchema,
  balance: z.number().int(),
});

/** Adjustments larger than 10,000 Coins (in either direction) need a Super_Admin (19.4). */
export const requiresSuperAdmin = (amount: number): boolean => Math.abs(amount) > MAX_ADMIN_ADJUSTMENT;

/** Idempotency keys are unique per Administrator (19.6); stored as `adj:<adminId>:<key>`. */
export const adjustmentKey = (adminId: string, key: string): string => `adj:${adminId}:${key}`;

export interface ApplyAdjustmentInput {
  adminId: string;
  adminRole: Role;
  userId: string;
  amount: number;
  reason: string;
  idempotencyKey: string;
  requestId?: string | null;
}

export interface AdjustmentResult {
  transaction: Transaction;
  balance: number;
  duplicate: boolean;
}

/**
 * Applies a manual Coin adjustment: wallet update, adjustment Transaction and Audit_Entry in one
 * DB transaction (19.1). Throws 403 when Super_Admin is required (19.4) and 409 when the balance
 * would go below 0 (19.3). A repeated (admin, key) returns the original Transaction and writes
 * nothing new (19.6).
 */
export async function applyAdjustment(
  db: Pick<Db, 'connect'>,
  input: ApplyAdjustmentInput,
): Promise<AdjustmentResult> {
  if (!Number.isSafeInteger(input.amount) || input.amount === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Amount must be a non-zero integer.');
  }
  if (requiresSuperAdmin(input.amount) && input.adminRole !== 'super_admin') {
    throw new AppError(403, 'FORBIDDEN', `Adjustments above ${MAX_ADMIN_ADJUSTMENT} Coins require a Super_Admin.`);
  }
  return withAudit(db, async (tx, audit) => {
    const result = await appendTransaction(tx, {
      userId: input.userId,
      amount: input.amount,
      type: 'adjustment',
      reason: input.reason,
      createdBy: input.adminId,
      idempotencyKey: adjustmentKey(input.adminId, input.idempotencyKey),
    });
    if (!result.duplicate) {
      await audit({
        adminId: input.adminId,
        actionType: 'coin_adjustment',
        targetType: 'user',
        targetId: input.userId,
        reason: input.reason,
        before: { balance: result.balance - input.amount },
        after: { balance: result.balance, amount: input.amount, transactionId: result.transaction.id },
        requestId: input.requestId ?? null,
      });
    }
    return result;
  });
}

export function registerAdjustmentRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  route({
    method: 'post',
    path: '/users/:id/adjustments',
    summary: 'Adjust a user Coin balance (Administrator+; Super_Admin above 10,000 Coins)',
    params: AdminUserIdParamsSchema,
    body: AdjustmentBodySchema,
    responses: { 200: AdjustmentResponseSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const body = req.body as AdjustmentBody;
      const caller = req.caller!;
      const { transaction, balance } = await applyAdjustment(db, {
        adminId: caller.userId,
        adminRole: caller.role,
        userId: (req.params as { id: string }).id,
        amount: body.amount,
        reason: body.reason,
        idempotencyKey: body.idempotencyKey,
        requestId: req.id,
      });
      return { transaction, balance };
    },
  });
}
