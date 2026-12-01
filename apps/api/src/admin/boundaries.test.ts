/**
 * Admin_API boundary tests that need no database: CORS origin matching (27.2) and the
 * per-administrator rate limit boundary (27.3).
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { signAccessToken } from '../auth/tokens.js';
import { AppError, errorBody } from '../errors.js';
import { InMemoryRateLimiter } from '../rate-limit.js';
import { registerAdminSecurity } from './security.js';

const SECRET = 'test-secret-test-secret-test-secret-123';
const DASH = 'https://admin.example.com';

function appWith(withRule: boolean): FastifyInstance {
  const app = Fastify({ logger: false });
  app.setErrorHandler(async (err: AppError, _req, reply) =>
    reply.status(err.statusCode ?? 500).send(errorBody(err.code, err.message)),
  );
  registerAdminSecurity(app, {
    dashboardOrigin: DASH,
    rateLimiter: new InMemoryRateLimiter(),
    jwtSecret: SECRET,
    ...(withRule ? { rule: { limit: 120, windowMs: 60_000 } } : {}),
  });
  app.get('/admin/ping', async () => ({ ok: true }));
  return app;
}

const bearer = async (userId: string) => ({
  authorization: `Bearer ${await signAccessToken(SECRET, { userId, scope: 'admin' }, 600)}`,
});

describe('CORS origin boundary (27.2)', () => {
  it('allows only the exact Dashboard_Origin', async () => {
    const app = appWith(false);
    const allowed = await app.inject({ url: '/admin/ping', headers: { origin: DASH } });
    expect(allowed.headers['access-control-allow-origin']).toBe(DASH);
    for (const origin of [
      'http://admin.example.com',
      'https://admin.example.com:8443',
      'https://evil.admin.example.com',
      'https://admin.example.com.evil.test',
      'https://admin.example.com/',
      'null',
    ]) {
      const res = await app.inject({ url: '/admin/ping', headers: { origin } });
      expect(Object.keys(res.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
    }
  });
});

describe('rate limit boundary (27.3)', () => {
  it('accepts exactly 120 requests per minute and rejects the 121st with 429', async () => {
    const app = appWith(true);
    const h = await bearer('44444444-4444-4444-8444-444444444444');
    const codes: number[] = [];
    for (let i = 0; i < 121; i += 1) codes.push((await app.inject({ url: '/admin/ping', headers: h })).statusCode);
    expect(codes.slice(0, 120).every((c) => c === 200)).toBe(true);
    expect(codes[120]).toBe(429);
  });
});
