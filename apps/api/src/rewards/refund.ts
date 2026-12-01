import { withTransaction, type Db, type Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { appendTransaction } from '../ledger/service.js';

export interface FailRedemptionInput {
  redemptionId: string;
  /** Administrator's Adjustment_Reason; stored on the refund Transaction. */
  reason: string;
  /** Administrator performing the action (stored as the refund Transaction's creator). */
  adminId?: string | null;
}

export interface FailRedemptionResult {
  redemptionId: string;
  userId: string;
  rewardId: string;
  rewardTitle: string;
  /** Full original Coin price that was refunded. */
  refundedAmount: number;
  refundTransactionId: string;
  /** Wallet balance after the refund. */
  balance: number;
}

/**
 * Fails a pending Redemption and fully refunds it (Requirements 7.7, 21.3, 21.4, 21.5).
 * Must run inside a caller-owned DB transaction (so Admin_API can add its Audit_Entry atomically).
 *
 * Source status: only `pending` (Requirement 21.3/21.4 override the broader wording of design
 * Property 13; fulfilled Redemptions cannot be failed and yield 409 REDEMPTION_NOT_PENDING).
 * The `failed` status is transient: the stored outcome is `refunded` (DB CHECK allows only
 * pending/fulfilled/refunded), so no migration is needed.
 *
 * Concurrency: the guarded `UPDATE ... WHERE status = 'pending'` row-locks the Redemption, so of two
 * concurrent status changes exactly one wins and the other gets 409. Lock order is
 * Redemption, Reward, Wallet (redeemReward uses Reward, Wallet; the Redemption row it inserts is
 * new and unlockable by others), so no deadlock cycle exists.
 * Errors: 404 REDEMPTION_NOT_FOUND; 409 REDEMPTION_NOT_PENDING.
 */
export async function failRedemptionTx(tx: Queryable, input: FailRedemptionInput): Promise<FailRedemptionResult> {
  const moved = await tx.query<{ user_id: string; reward_id: string; coin_price: number }>(
    `UPDATE redemptions SET status = 'refunded'
     WHERE id = $1 AND status = 'pending'
     RETURNING user_id, reward_id, coin_price`,
    [input.redemptionId],
  );
  const row = moved.rows[0];
  if (!row) {
    const exists = await tx.query(`SELECT 1 FROM redemptions WHERE id = $1`, [input.redemptionId]);
    if (exists.rows.length === 0) throw new AppError(404, 'REDEMPTION_NOT_FOUND', 'Redemption not found.');
    throw new AppError(409, 'REDEMPTION_NOT_PENDING', 'Redemption is no longer pending.');
  }

  const reward = await tx.query<{ title: string }>(
    `UPDATE rewards SET stock = stock + 1 WHERE id = $1 RETURNING title`,
    [row.reward_id],
  );

  const ledger = await appendTransaction(tx, {
    userId: row.user_id,
    amount: row.coin_price,
    type: 'refund',
    reference: `redemption:${input.redemptionId}`,
    reason: input.reason,
    createdBy: input.adminId ?? null,
    idempotencyKey: `refund:${input.redemptionId}`,
  });

  await tx.query(`UPDATE redemptions SET refund_transaction_id = $2 WHERE id = $1`, [
    input.redemptionId,
    ledger.transaction.id,
  ]);

  return {
    redemptionId: input.redemptionId,
    userId: row.user_id,
    rewardId: row.reward_id,
    rewardTitle: reward.rows[0]?.title ?? '',
    refundedAmount: row.coin_price,
    refundTransactionId: ledger.transaction.id,
    balance: ledger.balance,
  };
}

/** Standalone wrapper: runs {@link failRedemptionTx} in its own DB transaction. */
export function failRedemption(db: Pick<Db, 'connect'>, input: FailRedemptionInput): Promise<FailRedemptionResult> {
  return withTransaction(db, (tx) => failRedemptionTx(tx, input));
}
