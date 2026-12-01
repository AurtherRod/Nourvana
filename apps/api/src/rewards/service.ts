import type { FulfillmentDetails, Redemption, Reward } from '@fitbro/shared';
import { withTransaction, type Db, type Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { appendTransaction } from '../ledger/service.js';

interface RewardRow {
  id: string;
  title: string;
  description: string | null;
  image_url: string | null;
  coin_price: number;
  stock: number;
  active: boolean;
}

const toReward = (r: RewardRow): Reward => ({
  id: r.id,
  title: r.title,
  description: r.description ?? '',
  imageUrl: r.image_url,
  coinPrice: r.coin_price,
  stock: r.stock,
  active: r.active,
});

/** Active Rewards, newest first (Requirement 7.1). `stock` conveys availability. */
export async function listActiveRewards(
  db: Pick<Db, 'query'>,
  page: number,
  pageSize: number,
): Promise<{ items: Reward[]; page: number; pageSize: number; total: number }> {
  const [count, rows] = await Promise.all([
    db.query<{ n: string }>(`SELECT count(*) AS n FROM rewards WHERE active`),
    db.query<RewardRow>(
      `SELECT id, title, description, image_url, coin_price, stock, active FROM rewards
       WHERE active ORDER BY created_at DESC, id DESC LIMIT $1 OFFSET $2`,
      [pageSize, (page - 1) * pageSize],
    ),
  ]);
  return { items: rows.rows.map(toReward), page, pageSize, total: Number(count.rows[0]?.n ?? 0) };
}

interface RedemptionRow {
  id: string;
  reward_id: string;
  reward_title: string;
  coin_price: number;
  status: Redemption['status'];
  fulfillment_details: FulfillmentDetails | null;
  created_at: Date;
}

const REDEMPTION_SELECT = `SELECT r.id, r.reward_id, w.title AS reward_title, r.coin_price, r.status,
       r.fulfillment_details, r.created_at
  FROM redemptions r JOIN rewards w ON w.id = r.reward_id`;

const toRedemption = (r: RedemptionRow): Redemption => ({
  id: r.id,
  rewardId: r.reward_id,
  rewardTitle: r.reward_title,
  coinPrice: r.coin_price,
  status: r.status,
  // Fulfillment details are only visible once fulfilled (Requirement 7.9).
  fulfillmentDetails: r.status === 'fulfilled' ? (r.fulfillment_details ?? null) : null,
  createdAt: r.created_at.toISOString(),
});

async function findByKey(q: Queryable, userId: string, key: string): Promise<Redemption | null> {
  const { rows } = await q.query<RedemptionRow>(
    `${REDEMPTION_SELECT} WHERE r.user_id = $1 AND r.idempotency_key = $2`,
    [userId, key],
  );
  return rows[0] ? toRedemption(rows[0]) : null;
}

export interface RedeemResult {
  redemption: Redemption;
  /** True when the idempotency key was already used by this user; nothing new was written. */
  duplicate: boolean;
}

/**
 * Redeems a Reward in ONE DB transaction (Requirements 7.2-7.6, 7.8).
 * Lock order is always Reward row, then Wallet row (inside appendTransaction), so concurrent
 * redemptions cannot deadlock and the last unit has exactly one winner.
 * Errors (409): REWARD_INACTIVE, OUT_OF_STOCK, INSUFFICIENT_BALANCE; 404 REWARD_NOT_FOUND.
 */
export async function redeemReward(
  db: Pick<Db, 'query' | 'connect'>,
  userId: string,
  rewardId: string,
  idempotencyKey: string,
): Promise<RedeemResult> {
  const prior = await findByKey(db, userId, idempotencyKey);
  if (prior) return { redemption: prior, duplicate: true };

  try {
    return await withTransaction(db, async (tx) => {
      const locked = await tx.query<{ coin_price: number; stock: number; active: boolean }>(
        `SELECT coin_price, stock, active FROM rewards WHERE id = $1 FOR UPDATE`,
        [rewardId],
      );
      const reward = locked.rows[0];
      if (!reward) throw new AppError(404, 'REWARD_NOT_FOUND', 'Reward not found.');

      // Re-check under the lock: a concurrent request with the same key may have just committed.
      const raced = await findByKey(tx, userId, idempotencyKey);
      if (raced) return { redemption: raced, duplicate: true };

      if (!reward.active) throw new AppError(409, 'REWARD_INACTIVE', 'This reward is no longer available.');
      if (reward.stock <= 0) throw new AppError(409, 'OUT_OF_STOCK', 'This reward is out of stock.');

      const ledger = await appendTransaction(tx, {
        userId,
        amount: -reward.coin_price,
        type: 'redeem',
        reference: `reward:${rewardId}`,
        idempotencyKey: `redeem:${idempotencyKey}`,
      });

      await tx.query(`UPDATE rewards SET stock = stock - 1 WHERE id = $1`, [rewardId]);
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO redemptions (user_id, reward_id, status, coin_price, idempotency_key, redeem_transaction_id)
         VALUES ($1, $2, 'pending', $3, $4, $5) RETURNING id`,
        [userId, rewardId, reward.coin_price, idempotencyKey, ledger.transaction.id],
      );
      const { rows } = await tx.query<RedemptionRow>(`${REDEMPTION_SELECT} WHERE r.id = $1`, [
        inserted.rows[0]!.id,
      ]);
      return { redemption: toRedemption(rows[0]!), duplicate: false };
    });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      // Same key used concurrently against a different reward: return the original.
      const winner = await findByKey(db, userId, idempotencyKey);
      if (winner) return { redemption: winner, duplicate: true };
    }
    throw err;
  }
}

/** Redemption history, newest first (Requirement 7.10). */
export async function listRedemptions(
  db: Pick<Db, 'query'>,
  userId: string,
  page: number,
  pageSize: number,
): Promise<{ items: Redemption[]; page: number; pageSize: number; total: number }> {
  const [count, rows] = await Promise.all([
    db.query<{ n: string }>(`SELECT count(*) AS n FROM redemptions WHERE user_id = $1`, [userId]),
    db.query<RedemptionRow>(
      `${REDEMPTION_SELECT} WHERE r.user_id = $1
       ORDER BY r.created_at DESC, r.id DESC LIMIT $2 OFFSET $3`,
      [userId, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return {
    items: rows.rows.map(toRedemption),
    page,
    pageSize,
    total: Number(count.rows[0]?.n ?? 0),
  };
}
