/**
 * Nourvana Club flow: consent, member details, BMI, categories, scoring from synced and manual data,
 * tier-gated rewards and partner claim. Throwaway schema; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import type { Db } from '../db.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `nv_${randomBytes(6).toString('hex')}`;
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

describeDb('Nourvana Club', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;
  type H = { authorization: string };
  const register = async (extra: Record<string, unknown> = {}) => {
    const res = await app.inject({
      method: 'POST', url: '/auth/register',
      payload: { email: `nv${(n += 1)}@example.com`, password: 'password123', displayName: 'Member', ...extra },
    });
    return res;
  };
  const member = async () => {
    const body = (await register()).json();
    return { id: body.user.id as string, h: { authorization: `Bearer ${body.accessToken}` } as H };
  };
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, h: H, payload?: unknown) =>
    app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
  const DAY = 86_400_000;
  const dayStr = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  /** Synced step intervals on yesterday's UTC day (1h each, under the 4 steps/s limit). */
  const syncSteps = (h: H, total: number, manualEntry = false, startHour = 1) => {
    const base = Date.parse(`${dayStr(-1)}T${String(startHour).padStart(2, '0')}:00:00Z`);
    const intervals = [];
    for (let i = 0, left = total; left > 0; i++, left -= 10_000) {
      intervals.push({
        startTime: new Date(base + i * 3_600_000).toISOString(),
        endTime: new Date(base + (i + 1) * 3_600_000).toISOString(),
        steps: Math.min(10_000, left), dataSource: 'healthkit', deviceId: 'phone-1', manualEntry, tamperIndicator: false,
      });
    }
    return call('POST', '/steps', h, { intervals });
  };
  const metrics = (h: H, days: Array<{ day: string; screenMinutes?: number; sleepMinutes?: number }>, deviceId = 'phone-1', tamperIndicator = false) =>
    call('POST', '/me/device-metrics', h, { deviceId, tamperIndicator, days });
  /** A GPS track on yesterday's UTC day: one fix every 30 s at `speed` m/s heading north. */
  const walk = (h: H, startHour: number, minutes: number, speed = 1.4, mocked = false) => {
    const base = Date.parse(`${dayStr(-1)}T${String(startHour).padStart(2, '0')}:00:00Z`);
    const samples = [];
    for (let sec = 0; sec <= minutes * 60; sec += 30) {
      samples.push({ t: new Date(base + sec * 1000).toISOString(), lat: 22.5 + (speed * sec) / 111_195, lon: 88.3, accuracy: 8, mocked });
    }
    return call('POST', '/me/locations', h, { deviceId: 'phone-1', samples });
  };
  const yesterdayScore = async (id: string) =>
    (await pool.query(`SELECT steps, verified_steps, step_points, screen_points, discipline_points, points FROM daily_scores WHERE user_id = $1 AND day = $2::date`, [id, dayStr(-1)])).rows[0];
  const details = {
    displayName: 'Asha', dateOfBirth: '1995-04-10', sex: 'female', heightCm: 160, weightKg: 62,
    city: 'Kolkata', country: 'India',
  };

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
    const db = pool as unknown as Db;
    app = buildApp({ db, nodeEnv: 'test', logSink: () => undefined, auth: { db, jwtSecret: SECRET } }).app;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  it('walks through first-run setup and computes BMI with Indian cut-offs', async () => {
    const u = await member();
    let me = (await call('GET', '/me', u.h)).json();
    expect(me).toMatchObject({ setupComplete: false, hasRequiredConsent: false, tier: 'nour', balance: 0 });
    expect((await call('POST', '/me/setup/complete', u.h)).statusCode).toBe(409);
    expect((await call('POST', '/me/consent', u.h, { language: 'hi', required: false, partnerSharing: false })).statusCode).toBe(400);
    const consent = (await call('POST', '/me/consent', u.h, { language: 'hi', required: true, partnerSharing: false })).json();
    expect(consent).toMatchObject({ required: true, partnerSharing: false, language: 'hi' });
    me = (await call('PUT', '/me/details', u.h, details)).json();
    expect(me.bmi).toEqual({ value: 24.2, category: 'overweight' });
    expect((await call('PUT', '/me/categories', u.h, { categories: [] })).statusCode).toBe(400);
    await call('PUT', '/me/categories', u.h, { categories: ['travel', 'food_beverage'] });
    await call('PUT', '/me/app-limit', u.h, { screenLimitMinutes: 120 });
    me = (await call('POST', '/me/setup/complete', u.h)).json();
    expect(me).toMatchObject({ setupComplete: true, categories: ['travel', 'food_beverage'], screenLimitMinutes: 120 });
    me = (await call('PUT', '/me/body', u.h, { heightCm: 160, weightKg: 55 })).json();
    expect(me.bmi).toEqual({ value: 21.5, category: 'healthy' });
    const log = await pool.query(`SELECT purpose, granted FROM consent_log WHERE user_id = $1 ORDER BY purpose`, [u.id]);
    expect(log.rows).toEqual([{ purpose: 'partner_sharing', granted: false }, { purpose: 'required', granted: true }]);
  });

  it('scores steps only from synced records; manual entry and the old /me/log are refused', async () => {
    const u = await member();
    expect((await call('POST', '/me/log', u.h, { steps: 8_000 })).statusCode).toBe(404);
    await syncSteps(u.h, 3_000, true, 20); // health app record typed by hand: rejected by the validator
    expect(await yesterdayScore(u.id)).toBeUndefined();
    await syncSteps(u.h, 8_000);
    // Measured, but nothing shows the member walking yet: no points.
    expect(await yesterdayScore(u.id)).toMatchObject({ steps: 8_000, verified_steps: 0, step_points: 0, points: 0 });
    // The walk's GPS track arrives (1 h at 1.4 m/s ≈ 5 km): all 8,000 steps are verified.
    expect((await walk(u.h, 1, 60)).json().stored).toBe(121);
    expect(await yesterdayScore(u.id)).toMatchObject({ steps: 8_000, verified_steps: 8_000, step_points: 800, points: 840 });
    expect((await call('GET', '/me', u.h)).json().balance).toBe(840);
    // Re-sending the same fixes is a no-op.
    expect((await walk(u.h, 1, 60)).json().stored).toBe(0);
  });

  it('does not credit steps taken standing still, in a vehicle, or with a fake location', async () => {
    const still = await member();
    await syncSteps(still.h, 6_000);
    await walk(still.h, 1, 60, 0);
    expect(await yesterdayScore(still.id)).toMatchObject({ verified_steps: 0, points: 0 });
    const car = await member();
    await syncSteps(car.h, 6_000);
    await walk(car.h, 1, 60, 15);
    expect(await yesterdayScore(car.id)).toMatchObject({ verified_steps: 0, points: 0 });
    const fake = await member();
    await syncSteps(fake.h, 6_000);
    await walk(fake.h, 1, 60, 1.4, true);
    expect(await yesterdayScore(fake.id)).toMatchObject({ verified_steps: 0, points: 0 });
  });

  it('keeps location fixes out of range or older than retention away, and deletes them with the account', async () => {
    const u = await member();
    const old = new Date(Date.now() - 5 * DAY).toISOString();
    expect((await call('POST', '/me/locations', u.h, { deviceId: 'p', samples: [{ t: old, lat: 1, lon: 1, accuracy: 5, mocked: false }] })).json().stored).toBe(0);
    await walk(u.h, 1, 5);
    const count = async () => Number((await pool.query(`SELECT count(*) FROM location_samples WHERE user_id = $1`, [u.id])).rows[0].count);
    expect(await count()).toBe(11);
    expect((await app.inject({ method: 'DELETE', url: '/profile', headers: u.h })).statusCode).toBe(204);
    expect(await count()).toBe(0);
  });

  it('pays screen and discipline points only after the day ends, from trusted device readings', async () => {
    const u = await member();
    await call('PUT', '/me/app-limit', u.h, { screenLimitMinutes: 120 });
    // Today: shown as pending, nothing paid yet (0 minutes at breakfast must not pay 600 points).
    let me = (await metrics(u.h, [{ day: dayStr(0), screenMinutes: 100, sleepMinutes: 420 }])).json();
    expect(me.today).toMatchObject({ screenPoints: 0, disciplinePoints: 0, points: 0, sleepMinutes: 420, appLimitHonoured: true });
    expect(me.today.pendingPoints).toBe(Math.round(550 * me.today.multiplier));
    expect(me.balance).toBe(0);
    // Yesterday is closed: 400 screen + 150 discipline, x1.05 on a first day.
    me = (await metrics(u.h, [{ day: dayStr(-1), screenMinutes: 100 }])).json();
    expect(await yesterdayScore(u.id)).toMatchObject({ screen_points: 400, discipline_points: 150, points: 578 });
    // Screen time never goes down, and a second device cannot overwrite the first.
    await metrics(u.h, [{ day: dayStr(-1), screenMinutes: 30 }]);
    await metrics(u.h, [{ day: dayStr(-1), screenMinutes: 5 }], 'idle-tablet');
    expect(await yesterdayScore(u.id)).toMatchObject({ screen_points: 400 });
    // Going over the limit later in the (closed) day removes nothing already paid but adds nothing.
    await metrics(u.h, [{ day: dayStr(-1), screenMinutes: 200 }]);
    expect((await call('GET', '/me', u.h)).json().balance).toBe(578);
  });

  it('never scores readings from a tampered device and rejects days out of range', async () => {
    const u = await member();
    await metrics(u.h, [{ day: dayStr(-2), screenMinutes: 0 }], 'rooted', true);
    const row = (await pool.query(`SELECT screen_points FROM daily_scores WHERE user_id = $1 AND day = $2::date`, [u.id, dayStr(-2)])).rows[0];
    expect(row.screen_points).toBe(0);
    await metrics(u.h, [{ day: dayStr(0), screenMinutes: 10 }], 'rooted', true);
    expect((await call('GET', '/me', u.h)).json().today).toMatchObject({ screenVerified: false, pendingPoints: 0, appLimitHonoured: false });
    expect((await metrics(u.h, [{ day: dayStr(-3), screenMinutes: 10 }])).statusCode).toBe(400);
    expect((await metrics(u.h, [{ day: dayStr(1), screenMinutes: 10 }])).statusCode).toBe(400);
  });

  it('builds a streak from consecutive logged days', async () => {
    const u = await member();
    const today = new Date();
    for (let d = 3; d >= 1; d--) {
      const day = new Date(today.getTime() - d * 86_400_000).toISOString().slice(0, 10);
      await pool.query(`INSERT INTO daily_scores (user_id, day, streak_days) VALUES ($1, $2, $3)`, [u.id, day, 4 - d]);
    }
    const me = (await metrics(u.h, [{ day: dayStr(0), sleepMinutes: 400 }])).json();
    expect(me.streakDays).toBe(4);
    expect(me.today.multiplier).toBe(1.2);
  });

  it('gates rewards by tier and filters by category; claim mode follows partner consent', async () => {
    const insert = async (title: string, tier: string, category: string, extra = '') =>
      (await pool.query(
        `INSERT INTO rewards (title, coin_price, stock, required_tier, category, partner_name, partner_url, coupon_code)
         VALUES ($1, 100, 5, $2, $3, 'Partner', 'https://partner.example/redeem', ${extra || 'NULL'}) RETURNING id`,
        [title, tier, category],
      )).rows[0].id as string;
    const open = await insert('Coffee', 'nour', 'food_beverage', `'NOUR10'`);
    const locked = await insert('Flight', 'nirvana', 'travel');
    const otherCat = await insert('Movie', 'nour', 'entertainment');

    const u = await member();
    await call('POST', '/me/consent', u.h, { language: 'en', required: true, partnerSharing: false });
    await call('PUT', '/me/categories', u.h, { categories: ['food_beverage', 'travel'] });
    await syncSteps(u.h, 12_000);
    await walk(u.h, 1, 120);
    const list = (await call('GET', '/rewards', u.h)).json();
    const ids = list.items.map((r: { id: string }) => r.id);
    expect(ids).toContain(open);
    expect(ids).toContain(locked);
    expect(ids).not.toContain(otherCat);

    const lockedRes = await call('POST', '/redemptions', u.h, { rewardId: locked, idempotencyKey: 'k1' });
    expect(lockedRes.json().error.code).toBe('TIER_LOCKED');
    const coupon = (await call('POST', '/redemptions', u.h, { rewardId: open, idempotencyKey: 'k2' })).json();
    expect(coupon).toMatchObject({ status: 'fulfilled', claim: { mode: 'coupon', couponCode: 'NOUR10', redemptionToken: null } });

    await call('PUT', '/me/consent/partner', u.h, { granted: true });
    const partner = (await call('POST', '/redemptions', u.h, { rewardId: open, idempotencyKey: 'k3' })).json();
    expect(partner.status).toBe('pending');
    expect(partner.claim.mode).toBe('partner');
    expect(partner.claim.partnerUrl).toContain(`nvc_token=${partner.claim.redemptionToken}`);

    process.env.PARTNER_WEBHOOK_SECRET = 'partner-secret';
    const hook = (key: string) =>
      app.inject({ method: 'POST', url: '/partner/webhook', headers: { 'x-partner-key': key }, payload: { token: partner.claim.redemptionToken, status: 'fulfilled' } });
    expect((await hook('wrong-secret12')).statusCode).toBe(401);
    expect((await hook('partner-secret')).statusCode).toBe(200);
    expect((await hook('partner-secret')).statusCode).toBe(404);
  });

  it('accepts invites, keeps a waitlist, and exports data', async () => {
    const inviter = await member();
    const code = (await call('GET', '/me', inviter.h)).json().inviteCode as string;
    expect(code).toMatch(/^[A-F0-9]{10}$/);
    expect((await app.inject({ method: 'GET', url: `/invites/check?code=${code}` })).json()).toEqual({ valid: true });
    expect((await register({ inviteCode: 'NOPE1234' })).json().error.code).toBe('INVALID_INVITE');
    expect((await register({ inviteCode: code })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/waitlist', payload: { email: 'w@example.com' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/waitlist', payload: { email: 'W@example.com' } })).statusCode).toBe(200);
    const exp = (await call('GET', '/me/export', inviter.h)).json();
    expect(exp).toHaveProperty('profile');
    expect(exp).toHaveProperty('consentLog');
  });
});
