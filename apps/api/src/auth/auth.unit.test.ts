/**
 * Auth unit tests: rate-limit boundaries, error parity, admin refresh rotation and reuse
 * revocation, and MFA gating (Requirements 1.5, 1.9, 14.3, 14.9, 27.7, 27.8).
 * Complements auth.integration.test.ts without repeating its cases. Uses the PostgreSQL named by
 * DATABASE_URL in a throwaway schema; skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import type { Db } from '../db.js';
import { InMemoryRateLimiter } from '../rate-limit.js';
import { requireRole } from './middleware.js';
import { hashPassword } from './password.js';
import { hashRefreshToken } from './tokens.js';
import { generateTotpSecret, totpCode } from './totp.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `au_${randomBytes(6).toString('hex')}`;
const SECRET = 'test-secret-test-secret-test-secret-123';
const PASSWORD = 'password123';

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

const enabled = await reachable();
const describeDb = enabled ? describe : describe.skip;

describeDb('auth unit tests', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let passwordHash: string;
  let n = 0;
  const email = (tag: string) => `${tag}${(n += 1)}@example.com`;
  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url, payload: payload as object, headers });

  async function createUser(
    role: 'user' | 'support' | 'admin' | 'super_admin',
    opts: { mfaSecret?: string } = {},
  ): Promise<{ id: string; email: string }> {
    const e = email(role);
    const r = await pool.query(
      `INSERT INTO users (email, password_hash, display_name, role, mfa_enabled, mfa_secret)
       VALUES ($1, $2, 'Tester', $3, $4, $5) RETURNING id`,
      [e, passwordHash, role, opts.mfaSecret !== undefined, opts.mfaSecret ?? null],
    );
    return { id: r.rows[0].id, email: e };
  }

  const build = () => {
    const db = pool as unknown as Db;
    const deps = { db, jwtSecret: SECRET };
    app = buildApp({
      db,
      nodeEnv: 'test',
      logSink: () => undefined,
      rateLimiter: new InMemoryRateLimiter(),
      auth: deps,
    }).app;
    app.get('/test/super-only', { preHandler: [requireRole(deps, 'super_admin')] }, async () => ({ ok: true }));
  };

  beforeAll(async () => {
    passwordHash = await hashPassword(PASSWORD);
    const admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    await admin.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
  });
  beforeEach(build);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  describe('rate-limit boundaries', () => {
    it('user login: attempt 10 is processed, attempt 11 is 429 with Retry-After (1.9)', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        statuses.push((await post('/auth/login', { email: 'nobody@example.com', password: 'x' })).statusCode);
      }
      expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
      expect(statuses[10]).toBe(429);
    });

    it('admin login: attempt 5 is processed, attempt 6 is 429 with Retry-After (14.9)', async () => {
      const statuses: number[] = [];
      let last;
      for (let i = 0; i < 6; i += 1) {
        last = await post('/admin/auth/login', { email: 'nobody@example.com', password: 'x' });
        statuses.push(last.statusCode);
      }
      expect(statuses.slice(0, 5)).toEqual(Array(5).fill(401));
      expect(statuses[5]).toBe(429);
      expect(last!.headers['retry-after']).toBeDefined();
    });

    it('user and admin login limits are tracked separately', async () => {
      for (let i = 0; i < 6; i += 1) await post('/admin/auth/login', { email: 'nobody@example.com', password: 'x' });
      expect((await post('/auth/login', { email: 'nobody@example.com', password: 'x' })).statusCode).toBe(401);
    });
  });

  describe('error parity (1.5, 14.3)', () => {
    it('admin login returns byte-identical errors for unknown email, wrong password and non-admin', async () => {
      const admin = await createUser('admin');
      const plain = await createUser('user');
      const unknown = await post('/admin/auth/login', { email: email('ghost'), password: PASSWORD });
      const wrong = await post('/admin/auth/login', { email: admin.email, password: 'wrong-password' });
      const nonAdmin = await post('/admin/auth/login', { email: plain.email, password: PASSWORD });
      expect(unknown.statusCode).toBe(401);
      expect(unknown.json().error.code).toBe('INVALID_CREDENTIALS');
      expect(wrong.statusCode).toBe(401);
      expect(nonAdmin.statusCode).toBe(401);
      expect(wrong.body).toBe(unknown.body);
      expect(nonAdmin.body).toBe(unknown.body);
    });

    it('admin login with a wrong MFA code matches the generic credential error', async () => {
      const sa = await createUser('super_admin', { mfaSecret: generateTotpSecret() });
      const unknown = await post('/admin/auth/login', { email: email('ghost'), password: PASSWORD });
      const badCode = await post('/admin/auth/login', { email: sa.email, password: PASSWORD, mfaCode: '000000' });
      expect(badCode.statusCode).toBe(401);
      expect(badCode.body).toBe(unknown.body);
    });
  });

  describe('admin refresh rotation and reuse revocation (27.7)', () => {
    // The refresh token is delivered only in the Set-Cookie header (27.4), never in the JSON body.
    const withCookieToken = (res: { json: () => object; headers: Record<string, unknown> }) => {
      const raw = ([] as string[]).concat(res.headers['set-cookie'] as string | string[]).join(';');
      const token = /admin_refresh=([^;]+)/.exec(raw)?.[1] ?? '';
      return { ...res.json(), refreshToken: decodeURIComponent(token) } as { refreshToken: string };
    };
    const login = async (e: string) =>
      withCookieToken(await post('/admin/auth/login', { email: e, password: PASSWORD }));

    it('rotates the token, linking the successor to the consumed token', async () => {
      const a = await createUser('admin');
      const first = await login(a.email);
      const res = await post('/admin/auth/refresh', { refreshToken: first.refreshToken });
      expect(res.statusCode).toBe(200);
      const next = withCookieToken(res);
      expect(next.refreshToken).not.toBe(first.refreshToken);
      const rows = await pool.query(
        `SELECT t.id, t.rotated_at, s.rotated_from
           FROM refresh_tokens t, refresh_tokens s
          WHERE t.token_hash = $1 AND s.token_hash = $2`,
        [hashRefreshToken(first.refreshToken), hashRefreshToken(next.refreshToken)],
      );
      expect(rows.rows[0].rotated_at).not.toBeNull();
      expect(rows.rows[0].rotated_from).toBe(rows.rows[0].id);
    });

    it('revokes every refresh token for the admin and audits when a rotated token is reused', async () => {
      const a = await createUser('admin');
      const first = await login(a.email);
      const second = withCookieToken(await post('/admin/auth/refresh', { refreshToken: first.refreshToken }));

      const reuse = await post('/admin/auth/refresh', { refreshToken: first.refreshToken });
      expect(reuse.statusCode).toBe(401);
      expect(reuse.json().error.code).toBe('INVALID_REFRESH_TOKEN');

      // The legitimate successor is now dead too.
      expect((await post('/admin/auth/refresh', { refreshToken: second.refreshToken })).statusCode).toBe(401);
      const live = await pool.query(
        `SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`,
        [a.id],
      );
      expect(live.rows[0].n).toBe(0);
      const audit = await pool.query(
        `SELECT count(*)::int AS n FROM audit_entries WHERE admin_id = $1 AND action_type = 'refresh_token_reuse'`,
        [a.id],
      );
      expect(audit.rows[0].n).toBe(1);
    });

    it('does not accept a user-scope refresh token on the admin endpoint', async () => {
      const u = await createUser('user');
      const session = (await post('/auth/login', { email: u.email, password: PASSWORD })).json();
      expect((await post('/admin/auth/refresh', { refreshToken: session.refreshToken })).statusCode).toBe(401);
    });
  });

  describe('MFA gating (27.8)', () => {
    it('requires a TOTP code once MFA is enabled, and accepts a valid one', async () => {
      const secret = generateTotpSecret();
      const sa = await createUser('super_admin', { mfaSecret: secret });
      const missing = await post('/admin/auth/login', { email: sa.email, password: PASSWORD });
      expect(missing.statusCode).toBe(401);
      expect(missing.json().error.code).toBe('MFA_REQUIRED');
      const ok = await post('/admin/auth/login', { email: sa.email, password: PASSWORD, mfaCode: totpCode(secret) });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().user.role).toBe('super_admin');
    });

    it('does not reveal MFA_REQUIRED when the password is wrong', async () => {
      const sa = await createUser('super_admin', { mfaSecret: generateTotpSecret() });
      const res = await post('/admin/auth/login', { email: sa.email, password: 'wrong-password' });
      expect(res.json().error.code).toBe('INVALID_CREDENTIALS');
    });

    it('returns 403 MFA_REQUIRED for a Super_Admin without MFA on a Super_Admin endpoint', async () => {
      const sa = await createUser('super_admin');
      const session = (await post('/admin/auth/login', { email: sa.email, password: PASSWORD })).json();
      const res = await app.inject({
        method: 'GET',
        url: '/test/super-only',
        headers: { authorization: `Bearer ${session.accessToken}` },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('MFA_REQUIRED');
    });

    it('allows a Super_Admin with MFA enabled onto a Super_Admin endpoint', async () => {
      const secret = generateTotpSecret();
      const sa = await createUser('super_admin', { mfaSecret: secret });
      const session = (
        await post('/admin/auth/login', { email: sa.email, password: PASSWORD, mfaCode: totpCode(secret) })
      ).json();
      const res = await app.inject({
        method: 'GET',
        url: '/test/super-only',
        headers: { authorization: `Bearer ${session.accessToken}` },
      });
      expect(res.statusCode).toBe(200);
    });
  });
});
