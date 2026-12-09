/**
 * Property test for the Coin engine (Requirements 5.1, 5.2, 5.3, 5.8).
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
import { processStepRecord } from './engine.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `cr_${randomBytes(6).toString('hex')}`;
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

const DAY_START = Date.UTC(2024, 0, 15, 0, 0, 0);

describeDb('coin engine earning rate property', () => {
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
    // Nourvana points replace steps-to-coins; these tests exercise the legacy engine directly.
    await admin.query("UPDATE system_config SET scoring_mode = 'legacy'");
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

  // Feature: steps-rewards-app, Property 3: Coin award respects the earning rate and carries remainder forward
  it('Property 3: cumulative Coins equal floor(cumulative accepted steps / Earning_Rate)', async () => {
    await fc.assert(
      fc.asyncProperty(
        // min rate 5 keeps total Coins (<= 45,000 / 5) under the 10,000 Daily_Cap so the cap never clamps.
        fc.integer({ min: 5, max: 2000 }),
        fc.array(fc.integer({ min: 0, max: 3000 }), { minLength: 1, maxLength: 15 }),
        async (rate, stepCounts) => {
          await pool.query('UPDATE system_config SET earning_rate = $1, daily_cap = 10000 WHERE id = 1', [rate]);
          const res = await app.inject({
            method: 'POST',
            url: '/auth/register',
            payload: { email: `prop3_${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
          });
          const userId = res.json().user.id as string;

          let cumSteps = 0;
          let cumCoins = 0;
          for (let i = 0; i < stepCounts.length; i++) {
            const start = new Date(DAY_START + i * 120_000);
            const end = new Date(start.getTime() + 60_000);
            const ins = await pool.query(
              `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
               VALUES ($1, 'dev', $2, $3, $4, 'health', 'accepted') RETURNING id`,
              [userId, start, end, stepCounts[i]],
            );
            const r = await withTransaction(db, (tx) => processStepRecord(tx, ins.rows[0].id as string));
            expect(r.outcome).toBe('awarded');
            cumSteps += stepCounts[i];
            cumCoins += r.coins;
            // Holds after every record, so remainder is never discarded.
            expect(cumCoins).toBe(Math.floor(cumSteps / rate));
          }

          const counter = (
            await pool.query('SELECT remainder_steps, coins_earned FROM user_daily_counters WHERE user_id = $1', [
              userId,
            ])
          ).rows[0];
          expect(counter.coins_earned).toBe(cumCoins);
          expect(counter.remainder_steps).toBe(cumSteps % rate);
          const balance = (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId])).rows[0]
            .balance as number;
          expect(balance).toBe(cumCoins);
        },
      ),
      { numRuns: 100 },
    );
  }, 300_000);
});
