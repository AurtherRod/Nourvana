/** Admin Nourvana Club endpoints: waitlist approval, single-use invites, member view, stats. */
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
const SCHEMA = `cl_${randomBytes(6).toString('hex')}`;
const SECRET = 'test-secret-test-secret-test-secret-123';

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

describeDb('admin club routes', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;
  beforeAll(async () => {
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`CREATE SCHEMA ${SCHEMA}`);
    await c.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await c.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    await c.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
    const db = pool as unknown as Db;
    app = buildApp({ db, nodeEnv: 'test', logSink: () => undefined, rateLimiter: new InMemoryRateLimiter(), auth: { db, jwtSecret: SECRET } }).app;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });
  async function actor(role: string) {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, 'Admin', $2, 'active', 'HASH', true) RETURNING id`,
      [`a${n}@example.com`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
    const token = await signAccessToken(SECRET, { userId: rows[0]!.id, scope: 'admin' });
    return { authorization: `Bearer ${token}` };
  }
  const register = (email: string, inviteCode?: string) =>
    app.inject({ method: 'POST', url: '/auth/register', payload: { email, password: 'password123', displayName: 'M', ...(inviteCode ? { inviteCode } : {}) } });

  it('approves a weekly batch oldest-first and issues single-use invite codes', async () => {
    const admin = await actor('admin');
    const support = await actor('support');
    for (const e of ['w1@x.com', 'w2@x.com', 'w3@x.com']) {
      await app.inject({ method: 'POST', url: '/waitlist', payload: { email: e } });
    }
    expect((await app.inject({ method: 'GET', url: '/admin/waitlist', headers: support })).statusCode).toBe(403);
    const res = await app.inject({ method: 'POST', url: '/admin/waitlist/approve', headers: admin, payload: { oldest: 2 } });
    expect(res.statusCode).toBe(200);
    const approved = res.json().approved as Array<{ email: string; inviteCode: string }>;
    expect(approved.map((a) => a.email)).toEqual(['w1@x.com', 'w2@x.com']);
    const pending = (await app.inject({ method: 'GET', url: '/admin/waitlist?status=pending', headers: admin })).json();
    expect(pending.items.map((i: { email: string }) => i.email)).toEqual(['w3@x.com']);
    const code = approved[0]!.inviteCode;
    expect((await register('new1@x.com', code)).statusCode).toBe(201);
    expect((await register('new2@x.com', code)).json().error.code).toBe('INVALID_INVITE');
    const audit = await pool.query(`SELECT count(*)::int AS n FROM audit_entries WHERE action_type = 'waitlist_approve'`);
    expect(audit.rows[0].n).toBe(1);
  });

  it('returns the member view and club stats', async () => {
    const support = await actor('support');
    const body = (await register('member@x.com')).json();
    const h = { authorization: `Bearer ${body.accessToken}` };
    await app.inject({ method: 'POST', url: '/me/consent', headers: h, payload: { language: 'bn', required: true, partnerSharing: true } });
    await app.inject({ method: 'PUT', url: '/me/details', headers: h, payload: { displayName: 'M', dateOfBirth: '1990-01-01', sex: 'male', heightCm: 175, weightKg: 70, city: 'Dhaka', country: 'Bangladesh' } });
    await app.inject({ method: 'PUT', url: '/me/categories', headers: h, payload: { categories: ['travel'] } });
    const base = Date.parse(`${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}T01:00:00Z`);
    await app.inject({
      method: 'POST', url: '/steps', headers: h,
      payload: { intervals: [0, 1].map((i) => ({ startTime: new Date(base + i * 3_600_000).toISOString(), endTime: new Date(base + (i + 1) * 3_600_000).toISOString(), steps: 5_500, dataSource: 'healthkit', deviceId: 'p', manualEntry: false, tamperIndicator: false })) },
    });
    const samples = [];
    for (let sec = 0; sec <= 7_200; sec += 30) samples.push({ t: new Date(base + sec * 1000).toISOString(), lat: 23.8 + (1.4 * sec) / 111_195, lon: 90.4, accuracy: 8, mocked: false });
    await app.inject({ method: 'POST', url: '/me/locations', headers: h, payload: { deviceId: 'p', samples } });
    await app.inject({ method: 'POST', url: '/me/device-metrics', headers: h, payload: { deviceId: 'p', tamperIndicator: false, days: [{ day: new Date().toISOString().slice(0, 10), sleepMinutes: 400 }] } });
    const m = (await app.inject({ method: 'GET', url: `/admin/users/${body.user.id}/member`, headers: support })).json();
    expect(m).toMatchObject({ tier: 'rise', categories: ['travel'], consent: { required: true, partnerSharing: true, language: 'bn' }, bmi: { value: 22.9, category: 'healthy' } });
    expect(m.consentLog).toHaveLength(2);
    const s = (await app.inject({ method: 'GET', url: '/admin/club/stats', headers: support })).json();
    expect(s.tiers.rise).toBeGreaterThanOrEqual(1);
    expect(s.partnerSharingOptIn).toBe(1);
    expect(s.loggedToday).toBe(1);
    expect(s.categories.travel).toBe(1);
    expect(s.waitlistPending).toBe(1);
  });
});
