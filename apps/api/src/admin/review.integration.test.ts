/**
 * Integration tests for the Review_Queue (Requirements 18.1-18.8).
 * Skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { signAccessToken } from '../auth/tokens.js';
import type { Db } from '../db.js';
import type { Notifier } from '../notifications/types.js';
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

describeDb('admin review queue', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  const earned: Array<[string, number]> = [];
  const notifier: Notifier = {
    coinsEarned: async (id, coins) => {
      earned.push([id, coins]);
    },
    dailyCapReached: async () => {},
  };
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
    app = buildApp({
      db: pool as unknown as Db,
      nodeEnv: 'test',
      logSink: () => undefined,
      rateLimiter: new InMemoryRateLimiter(),
      notifier,
      auth: { db: pool as unknown as Db, jwtSecret: SECRET },
    }).app;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  async function mkUser(role = 'user') {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, 'active', 'HASH', true) RETURNING id`,
      [`r${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
    return rows[0]!.id;
  }
  async function actor(role: string) {
    const id = await mkUser(role);
    const token = await signAccessToken(SECRET, { userId: id, scope: 'admin' });
    return { id, headers: { authorization: `Bearer ${token}` } };
  }
  async function flagged(userId: string, start: string, steps = 3000, status = 'flagged') {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status, reason_code)
       VALUES ($1, 'dev', $2::timestamptz, $2::timestamptz + interval '1 hour', $3, 'pedometer', $4, 'RATE')
       RETURNING id`,
      [userId, start, steps, status],
    );
    return rows[0]!.id;
  }
  const post = (url: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: 'POST', url, headers, payload: payload as object });
  const audits = async (target: string) =>
    (await pool.query(`SELECT * FROM audit_entries WHERE target_id = $1`, [target])).rows;
  const REASON = 'Reviewed manually ok';

  it('lists pending flagged records and automatic suspensions oldest first, paginated, Support+', async () => {
    const support = await actor('support');
    const u = await mkUser();
    const a = await flagged(u, '2024-01-01T10:00:00Z');
    const b = await flagged(u, '2024-01-01T12:00:00Z');
    await pool.query(`UPDATE step_records SET created_at = now() - interval '3 day' WHERE id = $1`, [a]);
    await pool.query(`UPDATE step_records SET created_at = now() - interval '1 day' WHERE id = $1`, [b]);
    const u2 = await mkUser();
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO suspensions (user_id, source, reason, created_at)
       VALUES ($1, 'automatic', 'FLAG_COUNT', now() - interval '2 day') RETURNING id`,
      [u2],
    );
    const res = await app.inject({ method: 'GET', url: '/admin/review-queue?pageSize=100', headers: support.headers });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const ids = body.items.map((i: { id: string }) => i.id);
    expect(ids).toEqual([a, rows[0]!.id, b]);
    expect(body.items[1].kind).toBe('suspension');
    const page2 = await app.inject({ method: 'GET', url: '/admin/review-queue?pageSize=1&page=2', headers: support.headers });
    expect(page2.json().items.map((i: { id: string }) => i.id)).toEqual([rows[0]!.id]);
    expect(page2.json().total).toBe(3);
    const user = await actor('user');
    expect((await app.inject({ method: 'GET', url: '/admin/review-queue', headers: user.headers })).statusCode).toBe(403);
  });

  it('approves using the record own UTC day, awards once, audits once, repeat is idempotent', async () => {
    const support = await actor('support');
    const u = await mkUser();
    const id = await flagged(u, '2024-03-05T23:30:00Z', 5000);
    const url = `/admin/review-queue/step-records/${id}/decision`;
    expect((await post(url, support.headers, { decision: 'approve' })).statusCode).toBe(400);
    expect((await post(url, support.headers, { decision: 'approve', reason: 'bad' })).statusCode).toBe(400);
    const res = await post(url, support.headers, { decision: 'approve', reason: REASON });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ decision: 'approved', coins: 5 });
    const award = await pool.query(`SELECT award_day::text AS d, coins FROM coin_awards WHERE step_record_id = $1`, [id]);
    expect(award.rows[0]).toMatchObject({ d: '2024-03-05', coins: 5 });
    const counter = await pool.query(`SELECT day::text AS d FROM user_daily_counters WHERE user_id = $1`, [u]);
    expect(counter.rows.map((r) => r.d)).toEqual(['2024-03-05']);
    expect((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [u])).rows[0].balance).toBe(5);
    expect(earned).toContainEqual([u, 5]);
    const again = await post(url, support.headers, { decision: 'approve', reason: 'Another reason here' });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ decision: 'approved', coins: 0 });
    // A conflicting later decision returns the existing one.
    expect((await post(url, support.headers, { decision: 'reject', reason: REASON })).json().decision).toBe('approved');
    expect((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [u])).rows[0].balance).toBe(5);
    expect(await audits(id)).toHaveLength(1);
    expect((await audits(id))[0].action_type).toBe('step_record_approve');
    const queue = await app.inject({ method: 'GET', url: '/admin/review-queue?pageSize=100', headers: support.headers });
    expect(queue.json().items.map((i: { id: string }) => i.id)).not.toContain(id);
  });

  it('rejects without awarding coins and audits once', async () => {
    const support = await actor('support');
    const u = await mkUser();
    const id = await flagged(u, '2024-03-06T10:00:00Z', 5000);
    const url = `/admin/review-queue/step-records/${id}/decision`;
    expect((await post(url, support.headers, { decision: 'reject', reason: REASON })).json()).toMatchObject({
      decision: 'rejected',
      coins: 0,
    });
    await post(url, support.headers, { decision: 'reject', reason: REASON });
    expect((await pool.query(`SELECT 1 FROM coin_awards WHERE step_record_id = $1`, [id])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [u])).rows[0].balance).toBe(0);
    expect(await audits(id)).toHaveLength(1);
  });

  it('returns 409 for non-flagged records with no change and no audit; 404 for unknown', async () => {
    const support = await actor('support');
    const u = await mkUser();
    const id = await flagged(u, '2024-03-07T10:00:00Z', 5000, 'rejected');
    const res = await post(`/admin/review-queue/step-records/${id}/decision`, support.headers, {
      decision: 'approve',
      reason: REASON,
    });
    expect(res.statusCode).toBe(409);
    const row = await pool.query(`SELECT review_decision, reviewed FROM step_records WHERE id = $1`, [id]);
    expect(row.rows[0]).toEqual({ review_decision: null, reviewed: false });
    expect(await audits(id)).toHaveLength(0);
    const missing = await post(
      '/admin/review-queue/step-records/00000000-0000-4000-8000-000000000000/decision',
      support.headers,
      { decision: 'approve', reason: REASON },
    );
    expect(missing.statusCode).toBe(404);
  });

  it('lifts or confirms a suspension (Admin+), idempotently, with audit', async () => {
    const support = await actor('support');
    const admin = await actor('admin');
    const u = await mkUser();
    const s = await pool.query<{ id: string }>(
      `INSERT INTO suspensions (user_id, source, reason) VALUES ($1, 'automatic', 'FLAG_COUNT') RETURNING id`,
      [u],
    );
    const url = `/admin/review-queue/suspensions/${s.rows[0]!.id}/decision`;
    expect((await post(url, support.headers, { decision: 'lift', reason: REASON })).statusCode).toBe(403);
    expect((await post(url, admin.headers, { decision: 'lift' })).statusCode).toBe(400);
    expect((await post(url, admin.headers, { decision: 'lift', reason: REASON })).json().status).toBe('lifted');
    expect((await post(url, admin.headers, { decision: 'lift', reason: REASON })).statusCode).toBe(200);
    expect((await post(url, admin.headers, { decision: 'confirm', reason: REASON })).statusCode).toBe(409);
    expect(await audits(s.rows[0]!.id)).toHaveLength(1);
    // Lifted: earning restored for a flagged-approved record.
    const rec = await flagged(u, '2024-03-08T10:00:00Z', 2000);
    const ok = await post(`/admin/review-queue/step-records/${rec}/decision`, support.headers, {
      decision: 'approve',
      reason: REASON,
    });
    expect(ok.json().coins).toBe(2);

    const u2 = await mkUser();
    const s2 = await pool.query<{ id: string }>(
      `INSERT INTO suspensions (user_id, source, reason) VALUES ($1, 'automatic', 'FLAG_COUNT') RETURNING id`,
      [u2],
    );
    const url2 = `/admin/review-queue/suspensions/${s2.rows[0]!.id}/decision`;
    expect((await post(url2, admin.headers, { decision: 'confirm', reason: REASON })).json().status).toBe('confirmed');
    expect((await pool.query(`SELECT user_status FROM users WHERE id = $1`, [u2])).rows[0].user_status).toBe('suspended');
    expect((await audits(s2.rows[0]!.id))[0].action_type).toBe('suspension_confirm');
  });
});
