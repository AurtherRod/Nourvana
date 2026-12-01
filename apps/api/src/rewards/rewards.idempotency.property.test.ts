/**
 * Property test for redemption idempotency (Requirement 7.8).
 * Uses a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes } from 'node:crypto';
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
const SCHEMA = `ri_${randomBytes(6).toString('hex')}`;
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

describeDb('redemption idempotency property', () => {
  let pool: pg.Pool;
  let db: Db;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;

  async function newUser(): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `idem${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
    });
    return res.json().user.id as string;
  }

  async function newReward(price: number, stock: number): Promise<string> {
    const { rows } = await pool.query(
      `INSERT INTO rewards (title, coin_price, stock) VALUES ('R', $1, $2) RETURNING id`,
      [price, stock],
    );
    return rows[0].id as string;
  }

  async function snapshot(userId: string, rewardId: string) {
    const [bal, stock, tx, red] = await Promise.all([
      pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]),
      pool.query('SELECT stock FROM rewards WHERE id = $1', [rewardId]),
      pool.query('SELECT count(*)::int AS c FROM transactions WHERE user_id = $1', [userId]),
      pool.query('SELECT count(*)::int AS c FROM redemptions WHERE user_id = $1', [userId]),
    ]);
    return {
      balance: bal.rows[0].balance as number,
      stock: stock.rows[0].stock as number,
      transactions: tx.rows[0].c as number,
      redemptions: red.rows[0].c as number,
    };
  }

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
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  // Feature: steps-rewards-app, Property 12: Redemption idempotency key prevents duplicate effects
  // **Validates: Requirements 7.8**
  it('repeating a key (sequentially or concurrently) returns the original Redemption with no further effects', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 50 }), // price
        fc.integer({ min: 0, max: 50 }), // extra balance
        fc.integer({ min: 2, max: 10 }), // stock
        fc.integer({ min: 1, max: 5 }), // repeats after the first call
        fc.boolean(), // concurrent repeats
        fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0),
        async (price, extra, stock, repeats, concurrent, key) => {
          const userId = await newUser();
          const rewardId = await newReward(price, stock);
          await recordTransaction(db, { userId, amount: price + extra, type: 'earn' });

          const first = await redeemReward(db, userId, rewardId, key);
          expect(first.duplicate).toBe(false);
          const after = await snapshot(userId, rewardId);
          expect(after).toEqual({
            balance: extra,
            stock: stock - 1,
            transactions: 2,
            redemptions: 1,
          });

          const calls = () => redeemReward(db, userId, rewardId, key);
          let results;
          if (concurrent) {
            results = await Promise.all(Array.from({ length: repeats }, calls));
          } else {
            results = [];
            for (let i = 0; i < repeats; i += 1) results.push(await calls());
          }

          for (const r of results) {
            expect(r.duplicate).toBe(true);
            expect(r.redemption).toEqual(first.redemption);
          }
          expect(await snapshot(userId, rewardId)).toEqual(after);
        },
      ),
      { numRuns: 100 },
    );
  }, 180_000);

  // Feature: steps-rewards-app, Property 12: Redemption idempotency key prevents duplicate effects
  // **Validates: Requirements 7.8**
  it('concurrent first-time calls with one key produce exactly one Redemption and one winner', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 2, max: 6 }),
        async (price, parallel) => {
          const userId = await newUser();
          const rewardId = await newReward(price, 20);
          await recordTransaction(db, { userId, amount: price * 2, type: 'earn' });
          const key = `k-${randomBytes(4).toString('hex')}`;

          const results = await Promise.all(
            Array.from({ length: parallel }, () => redeemReward(db, userId, rewardId, key)),
          );

          expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
          expect(new Set(results.map((r) => r.redemption.id)).size).toBe(1);
          expect(await snapshot(userId, rewardId)).toEqual({
            balance: price,
            stock: 19,
            transactions: 2,
            redemptions: 1,
          });
        },
      ),
      { numRuns: 100 },
    );
  }, 180_000);
});
