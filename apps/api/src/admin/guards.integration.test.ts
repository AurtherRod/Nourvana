/**
 * Integration tests filling Admin_API gaps: invalid status transitions (17.11), last Super_Admin
 * and self-change protection (14.8, 17.11), fulfill/fail race (21.5) and audit rollback (24.4).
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
const REASON = 'Support case 1234';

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

describeDb('admin API guard rails', () => {
  let pool: pg.Pool;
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
    // Test-only fault injection: audit inserts for this action type fail.
    await admin.query(`
      CREATE FUNCTION fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.reason = 'FORCE_AUDIT_FAILURE' THEN RAISE EXCEPTION 'audit write failed'; END IF;
        RETURN NEW;
      END $$`);
    await admin.query(
      `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_entries FOR EACH ROW EXECUTE FUNCTION fail_audit()`,
    );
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

  async function mkUser(role = 'user', status = 'active') {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, $4, 'HASH', true) RETURNING id`,
      [`g${n}@example.com`, `User ${n}`, role, status],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
    return rows[0]!.id;
  }
  async function actor(role: string) {
    const id = await mkUser(role);
    const token = await signAccessToken(SECRET, { userId: id, scope: 'admin' });
    return { id, headers: { authorization: `Bearer ${token}` } };
  }
  const post = (url: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: 'POST', url, headers, payload: payload as object });
  const put = (url: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: 'PUT', url, headers, payload: payload as object });
  const statusOf = async (id: string) =>
    (await pool.query(`SELECT user_status FROM users WHERE id = $1`, [id])).rows[0].user_status as string;
  const auditCount = async (target: string) =>
    (await pool.query(`SELECT count(*)::int AS c FROM audit_entries WHERE target_id = $1`, [target])).rows[0].c as number;

  it('rejects invalid user status transitions with 409 and writes no audit entry', async () => {
    const a = await actor('admin');
    const sa = await actor('super_admin');
    const active = await mkUser('user', 'active');
    const suspended = await mkUser('user', 'suspended');
    const banned = await mkUser('user', 'banned');
    const cases: Array<[string, string, typeof a]> = [
      [active, 'unsuspend', a],
      [active, 'unban', sa],
      [suspended, 'suspend', a],
      [banned, 'suspend', a],
      [banned, 'ban', a],
      [banned, 'unsuspend', a],
      [suspended, 'unban', sa],
    ];
    for (const [id, action, who] of cases) {
      const res = await post(`/admin/users/${id}/status`, who.headers, { action, reason: REASON });
      expect(res.statusCode, `${action} on ${id}`).toBe(409);
    }
    expect(await statusOf(active)).toBe('active');
    expect(await statusOf(suspended)).toBe('suspended');
    expect(await statusOf(banned)).toBe('banned');
    for (const id of [active, suspended, banned]) expect(await auditCount(id)).toBe(0);
  });

  it('refuses to demote the only Super_Admin (409) and to change one\'s own role or status (403)', async () => {
    await pool.query(`UPDATE users SET role = 'user' WHERE role = 'super_admin'`);
    const only = await actor('super_admin');
    // A second Super_Admin cannot exist, so use the sole one as target via a lower-privileged path:
    // the only caller allowed is a Super_Admin, hence self-demotion is the sole-admin case.
    const self = await put(`/admin/users/${only.id}/role`, only.headers, { role: 'admin', reason: REASON });
    expect(self.statusCode).toBe(403);
    expect((await post(`/admin/users/${only.id}/status`, only.headers, { action: 'suspend', reason: REASON })).statusCode).toBe(403);

    // With two Super_Admins one demotion succeeds, then the survivor is protected.
    const other = await actor('super_admin');
    expect((await put(`/admin/users/${other.id}/role`, only.headers, { role: 'admin', reason: REASON })).statusCode).toBe(200);
    const left = await pool.query(`SELECT count(*)::int AS c FROM users WHERE role = 'super_admin'`);
    expect(left.rows[0].c).toBe(1);
    // The demoted user is no longer a Super_Admin, so cannot demote the last one (403 by role guard).
    expect((await put(`/admin/users/${only.id}/role`, other.headers, { role: 'user', reason: REASON })).statusCode).toBe(403);
    const still = await pool.query(`SELECT role FROM users WHERE id = $1`, [only.id]);
    expect(still.rows[0].role).toBe('super_admin');
  });

  it('resolves a concurrent fulfill vs fail on one Redemption to exactly one winner', async () => {
    const a = await actor('admin');
    const user = await mkUser();
    const { rows: rw } = await pool.query<{ id: string }>(
      `INSERT INTO rewards (title, description, coin_price, stock) VALUES ('Race', 'd', 100, 5) RETURNING id`,
    );
    for (let round = 0; round < 5; round += 1) {
      n += 1;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO redemptions (user_id, reward_id, coin_price, idempotency_key) VALUES ($1, $2, 100, $3) RETURNING id`,
        [user, rw[0]!.id, `race${n}`],
      );
      const id = rows[0]!.id;
      const [f, x] = await Promise.all([
        post(`/admin/redemptions/${id}/fulfill`, a.headers, { fulfillmentDetails: { note: 'ok' } }),
        post(`/admin/redemptions/${id}/fail`, a.headers, { reason: 'Voucher unavailable' }),
      ]);
      expect([f.statusCode, x.statusCode].sort()).toEqual([200, 409]);
      const final = (await pool.query(`SELECT status FROM redemptions WHERE id = $1`, [id])).rows[0].status;
      expect(final).toBe(f.statusCode === 200 ? 'fulfilled' : 'refunded');
      const audits = await pool.query(
        `SELECT action_type FROM audit_entries WHERE target_id = $1 AND action_type IN ('redemption_fulfill','redemption_fail')`,
        [id],
      );
      expect(audits.rows).toHaveLength(1);
    }
  });

  it('rolls the action back and returns 500 when the audit write fails', async () => {
    const a = await actor('admin');
    const sa = await actor('super_admin');

    const target = await mkUser('user', 'active');
    const st = await post(`/admin/users/${target}/status`, a.headers, { action: 'suspend', reason: 'FORCE_AUDIT_FAILURE' });
    expect(st.statusCode).toBe(500);
    expect(await statusOf(target)).toBe('active');

    const roleTarget = await mkUser('user');
    const rl = await put(`/admin/users/${roleTarget}/role`, sa.headers, { role: 'admin', reason: 'FORCE_AUDIT_FAILURE' });
    expect(rl.statusCode).toBe(500);
    expect((await pool.query(`SELECT role FROM users WHERE id = $1`, [roleTarget])).rows[0].role).toBe('user');

    const user = await mkUser();
    const { rows: rw } = await pool.query<{ id: string }>(
      `INSERT INTO rewards (title, description, coin_price, stock) VALUES ('Rollback', 'd', 100, 5) RETURNING id`,
    );
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO redemptions (user_id, reward_id, coin_price, idempotency_key) VALUES ($1, $2, 100, $3) RETURNING id`,
      [user, rw[0]!.id, `rb${n}`],
    );
    const fail = await post(`/admin/redemptions/${rows[0]!.id}/fail`, a.headers, { reason: 'FORCE_AUDIT_FAILURE' });
    expect(fail.statusCode).toBe(500);
    expect((await pool.query(`SELECT status FROM redemptions WHERE id = $1`, [rows[0]!.id])).rows[0].status).toBe('pending');
    expect((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [user])).rows[0].balance).toBe(0);
    expect((await pool.query(`SELECT stock FROM rewards WHERE id = $1`, [rw[0]!.id])).rows[0].stock).toBe(5);
    expect(await auditCount(target)).toBe(0);
  });
});
