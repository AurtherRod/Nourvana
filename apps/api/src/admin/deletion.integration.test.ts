/**
 * Integration tests for Super_Admin user deletion (Requirements 26.1-26.4, 26.6).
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

describeDb('admin user deletion', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;
  const REASON = 'Privacy request 4321';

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
    const email = `del${n}@example.com`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, 'HASH', true) RETURNING id`,
      [email, `Name ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 5)`, [rows[0]!.id]);
    return { id: rows[0]!.id, email };
  }
  async function actor(role: string) {
    const u = await mkUser(role);
    const token = await signAccessToken(SECRET, { userId: u.id, scope: 'admin' });
    return { ...u, headers: { authorization: `Bearer ${token}` } };
  }
  const del = (id: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: 'POST', url: `/admin/users/${id}/delete`, headers, payload: payload as object });

  it('anonymizes the user, keeps Ledger rows, revokes tokens, deletes devices, audits without PII', async () => {
    const sa = await actor('super_admin');
    const t = await mkUser();
    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
      [t.id, randomBytes(8).toString('hex')],
    );
    await pool.query(`INSERT INTO device_tokens (user_id, device_id, token, platform) VALUES ($1,'d1','tok-x','ios')`, [t.id]);
    await pool.query(`INSERT INTO transactions (user_id, amount, type) VALUES ($1, 5, 'earn')`, [t.id]);

    const res = await del(t.id, sa.headers, { confirmEmail: t.email.toUpperCase(), reason: REASON });
    expect(res.statusCode).toBe(200);

    const u = (await pool.query(`SELECT email, display_name, password_hash, deleted_at FROM users WHERE id = $1`, [t.id])).rows[0];
    expect(u.email).toBeNull();
    expect(u.display_name).toBeNull();
    expect(u.password_hash).toBeNull();
    expect(u.deleted_at).not.toBeNull();
    expect((await pool.query(`SELECT 1 FROM transactions WHERE user_id = $1`, [t.id])).rows).toHaveLength(1);
    expect((await pool.query(`SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`, [t.id])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT 1 FROM device_tokens WHERE user_id = $1`, [t.id])).rows).toHaveLength(0);

    const entries = (await pool.query(`SELECT * FROM audit_entries WHERE target_id = $1 AND action_type = 'user_delete'`, [t.id])).rows;
    expect(entries).toHaveLength(1);
    expect(entries[0].admin_id).toBe(sa.id);
    expect(entries[0].reason).toBe(REASON);
    const dump = JSON.stringify(entries[0]);
    expect(dump).not.toContain(t.email);
    expect(dump).not.toContain('Name ');

    // Already deleted: 404.
    expect((await del(t.id, sa.headers, { confirmEmail: t.email, reason: REASON })).statusCode).toBe(404);
  });

  it('rejects admin-role targets with 409 and leaves them untouched', async () => {
    const sa = await actor('super_admin');
    for (const role of ['support', 'admin', 'super_admin']) {
      const t = await mkUser(role);
      expect((await del(t.id, sa.headers, { confirmEmail: t.email, reason: REASON })).statusCode).toBe(409);
      const row = (await pool.query(`SELECT email, deleted_at FROM users WHERE id = $1`, [t.id])).rows[0];
      expect(row.email).toBe(t.email);
      expect(row.deleted_at).toBeNull();
    }
  });

  it('requires Super_Admin, a valid reason, a matching email, and an existing user', async () => {
    const sa = await actor('super_admin');
    const admin = await actor('admin');
    const t = await mkUser();
    expect((await del(t.id, admin.headers, { confirmEmail: t.email, reason: REASON })).statusCode).toBe(403);
    expect((await del(t.id, sa.headers, { confirmEmail: t.email })).statusCode).toBe(400);
    expect((await del(t.id, sa.headers, { confirmEmail: t.email, reason: 'bad' })).statusCode).toBe(400);
    expect((await del(t.id, sa.headers, { confirmEmail: 'other@example.com', reason: REASON })).statusCode).toBe(400);
    expect((await del('00000000-0000-4000-8000-000000000000', sa.headers, { confirmEmail: t.email, reason: REASON })).statusCode).toBe(404);
    expect((await pool.query(`SELECT deleted_at FROM users WHERE id = $1`, [t.id])).rows[0].deleted_at).toBeNull();
  });
});
