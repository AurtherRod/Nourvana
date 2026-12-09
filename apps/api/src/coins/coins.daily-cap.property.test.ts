/**
 * Property test for the Coin_Engine daily cap (Requirement 5.4).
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
const SCHEMA = `dc_${randomBytes(6).toString('hex')}`;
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

const DAY1 = Date.UTC(2024, 0, 10, 0, 0, 0);
const DAY2 = Date.UTC(2024, 0, 11, 0, 0, 0);

const stepsArb = fc.array(fc.integer({ min: 0, max: 400 }), { maxLength: 20 });

describeDb('coin engine daily cap property', () => {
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

  /** Inserts accepted records on one UTC day, processes each, returns the coins awarded per record. */
  async function runDay(userId: string, dayStart: number, steps: number[]): Promise<number[]> {
    const awarded: number[] = [];
    for (let i = 0; i < steps.length; i++) {
      const start = new Date(dayStart + i * 60_000);
      const end = new Date(start.getTime() + 30_000);
      const ins = await pool.query(
        `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
         VALUES ($1, 'dev', $2, $3, $4, 'healthkit', 'accepted') RETURNING id`,
        [userId, start, end, steps[i]],
      );
      const r = await withTransaction(db, (tx) => processStepRecord(tx, ins.rows[0].id as string));
      expect(r.outcome).toBe('awarded');
      awarded.push(r.coins);
    }
    return awarded;
  }

  // Feature: steps-rewards-app, Property 4: Daily cap is never exceeded
  it('Property 4: Coins awarded in one UTC day never exceed the Daily_Cap, and a new day starts from zero', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 10 }), // daily_cap, includes 0
        fc.integer({ min: 1, max: 50 }), // earning_rate
        stepsArb,
        stepsArb,
        async (cap, rate, day1Steps, day2Steps) => {
          await pool.query('UPDATE system_config SET daily_cap = $1, earning_rate = $2 WHERE id = 1', [cap, rate]);
          const res = await app.inject({
            method: 'POST',
            url: '/auth/register',
            payload: { email: `prop4_${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
          });
          const userId = res.json().user.id as string;

          for (const [dayStart, steps] of [
            [DAY1, day1Steps],
            [DAY2, day2Steps],
          ] as const) {
            const awarded = await runDay(userId, dayStart, steps);
            const sum = awarded.reduce((a, b) => a + b, 0);
            const total = steps.reduce((a, b) => a + b, 0);
            expect(sum).toBeLessThanOrEqual(cap);
            // Each day counts from zero: its total depends only on that day's steps.
            expect(sum).toBe(Math.min(cap, Math.floor(total / rate)));
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 300_000);
});
