/**
 * Property test for the Ledger (Requirement 6.2).
 * Runs in a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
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
import { withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { appendTransaction } from './service.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `lp_${randomBytes(6).toString('hex')}`;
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

type Entry = { type: 'earn' | 'refund' | 'redeem' | 'adjustment'; amount: number };

const entryArb: fc.Arbitrary<Entry> = fc.oneof(
  fc.record({ type: fc.constantFrom('earn' as const, 'refund' as const), amount: fc.integer({ min: 1, max: 1000 }) }),
  fc.record({ type: fc.constant('redeem' as const), amount: fc.integer({ min: -1000, max: -1 }) }),
  fc.record({
    type: fc.constant('adjustment' as const),
    amount: fc.integer({ min: -1000, max: 1000 }).filter((n) => n !== 0),
  }),
);

describeDb('ledger balance property', () => {
  let pool: pg.Pool;
  let db: Db;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;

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

  // Feature: steps-rewards-app, Property 7: Wallet balance equals the sum of Transactions
  it('Property 7: wallet balance equals the sum of recorded Transaction amounts', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(entryArb, { maxLength: 25 }), async (entries) => {
        const res = await app.inject({
          method: 'POST',
          url: '/auth/register',
          payload: { email: `prop7_${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
        });
        const userId = res.json().user.id as string;

        for (const e of entries) {
          try {
            await withTransaction(db, (tx) => appendTransaction(tx, { userId, ...e }));
          } catch (err) {
            // Overdrafts are rejected and must leave no Transaction behind.
            if (!(err instanceof AppError) || err.code !== 'INSUFFICIENT_BALANCE') throw err;
          }
        }

        const balance = (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId])).rows[0]
          .balance as number;
        const sum = (
          await pool.query('SELECT COALESCE(SUM(amount), 0)::int AS s FROM transactions WHERE user_id = $1', [userId])
        ).rows[0].s as number;
        expect(balance).toBe(sum);
        expect(balance).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
