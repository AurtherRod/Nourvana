/**
 * Property test for concurrent Transactions on one Wallet (Requirement 6.6).
 * Uses real concurrent pool connections in a throwaway schema built from apps/api/migrations;
 * skipped when DATABASE_URL is unreachable.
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
import { recordTransaction } from './service.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `lc_${randomBytes(6).toString('hex')}`;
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

describeDb('wallet concurrency property', () => {
  let pool: pg.Pool;
  let db: Db;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;

  async function newUser(): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `conc${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
    });
    return res.json().user.id as string;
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

  // Feature: steps-rewards-app, Property 9: Concurrent Transactions on one Wallet serialize correctly
  // **Validates: Requirements 6.6**
  it('final balance equals prior balance plus the sum of concurrent amounts (no lost update)', async () => {
    const nonZero = fc.integer({ min: -25, max: 25 }).filter((a) => a !== 0);
    await fc.assert(
      fc.asyncProperty(
        fc.array(nonZero, { minLength: 2, maxLength: 6 }),
        fc.integer({ min: 0, max: 30 }),
        async (amounts, extra) => {
          // Prior balance covers every debit, so each Transaction is valid regardless of ordering.
          const prior = amounts.filter((a) => a < 0).reduce((s, a) => s - a, 0) + extra;
          const userId = await newUser();
          if (prior > 0) await recordTransaction(db, { userId, amount: prior, type: 'earn' });

          const results = await Promise.all(
            amounts.map((amount) =>
              recordTransaction(db, { userId, amount, type: amount > 0 ? 'earn' : 'redeem' }),
            ),
          );

          const expected = prior + amounts.reduce((s, a) => s + a, 0);
          const { rows } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
          expect(rows[0].balance).toBe(expected);
          expect(results.every((r) => !r.duplicate)).toBe(true);
          const sum = await pool.query('SELECT COALESCE(SUM(amount),0)::int AS s FROM transactions WHERE user_id = $1', [userId]);
          expect(sum.rows[0].s).toBe(expected);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
