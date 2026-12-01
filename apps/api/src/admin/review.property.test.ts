/**
 * Property 22: Non-flagged Step_Records cannot be reviewed.
 * Validates: Requirements 18.7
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

describeDb('Property 22: non-flagged step records cannot be reviewed', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;
  let headers: Record<string, string>;
  let userId: string;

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
      auth: { db: pool as unknown as Db, jwtSecret: SECRET },
    }).app;
    const mk = async (role: string, email: string) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
         VALUES ($1, $1, $2, 'active', 'HASH', true) RETURNING id`,
        [email, role],
      );
      await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
      return rows[0]!.id;
    };
    const supportId = await mk('support', 'support@example.com');
    userId = await mk('user', 'owner@example.com');
    const token = await signAccessToken(SECRET, { userId: supportId, scope: 'admin' });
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

  // Feature: steps-rewards-app, Property 22: Non-flagged Step_Records cannot be reviewed
  it('returns 409 with no record change, no audit entry and no award', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('accepted', 'rejected'),
        fc.integer({ min: 1, max: 20000 }),
        fc.constantFrom('approve', 'reject'),
        async (status, steps, decision) => {
          n += 1;
          const { rows } = await pool.query<{ id: string }>(
            `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status, reason_code)
             VALUES ($1, 'dev', '2024-01-01T10:00:00Z'::timestamptz + ($2 || ' hours')::interval,
                     '2024-01-01T11:00:00Z'::timestamptz + ($2 || ' hours')::interval, $3, 'pedometer', $4, 'RATE')
             RETURNING id`,
            [userId, String(n), steps, status],
          );
          const id = rows[0]!.id;
          const snap = async () =>
            (await pool.query(`SELECT * FROM step_records WHERE id = $1`, [id])).rows[0];
          const before = await snap();
          const balanceBefore = (await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [userId])).rows[0].balance;

          const res = await app.inject({
            method: 'POST',
            url: `/admin/review-queue/step-records/${id}/decision`,
            headers,
            payload: { decision, reason: 'Reviewed manually ok' },
          });

          expect(res.statusCode).toBe(409);
          expect(await snap()).toEqual(before);
          expect((await pool.query(`SELECT 1 FROM audit_entries WHERE target_id = $1`, [id])).rows).toHaveLength(0);
          expect((await pool.query(`SELECT 1 FROM coin_awards WHERE step_record_id = $1`, [id])).rows).toHaveLength(0);
          expect((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [userId])).rows[0].balance).toBe(balanceBefore);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});

// Feature: steps-rewards-app, Property 22: Non-flagged Step_Records cannot be reviewed
