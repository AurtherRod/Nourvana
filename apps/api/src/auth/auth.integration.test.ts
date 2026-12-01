/**
 * Integration tests for the user Auth_Service endpoints (Requirements 1.1-1.7, 1.9, 1.10, 17.9).
 * Runs against the PostgreSQL named by DATABASE_URL in a throwaway schema built from
 * apps/api/migrations. Skipped when DATABASE_URL is unset or unreachable.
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
import type { SocialProfile, SocialVerifier } from './social.js';
import { hashRefreshToken, verifyAccessToken } from './tokens.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `at_${randomBytes(6).toString('hex')}`;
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

const enabled = await reachable();
const describeDb = enabled ? describe : describe.skip;

/** Stands in for Apple/Google: tokens of the form "ok:<sub>:<email>:<verified>". */
const fakeSocial: SocialVerifier = {
  isEnabled: (p) => p === 'apple',
  verify: async (_p, token): Promise<SocialProfile | null> => {
    const [tag, sub, email, verified] = token.split(':');
    if (tag !== 'ok') return null;
    return { subject: sub!, email: email ?? null, emailVerified: verified === 'true', name: 'Social Person' };
  },
};

describeDb('auth endpoints', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let limiter: InMemoryRateLimiter;
  let n = 0;
  const email = () => `user${(n += 1)}@example.com`;
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });
  const register = (e: string, password = 'password123') =>
    post('/auth/register', { email: e, password, displayName: 'Tester' });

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
  });

  const build = () => {
    limiter = new InMemoryRateLimiter();
    const db = pool as unknown as Db;
    app = buildApp({
      db,
      nodeEnv: 'test',
      logSink: () => undefined,
      rateLimiter: limiter,
      auth: { db, jwtSecret: SECRET, social: fakeSocial },
    }).app;
  };
  beforeEach(build);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  it('registers a user with a 0-balance wallet, hashed password and tokens (1.1, 1.3, 1.4)', async () => {
    const e = email();
    const res = await register(e);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.expiresIn).toBe(900);
    expect(await verifyAccessToken(SECRET, body.accessToken)).toMatchObject({ userId: body.user.id });

    const w = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [body.user.id]);
    expect(w.rows[0].balance).toBe(0);
    const u = await pool.query('SELECT password_hash FROM users WHERE id = $1', [body.user.id]);
    expect(u.rows[0].password_hash).toMatch(/^\$argon2id\$/);
    const t = await pool.query('SELECT token_hash, expires_at FROM refresh_tokens WHERE user_id = $1', [body.user.id]);
    expect(t.rows[0].token_hash).toBe(hashRefreshToken(body.refreshToken));
    expect(t.rows[0].token_hash).not.toBe(body.refreshToken);
    const days = (t.rows[0].expires_at.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
  });

  it('rejects a duplicate email, case-insensitively, with 409 (1.2)', async () => {
    const e = email();
    expect((await register(e)).statusCode).toBe(201);
    const dup = await register(e.toUpperCase());
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('EMAIL_EXISTS');
  });

  it('rejects invalid registration input with 400 (1.1)', async () => {
    const res = await post('/auth/register', { email: 'nope', password: 'short', displayName: 'x' });
    expect(res.statusCode).toBe(400);
  });

  it('logs in and returns identical errors for unknown email and wrong password (1.4, 1.5)', async () => {
    const e = email();
    await register(e);
    const ok = await post('/auth/login', { email: e, password: 'password123' });
    expect(ok.statusCode).toBe(200);
    const wrong = await post('/auth/login', { email: e, password: 'wrong-password' });
    const unknown = await post('/auth/login', { email: email(), password: 'wrong-password' });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(unknown.body).toBe(wrong.body);
  });

  it('allows 10 login attempts per minute and returns 429 on the 11th (1.9)', async () => {
    build();
    for (let i = 0; i < 10; i += 1) {
      expect((await post('/auth/login', { email: 'a@example.com', password: 'x' })).statusCode).toBe(401);
    }
    const res = await post('/auth/login', { email: 'a@example.com', password: 'x' });
    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('rotates refresh tokens and rejects reuse of the old one (1.6)', async () => {
    const reg = (await register(email())).json();
    const r1 = await post('/auth/refresh', { refreshToken: reg.refreshToken });
    expect(r1.statusCode).toBe(200);
    const next = r1.json();
    expect(next.refreshToken).not.toBe(reg.refreshToken);

    const reuse = await post('/auth/refresh', { refreshToken: reg.refreshToken });
    expect(reuse.statusCode).toBe(401);

    const old = await pool.query('SELECT id, rotated_at FROM refresh_tokens WHERE token_hash = $1', [
      hashRefreshToken(reg.refreshToken),
    ]);
    const successor = await pool.query('SELECT rotated_from FROM refresh_tokens WHERE token_hash = $1', [
      hashRefreshToken(next.refreshToken),
    ]);
    expect(old.rows[0].rotated_at).not.toBeNull();
    expect(successor.rows[0].rotated_from).toBe(old.rows[0].id);
    expect((await post('/auth/refresh', { refreshToken: next.refreshToken })).statusCode).toBe(200);
  });

  it('rejects unknown refresh tokens (1.6)', async () => {
    expect((await post('/auth/refresh', { refreshToken: 'nonsense' })).statusCode).toBe(401);
  });

  it('revokes the refresh token on logout (1.7)', async () => {
    const reg = (await register(email())).json();
    const out = await post('/auth/logout', { refreshToken: reg.refreshToken });
    expect(out.statusCode).toBe(204);
    expect((await post('/auth/refresh', { refreshToken: reg.refreshToken })).statusCode).toBe(401);
  });

  it('rejects login and refresh for banned users with the credential error (17.9)', async () => {
    const e = email();
    const reg = (await register(e)).json();
    await pool.query(`UPDATE users SET user_status = 'banned' WHERE id = $1`, [reg.user.id]);
    const login = await post('/auth/login', { email: e, password: 'password123' });
    const wrong = await post('/auth/login', { email: e, password: 'wrong-password' });
    expect(login.statusCode).toBe(401);
    expect(login.body).toBe(wrong.body);
    expect((await post('/auth/refresh', { refreshToken: reg.refreshToken })).statusCode).toBe(401);
  });

  it('still allows suspended users to log in', async () => {
    const e = email();
    const reg = (await register(e)).json();
    await pool.query(`UPDATE users SET user_status = 'suspended' WHERE id = $1`, [reg.user.id]);
    expect((await post('/auth/login', { email: e, password: 'password123' })).statusCode).toBe(200);
  });

  describe('social sign-in (1.10)', () => {
    it('creates a user and wallet on first sign-in and reuses the account afterwards', async () => {
      const e = email();
      const first = await post('/auth/social/apple', { idToken: `ok:sub-${e}:${e}:true` });
      expect(first.statusCode).toBe(200);
      const again = await post('/auth/social/apple', { idToken: `ok:sub-${e}:${e}:true` });
      expect(again.json().user.id).toBe(first.json().user.id);
      const w = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [first.json().user.id]);
      expect(w.rows).toEqual([{ balance: 0 }]);
    });

    it('links to an existing account only when the provider verified the email', async () => {
      const e = email();
      const reg = (await register(e)).json();
      const unverified = await post('/auth/social/apple', { idToken: `ok:link-a-${e}:${e}:false` });
      expect(unverified.statusCode).toBe(409);
      const verified = await post('/auth/social/apple', { idToken: `ok:link-b-${e}:${e}:true` });
      expect(verified.statusCode).toBe(200);
      expect(verified.json().user.id).toBe(reg.user.id);
    });

    it('rejects invalid tokens, banned users, and disabled providers', async () => {
      expect((await post('/auth/social/apple', { idToken: 'bad' })).statusCode).toBe(401);
      expect((await post('/auth/social/google', { idToken: 'ok:g:g@example.com:true' })).statusCode).toBe(404);
      const e = email();
      const first = await post('/auth/social/apple', { idToken: `ok:ban-${e}:${e}:true` });
      await pool.query(`UPDATE users SET user_status = 'banned' WHERE id = $1`, [first.json().user.id]);
      expect((await post('/auth/social/apple', { idToken: `ok:ban-${e}:${e}:true` })).statusCode).toBe(401);
    });

    it('does not allow password login on a social-only account', async () => {
      const e = email();
      await post('/auth/social/apple', { idToken: `ok:pw-${e}:${e}:true` });
      expect((await post('/auth/login', { email: e, password: 'password123' })).statusCode).toBe(401);
    });
  });
});
