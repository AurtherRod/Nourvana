/**
 * Integration tests for admin user edit, status and role management
 * (Requirements 14.7, 14.8, 17.1-17.7, 17.10, 17.11). Skipped when DATABASE_URL is unset or unreachable.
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

describeDb('admin user management', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  const notices: Array<[string, string]> = [];
  const notifier: Notifier = {
    coinsEarned: async () => {},
    dailyCapReached: async () => {},
    userStatusChanged: async (id, status) => {
      notices.push([id, status]);
    },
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

  async function mkUser(role = 'user', status = 'active') {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, $4, 'HASH', true) RETURNING id`,
      [`m${n}@example.com`, `User ${n}`, role, status],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
    return rows[0]!.id;
  }
  async function actor(role: string) {
    const id = await mkUser(role);
    const token = await signAccessToken(SECRET, { userId: id, scope: 'admin' });
    return { id, headers: { authorization: `Bearer ${token}` } };
  }
  const send = (method: 'PATCH' | 'POST' | 'PUT', url: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method, url, headers, payload: payload as object });
  const audits = async (target: string, type: string) =>
    (await pool.query(`SELECT * FROM audit_entries WHERE target_id = $1 AND action_type = $2`, [target, type])).rows;
  const REASON = 'Support case 1234';

  it('edits profile with audit before/after, rejects bad name and duplicate email (case-insensitive)', async () => {
    const a = await actor('admin');
    const target = await mkUser();
    const other = await pool.query<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [await mkUser()]);
    const res = await send('PATCH', `/admin/users/${target}`, a.headers, { displayName: 'New Name', email: 'fresh@example.com' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ displayName: 'New Name', email: 'fresh@example.com' });
    const [entry] = await audits(target, 'user_profile_edit');
    expect(entry.admin_id).toBe(a.id);
    expect(entry.before_value.displayName).toMatch(/^User/);
    expect(entry.after_value).toEqual({ displayName: 'New Name', email: 'fresh@example.com' });
    expect((await send('PATCH', `/admin/users/${target}`, a.headers, { displayName: '' })).statusCode).toBe(400);
    expect((await send('PATCH', `/admin/users/${target}`, a.headers, { displayName: 'x'.repeat(51) })).statusCode).toBe(400);
    const dup = await send('PATCH', `/admin/users/${target}`, a.headers, { email: other.rows[0]!.email.toUpperCase() });
    expect(dup.statusCode).toBe(409);
    const support = await actor('support');
    expect((await send('PATCH', `/admin/users/${target}`, support.headers, { displayName: 'Z' })).statusCode).toBe(403);
  });

  it('suspends, unsuspends, bans (revoking tokens) and notifies; unban is Super_Admin only', async () => {
    const a = await actor('admin');
    const sa = await actor('super_admin');
    const target = await mkUser();
    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
      [target, randomBytes(8).toString('hex')],
    );
    const url = `/admin/users/${target}/status`;
    expect((await send('POST', url, a.headers, { action: 'suspend' })).statusCode).toBe(400);
    expect((await send('POST', url, a.headers, { action: 'suspend', reason: 'bad' })).statusCode).toBe(400);
    expect((await send('POST', url, a.headers, { action: 'suspend', reason: REASON })).json().status).toBe('suspended');
    expect((await send('POST', url, a.headers, { action: 'unsuspend', reason: REASON })).json().status).toBe('active');
    expect((await send('POST', url, a.headers, { action: 'ban', reason: REASON })).json().status).toBe('banned');
    const live = await pool.query(`SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`, [target]);
    expect(live.rows).toHaveLength(0);
    expect((await send('POST', url, a.headers, { action: 'unban', reason: REASON })).statusCode).toBe(403);
    expect((await send('POST', url, sa.headers, { action: 'unban', reason: REASON })).json().status).toBe('active');
    for (const t of ['user_suspend', 'user_unsuspend', 'user_ban', 'user_unban']) {
      expect(await audits(target, t)).toHaveLength(1);
    }
    expect(notices.filter(([id]) => id === target).map(([, s]) => s)).toEqual(['suspended', 'active', 'banned', 'active']);
  });

  it('forbids self status and role changes', async () => {
    const sa = await actor('super_admin');
    expect((await send('POST', `/admin/users/${sa.id}/status`, sa.headers, { action: 'suspend', reason: REASON })).statusCode).toBe(403);
    expect((await send('PUT', `/admin/users/${sa.id}/role`, sa.headers, { role: 'user', reason: REASON })).statusCode).toBe(403);
  });

  it('assigns and removes roles (Super_Admin only), revoking tokens on removal', async () => {
    const sa = await actor('super_admin');
    const a = await actor('admin');
    const target = await mkUser();
    const url = `/admin/users/${target}/role`;
    expect((await send('PUT', url, a.headers, { role: 'admin', reason: REASON })).statusCode).toBe(403);
    expect((await send('PUT', url, sa.headers, { role: 'admin', reason: REASON })).json().role).toBe('admin');
    expect(await audits(target, 'role_assign')).toHaveLength(1);
    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
      [target, randomBytes(8).toString('hex')],
    );
    expect((await send('PUT', url, sa.headers, { role: 'user', reason: REASON })).json().role).toBe('user');
    expect(await audits(target, 'role_remove')).toHaveLength(1);
    const live = await pool.query(`SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`, [target]);
    expect(live.rows).toHaveLength(0);
  });

  it('never leaves zero Super_Admins when two demote each other concurrently', async () => {
    await pool.query(`UPDATE users SET role = 'user' WHERE role = 'super_admin'`);
    const x = await actor('super_admin');
    const y = await actor('super_admin');
    const results = await Promise.all([
      send('PUT', `/admin/users/${y.id}/role`, x.headers, { role: 'admin', reason: REASON }),
      send('PUT', `/admin/users/${x.id}/role`, y.headers, { role: 'admin', reason: REASON }),
    ]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).not.toEqual([200, 200]);
    const { rows } = await pool.query(`SELECT count(*)::int AS c FROM users WHERE role = 'super_admin'`);
    expect(rows[0].c).toBe(1);
  });
});
