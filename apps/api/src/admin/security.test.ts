/**
 * Admin network and session security (Requirements 27.1-27.5).
 * CORS, headers and rate limiting run on a bare Fastify instance; cookie behaviour uses the
 * PostgreSQL named by DATABASE_URL in a throwaway schema (skipped when unreachable).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { hashPassword } from '../auth/password.js';
import { signAccessToken } from '../auth/tokens.js';
import type { Db } from '../db.js';
import { AppError, errorBody } from '../errors.js';
import { InMemoryRateLimiter } from '../rate-limit.js';
import { registerAdminSecurity } from './security.js';

const SECRET = 'test-secret-test-secret-test-secret-123';
const DASH = 'https://admin.example.com';

function bareApp(rule = { limit: 3, windowMs: 60_000 }): FastifyInstance {
  const app = Fastify({ logger: false });
  app.setErrorHandler(async (err: AppError, _req, reply) =>
    reply.status(err.statusCode ?? 500).send(errorBody(err.code, err.message)),
  );
  registerAdminSecurity(app, {
    dashboardOrigin: DASH,
    rateLimiter: new InMemoryRateLimiter(),
    jwtSecret: SECRET,
    rule,
  });
  app.get('/admin/ping', async () => ({ ok: true }));
  app.get('/public', async () => ({ ok: true }));
  return app;
}

const bearer = async (userId: string) => ({
  authorization: `Bearer ${await signAccessToken(SECRET, { userId, scope: 'admin' }, 600)}`,
});

describe('admin CORS (27.1, 27.2)', () => {
  it('echoes the Dashboard_Origin with credentials', async () => {
    const res = await bareApp().inject({ url: '/admin/ping', headers: { origin: DASH } });
    expect(res.headers['access-control-allow-origin']).toBe(DASH);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('omits every CORS header for other origins', async () => {
    const res = await bareApp().inject({ url: '/admin/ping', headers: { origin: 'https://evil.example' } });
    const cors = Object.keys(res.headers).filter((h) => h.startsWith('access-control-'));
    expect(cors).toEqual([]);
  });

  it('answers the dashboard preflight on /admin and gives other origins no permission', async () => {
    const app = bareApp();
    const ok = await app.inject({
      method: 'OPTIONS',
      url: '/admin/ping',
      headers: { origin: DASH, 'access-control-request-method': 'POST' },
    });
    expect(ok.statusCode).toBe(204);
    expect(ok.headers['access-control-allow-methods']).toContain('POST');
    expect(ok.headers['access-control-allow-headers']).toContain('Authorization');
    const bad = await app.inject({
      method: 'OPTIONS',
      url: '/admin/ping',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(Object.keys(bad.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
  });

  it('adds no CORS headers outside /admin', async () => {
    const res = await bareApp().inject({ url: '/public', headers: { origin: DASH } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('admin security headers (27.5)', () => {
  it('sends CSP, nosniff and HSTS, including on error responses', async () => {
    const app = bareApp();
    for (const url of ['/admin/ping', '/admin/missing']) {
      const res = await app.inject({ url });
      expect(res.headers['content-security-policy']).toBeTruthy();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    }
  });
});

describe('admin rate limit (27.3)', () => {
  it('returns 429 with Retry-After after the limit, per administrator', async () => {
    const app = bareApp();
    const a = await bearer('11111111-1111-4111-8111-111111111111');
    const b = await bearer('22222222-2222-4222-8222-222222222222');
    for (let i = 0; i < 3; i += 1) expect((await app.inject({ url: '/admin/ping', headers: a })).statusCode).toBe(200);
    const blocked = await app.inject({ url: '/admin/ping', headers: a });
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect((await app.inject({ url: '/admin/ping', headers: b })).statusCode).toBe(200);
  });

  it('defaults to 120 requests per minute', async () => {
    const app = bareApp(undefined);
    const app120 = Fastify({ logger: false });
    app120.setErrorHandler(async (err: AppError, _req, reply) => reply.status(err.statusCode).send({}));
    registerAdminSecurity(app120, { rateLimiter: new InMemoryRateLimiter(), jwtSecret: SECRET });
    app120.get('/admin/ping', async () => ({ ok: true }));
    const h = await bearer('33333333-3333-4333-8333-333333333333');
    let last = 0;
    for (let i = 0; i < 121; i += 1) last = (await app120.inject({ url: '/admin/ping', headers: h })).statusCode;
    expect(last).toBe(429);
    await app.close();
  });
});

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `sec_${randomBytes(6).toString('hex')}`;

async function reachable(): Promise<boolean> {
  if (!DATABASE_URL) return false;
  const c = new pg.Client({ connectionString: DATABASE_URL });
  try {
    await c.connect();
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}

const describeDb = (await reachable()) ? describe : describe.skip;

describeDb('admin refresh cookie (27.4)', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  const PASSWORD = 'password123';
  const email = `cookie${randomBytes(3).toString('hex')}@example.com`;

  const cookieOf = (res: { headers: Record<string, unknown> }): string =>
    ([] as string[]).concat(res.headers['set-cookie'] as string | string[])[0]!;
  const tokenOf = (res: { headers: Record<string, unknown> }): string =>
    /admin_refresh=([^;]*)/.exec(cookieOf(res))![1]!;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    await admin.query(
      `INSERT INTO users (email, password_hash, display_name, role) VALUES ($1, $2, 'Adm', 'admin')`,
      [email, await hashPassword(PASSWORD)],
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

  const post = (url: string, payload?: object, cookie?: string) =>
    app.inject({ method: 'POST', url, ...(payload ? { payload } : {}), headers: cookie ? { cookie } : {} });

  it('login sets an HttpOnly Secure SameSite=Strict cookie scoped to /admin/auth and omits the token from the body', async () => {
    const res = await post('/admin/auth/login', { email, password: PASSWORD });
    expect(res.statusCode).toBe(200);
    const c = cookieOf(res);
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/Secure/);
    expect(c).toMatch(/SameSite=Strict/);
    expect(c).toMatch(/Path=\/admin\/auth(;|$)/);
    expect(res.json().refreshToken).toBeUndefined();
    expect(res.json().accessToken).toBeTruthy();
  });

  it('refresh reads the cookie, rotates it, and rejects the old one', async () => {
    const login = await post('/admin/auth/login', { email, password: PASSWORD });
    const first = tokenOf(login);
    const res = await post('/admin/auth/refresh', undefined, `admin_refresh=${first}`);
    expect(res.statusCode).toBe(200);
    expect(tokenOf(res)).not.toBe(first);
    expect(res.json().refreshToken).toBeUndefined();
    const reuse = await post('/admin/auth/refresh', undefined, `admin_refresh=${first}`);
    expect(reuse.statusCode).toBe(401);
    expect(cookieOf(reuse)).toMatch(/Max-Age=0/);
  });

  it('refresh without cookie or body is 401', async () => {
    expect((await post('/admin/auth/refresh')).statusCode).toBe(401);
  });

  it('logout revokes the cookie token and clears the cookie', async () => {
    const login = await post('/admin/auth/login', { email, password: PASSWORD });
    const tok = tokenOf(login);
    const out = await post('/admin/auth/logout', undefined, `admin_refresh=${tok}`);
    expect(out.statusCode).toBe(204);
    expect(cookieOf(out)).toMatch(/Max-Age=0/);
    expect((await post('/admin/auth/refresh', undefined, `admin_refresh=${tok}`)).statusCode).toBe(401);
  });
});
