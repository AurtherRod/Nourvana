/**
 * Property test for the Coin_Engine (Requirement 4.10).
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
const SCHEMA = `ca_${randomBytes(6).toString('hex')}`;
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

type Kind = 'accepted' | 'rejected' | 'flagged_unreviewed' | 'flagged_rejected' | 'flagged_approved';

const recordArb = fc.record({
  kind: fc.constantFrom<Kind>('accepted', 'rejected', 'flagged_unreviewed', 'flagged_rejected', 'flagged_approved'),
  steps: fc.integer({ min: 1000, max: 9000 }), // always enough for >= 1 Coin at the default rate if eligible
  dayOffset: fc.integer({ min: 0, max: 400 }),
});

describeDb('coin engine accepted-only property', () => {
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

  // Feature: steps-rewards-app, Property 2: Coins are awarded only for accepted steps
  it('Property 2: non-zero Coins are awarded only for accepted (or review-approved) Step_Records', async () => {
    await fc.assert(
      fc.asyncProperty(recordArb, async ({ kind, steps, dayOffset }) => {
        const res = await app.inject({
          method: 'POST',
          url: '/auth/register',
          payload: { email: `prop2_${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
        });
        const userId = res.json().user.id as string;

        const status = kind === 'accepted' ? 'accepted' : kind === 'rejected' ? 'rejected' : 'flagged';
        const reviewDecision =
          kind === 'flagged_approved' ? 'approved' : kind === 'flagged_rejected' ? 'rejected' : null;
        const reviewed = reviewDecision !== null;
        const start = new Date(Date.UTC(2024, 0, 1) + dayOffset * 86_400_000);
        const end = new Date(start.getTime() + 3_600_000);
        const ins = await pool.query(
          `INSERT INTO step_records
             (user_id, device_id, start_time, end_time, steps, data_source, status, reason_code, reviewed, review_decision)
           VALUES ($1, 'dev', $2, $3, $4, 'health_kit', $5, $6, $7, $8) RETURNING id`,
          [userId, start, end, steps, status, status === 'accepted' ? null : 'TEST_REASON', reviewed, reviewDecision],
        );
        const recordId = ins.rows[0].id as string;

        const result = await withTransaction(db, (tx) => processStepRecord(tx, recordId));

        const balance = (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [userId])).rows[0]
          .balance as number;
        const earns = (
          await pool.query(`SELECT COUNT(*)::int AS c FROM transactions WHERE user_id = $1 AND type = 'earn'`, [userId])
        ).rows[0].c as number;
        const awards = (
          await pool.query('SELECT COUNT(*)::int AS c FROM coin_awards WHERE user_id = $1', [userId])
        ).rows[0].c as number;

        if (status === 'accepted' || kind === 'flagged_approved') {
          expect(result.outcome).toBe('awarded');
          expect(result.coins).toBeGreaterThan(0);
          expect(balance).toBe(result.coins);
        } else {
          expect(result.outcome).toBe('not_eligible');
          expect(result.coins).toBe(0);
          expect(balance).toBe(0);
          expect(earns).toBe(0);
          expect(awards).toBe(0);
        }
      }),
      { numRuns: 100 },
    );
  }, 180_000);
});
