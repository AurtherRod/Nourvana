/**
 * Property test for Coin_Engine award idempotency (Requirement 5.7).
 * Runs against a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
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
import { createCoinEngine, type CoinEngine } from './engine.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `ci_${randomBytes(6).toString('hex')}`;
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

describeDb('coin engine idempotency property', () => {
  let pool: pg.Pool;
  let db: Db;
  let app: ReturnType<typeof buildApp>['app'];
  let engine: CoinEngine;
  let n = 0;

  async function newUser(): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `idem${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
    });
    return res.json().user.id as string;
  }

  /** Inserts accepted Step_Records (1 per spec, `dayOffset` UTC days after a fixed base). */
  async function insertRecords(userId: string, specs: { steps: number; dayOffset: number }[]): Promise<string[]> {
    const ids: string[] = [];
    for (const [i, s] of specs.entries()) {
      const start = new Date(Date.UTC(2024, 0, 1 + s.dayOffset, 8, i, 0));
      const end = new Date(start.getTime() + 30_000);
      const { rows } = await pool.query(
        `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
         VALUES ($1, 'dev', $2, $3, $4, 'test', 'accepted') RETURNING id`,
        [userId, start, end, s.steps],
      );
      ids.push(rows[0].id as string);
    }
    return ids;
  }

  async function snapshot(userId: string) {
    const bal = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
    const tx = await pool.query(
      `SELECT COUNT(*)::int AS c, COALESCE(SUM(amount),0)::int AS s FROM transactions WHERE user_id = $1`,
      [userId],
    );
    const aw = await pool.query(
      `SELECT COUNT(*)::int AS c, COALESCE(SUM(coins),0)::int AS s FROM coin_awards WHERE user_id = $1`,
      [userId],
    );
    const ctr = await pool.query(
      `SELECT day::text AS day, remainder_steps, coins_earned FROM user_daily_counters
        WHERE user_id = $1 ORDER BY day`,
      [userId],
    );
    return {
      balance: bal.rows[0].balance as number,
      txCount: tx.rows[0].c as number,
      txSum: tx.rows[0].s as number,
      awardCount: aw.rows[0].c as number,
      awardSum: aw.rows[0].s as number,
      counters: ctr.rows,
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
    engine = createCoinEngine(db);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  // Feature: steps-rewards-app, Property 5: Coin award is idempotent per Step_Record
  // **Validates: Requirements 5.7**
  it('processing a Step_Record repeatedly (sequential and concurrent) equals processing it once', async () => {
    const spec = fc.record({ steps: fc.integer({ min: 0, max: 6000 }), dayOffset: fc.integer({ min: 0, max: 2 }) });
    await fc.assert(
      fc.asyncProperty(
        fc.array(spec, { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 2, max: 4 }),
        async (specs, repeats) => {
          // Reference: each record processed exactly once.
          const once = await newUser();
          for (const id of await insertRecords(once, specs)) await engine.processStepRecord(id);
          const expected = await snapshot(once);

          // Sequential repeats.
          const seq = await newUser();
          const seqIds = await insertRecords(seq, specs);
          for (const id of seqIds) {
            for (let i = 0; i < repeats; i += 1) await engine.processStepRecord(id);
          }
          expect(await snapshot(seq)).toEqual(expected);

          // Concurrent repeats of each record (records stay in order: remainder carry-forward
          // makes the split across different records of one day order-dependent by design).
          const conc = await newUser();
          const concIds = await insertRecords(conc, specs);
          for (const id of concIds) {
            await Promise.all(Array.from({ length: repeats }, () => engine.processStepRecord(id)));
          }
          expect(await snapshot(conc)).toEqual(expected);

          // Re-processing after the fact changes nothing.
          await Promise.all(concIds.map((id) => engine.processStepRecord(id)));
          expect(await snapshot(conc)).toEqual(expected);

          // Exactly one award per record, and balance equals total awarded Coins.
          expect(expected.awardCount).toBe(specs.length);
          expect(expected.balance).toBe(expected.awardSum);
        },
      ),
      { numRuns: 100 },
    );
  }, 300_000);
});
