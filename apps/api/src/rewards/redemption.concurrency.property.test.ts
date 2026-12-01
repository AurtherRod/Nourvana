/**
 * Property test for concurrent redemption of the last unit (Requirement 7.6).
 * Uses real concurrent pool connections in a throwaway schema built from apps/api/migrations;
 * skipped when DATABASE_URL is unreachable.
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
import { redeemReward } from './service.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `rc_${randomBytes(6).toString('hex')}`;
const SECRET = 'test-secret-test-secret-test-secret-123';
const MAX_CONTENDERS = 6;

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

describeDb('last-unit redemption concurrency property', () => {
  let pool: pg.Pool;
  let db: Db;
  let app: ReturnType<typeof buildApp>['app'];
  const userIds: string[] = [];

  const balanceOf = async (userId: string): Promise<number> =>
    (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId])).rows[0].balance as number;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    await admin.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10, options: `-c search_path=${SCHEMA},public` });
    db = pool as unknown as Db;
    app = buildApp({ db, nodeEnv: 'test', logSink: () => undefined, auth: { db, jwtSecret: SECRET } }).app;
    for (let i = 0; i < MAX_CONTENDERS; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: `last${i}@example.com`, password: 'password123', displayName: 'Tester' },
      });
      userIds.push(res.json().user.id as string);
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  // Feature: steps-rewards-app, Property 11: Concurrent redemption of the last unit resolves to exactly one winner
  // **Validates: Requirements 7.6**
  it('exactly one of several concurrent redemptions of a stock-1 reward succeeds', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 2, max: MAX_CONTENDERS }),
        fc.integer({ min: 1, max: 500 }),
        fc.integer({ min: 0, max: 50 }),
        async (contenders, price, extra) => {
          const users = userIds.slice(0, contenders);
          const rewardId = (
            await pool.query(
              `INSERT INTO rewards (title, coin_price, stock, active) VALUES ('Last one', $1, 1, true) RETURNING id`,
              [price],
            )
          ).rows[0].id as string;
          // Every contender can afford the reward, so only stock decides the outcome.
          for (const userId of users) {
            await recordTransaction(db, { userId, amount: price + extra, type: 'earn', idempotencyKey: randomUUID() });
          }
          const before = await Promise.all(users.map(balanceOf));

          const results = await Promise.allSettled(
            users.map((userId) => redeemReward(db, userId, rewardId, randomUUID())),
          );

          const winners = results.flatMap((r, i) => (r.status === 'fulfilled' ? [i] : []));
          expect(winners).toHaveLength(1);
          for (const r of results) {
            if (r.status === 'rejected') {
              expect(r.reason).toMatchObject({ code: 'OUT_OF_STOCK' });
            }
          }

          const stock = (await pool.query('SELECT stock FROM rewards WHERE id = $1', [rewardId])).rows[0].stock;
          expect(stock).toBe(0);

          const after = await Promise.all(users.map(balanceOf));
          users.forEach((_, i) => {
            expect(after[i]).toBe(winners[0] === i ? before[i]! - price : before[i]);
          });

          const reds = await pool.query('SELECT user_id FROM redemptions WHERE reward_id = $1', [rewardId]);
          expect(reds.rows.map((r) => r.user_id)).toEqual([users[winners[0]!]]);
          const redeems = await pool.query(
            `SELECT user_id FROM transactions WHERE type = 'redeem' AND reference = $1`,
            [`reward:${rewardId}`],
          );
          expect(redeems.rows.map((r) => r.user_id)).toEqual([users[winners[0]!]]);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
