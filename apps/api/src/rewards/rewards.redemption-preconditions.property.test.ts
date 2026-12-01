/**
 * Property test for redemption preconditions.
 * Runs in a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { redeemReward } from './service.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `rp_${randomBytes(6).toString('hex')}`;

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

describeDb('redemption preconditions (property)', () => {
  let pool: pg.Pool;
  let db: Db;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    await admin.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
    db = pool as unknown as Db;
  });

  afterAll(async () => {
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  const state = async (userId: string, rewardId: string) => {
    const w = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
    const r = await pool.query('SELECT stock FROM rewards WHERE id = $1', [rewardId]);
    const t = await pool.query('SELECT count(*)::int AS n FROM transactions WHERE user_id = $1', [userId]);
    const d = await pool.query('SELECT count(*)::int AS n FROM redemptions WHERE user_id = $1', [userId]);
    return {
      balance: w.rows[0].balance as number,
      stock: r.rows[0].stock as number,
      txns: t.rows[0].n as number,
      redemptions: d.rows[0].n as number,
    };
  };

  // Feature: steps-rewards-app, Property 10: Redemption succeeds only when Reward is active, in stock, and affordable
  // **Validates: Requirements 7.2, 7.3, 7.4, 7.5**
  it('succeeds iff active, stock > 0 and balance >= price; otherwise nothing changes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: 0, max: 150 }),
        async (active, stock, price, balance) => {
          const u = await pool.query(`INSERT INTO users (role) VALUES ('user') RETURNING id`);
          const userId = u.rows[0].id as string;
          await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [userId, balance]);
          const r = await pool.query(
            `INSERT INTO rewards (title, coin_price, stock, active) VALUES ('r', $1, $2, $3) RETURNING id`,
            [price, stock, active],
          );
          const rewardId = r.rows[0].id as string;

          const before = await state(userId, rewardId);
          const shouldSucceed = active && stock > 0 && balance >= price;
          const outcome = await redeemReward(db, userId, rewardId, randomUUID()).then(
            (v) => v,
            (e) => e as unknown,
          );
          const after = await state(userId, rewardId);

          if (shouldSucceed) {
            expect(outcome).toMatchObject({ duplicate: false });
            expect(after.stock).toBe(before.stock - 1);
            expect(after.balance).toBe(before.balance - price);
            expect(after.redemptions).toBe(before.redemptions + 1);
          } else {
            expect(outcome).toBeInstanceOf(AppError);
            expect((outcome as AppError).statusCode ?? 409).toBe(409);
            expect(after).toEqual(before);
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
