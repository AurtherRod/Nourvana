/**
 * Property test for suspended/restricted users earning zero Coins.
 * Runs in a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../db.js';
import { createCoinEngine } from './engine.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `cs_${randomBytes(6).toString('hex')}`;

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

type UserStatus = 'active' | 'suspended' | 'banned';
type SuspensionState = 'none' | 'pending_review' | 'confirmed' | 'lifted';

interface Scenario {
  userStatus: UserStatus;
  suspension: SuspensionState;
  initial: number;
  steps: number[];
}

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  userStatus: fc.constantFrom<UserStatus>('active', 'suspended', 'banned'),
  suspension: fc.constantFrom<SuspensionState>('none', 'pending_review', 'confirmed', 'lifted'),
  initial: fc.integer({ min: 0, max: 100 }),
  // Each record alone is worth 1..4 Coins at the default rate (1000); 3 records stay under the default cap (10).
  steps: fc.array(fc.integer({ min: 1000, max: 4999 }), { minLength: 1, maxLength: 3 }),
});

describeDb('coin engine suspended users (property)', () => {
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
    // Nourvana points replace steps-to-coins; these tests exercise the legacy engine directly.
    await admin.query("UPDATE system_config SET scoring_mode = 'legacy'");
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

  // Feature: steps-rewards-app, Property 6: Suspended or restricted users earn zero Coins
  it('awards 0 Coins and leaves the wallet unchanged when restricted; active users earn', async () => {
    const engine = createCoinEngine(db);
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ userStatus, suspension, initial, steps }) => {
        const { rows } = await pool.query(
          `INSERT INTO users (role, user_status) VALUES ('user', $1) RETURNING id`,
          [userStatus],
        );
        const userId = rows[0].id as string;
        await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [userId, initial]);
        if (suspension !== 'none') {
          await pool.query(
            `INSERT INTO suspensions (user_id, status, source) VALUES ($1, $2, 'admin')`,
            [userId, suspension],
          );
        }
        const restricted = userStatus !== 'active' || suspension === 'pending_review' || suspension === 'confirmed';

        const base = Date.parse('2024-03-01T00:00:00Z');
        let expected = initial;
        for (let i = 0; i < steps.length; i++) {
          const start = new Date(base + i * 3_600_000);
          const end = new Date(start.getTime() + 600_000);
          const rec = await pool.query(
            `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status)
             VALUES ($1, 'dev', $2, $3, $4, 'healthkit', 'accepted') RETURNING id`,
            [userId, start, end, steps[i]],
          );
          const res = await engine.processStepRecord(rec.rows[0].id as string);
          if (restricted) {
            expect(res.coins).toBe(0);
            expect(res.transactionId).toBeNull();
          } else {
            expect(res.coins).toBeGreaterThan(0);
            expected += res.coins;
          }
          const bal = (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId])).rows[0].balance;
          expect(bal).toBe(expected);
        }
        const n = (
          await pool.query(`SELECT count(*)::int AS n FROM transactions WHERE user_id = $1`, [userId])
        ).rows[0].n as number;
        if (restricted) expect(n).toBe(0);
        else expect(n).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  }, 180_000);
});
