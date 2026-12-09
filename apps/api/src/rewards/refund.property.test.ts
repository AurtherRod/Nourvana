/**
 * Property test for refunding failed Redemptions (Requirements 7.7, 21.3).
 * Runs against a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import type { Db } from '../db.js';
import { recordTransaction } from '../ledger/service.js';
import { failRedemption } from './refund.js';
import { redeemReward } from './service.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `rf_${randomBytes(6).toString('hex')}`;
const SECRET = 'test-secret-test-secret-test-secret-123';

async function reachable(): Promise<boolean> {
  if (!DATABASE_URL) return false;
  const c = new pg.Client({ connectionString: DATABASE_URL });
  try {
    await c.connect();
    await c.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}
const describeDb = (await reachable()) ? describe : describe.skip;

describeDb('redemption refund property', () => {
  let pool: pg.Pool;
  let db: Db;
  let app: ReturnType<typeof buildApp>['app'];
  let userId: string;

  const balanceOf = async (): Promise<number> =>
    (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId])).rows[0].balance as number;
  const stockOf = async (rewardId: string): Promise<number> =>
    (await pool.query('SELECT stock FROM rewards WHERE id = $1', [rewardId])).rows[0].stock as number;
  const refundTxs = async (redemptionId: string) =>
    (
      await pool.query(`SELECT amount, type, user_id FROM transactions WHERE type = 'refund' AND reference = $1`, [
        `redemption:${redemptionId}`,
      ])
    ).rows;
  const statusOf = async (id: string): Promise<string> =>
    (await pool.query('SELECT status FROM redemptions WHERE id = $1', [id])).rows[0].status as string;

  /** Creates a reward and a pending redemption via redeemReward. */
  async function setup(price: number, stock: number, extra: number) {
    const rewardId = (
      await pool.query(`INSERT INTO rewards (title, coin_price, stock, active) VALUES ('R', $1, $2, true) RETURNING id`, [
        price,
        stock,
      ])
    ).rows[0].id as string;
    await recordTransaction(db, { userId, amount: price + extra, type: 'earn', idempotencyKey: randomUUID() });
    const { redemption } = await redeemReward(db, userId, rewardId, randomUUID());
    return { rewardId, redemptionId: redemption.id };
  }

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    // Nourvana points replace steps-to-coins; these tests exercise the legacy engine directly.
    await admin.query("UPDATE system_config SET scoring_mode = 'legacy'");
    await admin.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10, options: `-c search_path=${SCHEMA},public` });
    db = pool as unknown as Db;
    app = buildApp({ db, nodeEnv: 'test', logSink: () => undefined, auth: { db, jwtSecret: SECRET } }).app;
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'refund@example.com', password: 'password123', displayName: 'Tester' },
    });
    userId = res.json().user.id as string;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  // Feature: steps-rewards-app, Property 13: Failing a Redemption fully refunds it
  // **Validates: Requirements 7.7, 21.3**
  it('failing a pending redemption refunds the full price, restores stock by 1, sets refunded; repeats/concurrent calls refund once', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 500 }),
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 1, max: 4 }),
        async (price, stock, extra, attempts) => {
          const { rewardId, redemptionId } = await setup(price, stock, extra);
          const balAfterRedeem = await balanceOf();
          const stockAfterRedeem = await stockOf(rewardId);
          expect(stockAfterRedeem).toBe(stock - 1);

          const results = await Promise.allSettled(
            Array.from({ length: attempts }, () => failRedemption(db, { redemptionId, reason: 'fulfilment failed' })),
          );
          const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
          expect(ok).toHaveLength(1);
          expect(ok[0]!.refundedAmount).toBe(price);
          for (const r of results) {
            if (r.status === 'rejected') expect(r.reason).toMatchObject({ statusCode: 409, code: 'REDEMPTION_NOT_PENDING' });
          }

          expect(await statusOf(redemptionId)).toBe('refunded');
          expect(await stockOf(rewardId)).toBe(stock);
          expect(await balanceOf()).toBe(balAfterRedeem + price);
          const refunds = await refundTxs(redemptionId);
          expect(refunds).toHaveLength(1);
          expect(refunds[0]).toMatchObject({ amount: price, user_id: userId });

          // A later repeat is also rejected with no further change.
          await expect(failRedemption(db, { redemptionId, reason: 'again' })).rejects.toMatchObject({
            code: 'REDEMPTION_NOT_PENDING',
          });
          expect(await balanceOf()).toBe(balAfterRedeem + price);
          expect(await stockOf(rewardId)).toBe(stock);
          expect(await refundTxs(redemptionId)).toHaveLength(1);
        },
      ),
      { numRuns: 100 },
    );
  }, 180_000);

  // Feature: steps-rewards-app, Property 13: Failing a Redemption fully refunds it (non-pending source)
  // **Validates: Requirements 21.3**
  it('failing a non-pending (fulfilled/refunded) redemption yields 409 with no changes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 500 }),
        fc.integer({ min: 1, max: 20 }),
        fc.constantFrom('fulfilled', 'refunded'),
        async (price, stock, status) => {
          const { rewardId, redemptionId } = await setup(price, stock, 0);
          await pool.query(`UPDATE redemptions SET status = $2 WHERE id = $1`, [redemptionId, status]);
          const bal = await balanceOf();
          const stk = await stockOf(rewardId);

          await expect(failRedemption(db, { redemptionId, reason: 'nope' })).rejects.toMatchObject({
            statusCode: 409,
            code: 'REDEMPTION_NOT_PENDING',
          });

          expect(await statusOf(redemptionId)).toBe(status);
          expect(await balanceOf()).toBe(bal);
          expect(await stockOf(rewardId)).toBe(stk);
          expect(await refundTxs(redemptionId)).toHaveLength(0);
        },
      ),
      { numRuns: 100 },
    );
  }, 180_000);
});
