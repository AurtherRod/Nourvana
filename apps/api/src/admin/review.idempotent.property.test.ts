/**
 * Property 21: Review decisions on a Step_Record are idempotent.
 * Skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { signAccessToken } from '../auth/tokens.js';
import type { Db } from '../db.js';
import { InMemoryRateLimiter } from '../rate-limit.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `pf_${randomBytes(6).toString('hex')}`;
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

describeDb('review decision idempotency property', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let headers: Record<string, string>;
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
    app = buildApp({
      db: pool as unknown as Db,
      nodeEnv: 'test',
      logSink: () => undefined,
      rateLimiter: new InMemoryRateLimiter(),
      // The property runs hundreds of admin calls as one admin; lift the 120/min cap (27.3).
      adminRateLimit: { limit: 1_000_000, windowMs: 60_000 },
      auth: { db: pool as unknown as Db, jwtSecret: SECRET },
    }).app;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ('support-p21@example.com', 'Support', 'support', 'active', 'HASH', true) RETURNING id`,
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
    const token = await signAccessToken(SECRET, { userId: rows[0]!.id, scope: 'admin' });
    headers = { authorization: `Bearer ${token}` };
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  async function setup(steps: number) {
    n += 1;
    const u = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, 'user', 'active', 'HASH', true) RETURNING id`,
      [`p21-${n}@example.com`, `User ${n}`],
    );
    const userId = u.rows[0]!.id;
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [userId]);
    const r = await pool.query<{ id: string }>(
      `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status, reason_code)
       VALUES ($1, 'dev', '2024-03-05T10:00:00Z', '2024-03-05T11:00:00Z', $2, 'pedometer', 'flagged', 'RATE')
       RETURNING id`,
      [userId, steps],
    );
    return { userId, id: r.rows[0]!.id };
  }

  async function snapshot(userId: string, id: string) {
    const rec = await pool.query(
      `SELECT status, reviewed, review_decision, review_reason, reviewed_by, reviewed_at FROM step_records WHERE id = $1`,
      [id],
    );
    const wallet = await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [userId]);
    const awards = await pool.query(`SELECT count(*)::int AS n, coalesce(sum(coins),0)::int AS coins FROM coin_awards WHERE step_record_id = $1`, [id]);
    const aud = await pool.query(`SELECT count(*)::int AS n FROM audit_entries WHERE target_id = $1`, [id]);
    return { rec: rec.rows[0], balance: wallet.rows[0].balance, awards: awards.rows[0], audits: aud.rows[0].n };
  }

  // Feature: steps-rewards-app, Property 21: Review decisions on a Step_Record are idempotent
  it('repeating the same decision leaves status, coins and audit unchanged', async () => {
    const reasonArb = fc.stringMatching(/^[A-Za-z0-9]{5,60}$/);
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('approve', 'reject'),
        fc.integer({ min: 1000, max: 20000 }),
        reasonArb,
        fc.array(reasonArb, { minLength: 1, maxLength: 3 }),
        async (decision, steps, firstReason, repeatReasons) => {
          const { userId, id } = await setup(steps);
          const url = `/admin/review-queue/step-records/${id}/decision`;
          const first = await app.inject({ method: 'POST', url, headers, payload: { decision, reason: firstReason } });
          expect(first.statusCode).toBe(200);
          const after1 = await snapshot(userId, id);
          expect(after1.audits).toBe(1);
          for (const reason of repeatReasons) {
            const again = await app.inject({ method: 'POST', url, headers, payload: { decision, reason } });
            expect(again.statusCode).toBe(200);
            expect(again.json().decision).toBe(decision === 'approve' ? 'approved' : 'rejected');
            expect(again.json().coins).toBe(0);
          }
          expect(await snapshot(userId, id)).toEqual(after1);
        },
      ),
      { numRuns: 100 },
    );
  }, 300_000);
});
