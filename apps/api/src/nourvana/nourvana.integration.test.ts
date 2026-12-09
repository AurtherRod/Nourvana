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

  it('scores a manual log, pays only increases, and adds the discipline bonus', async () => {
    const u = await member();
    await call('PUT', '/me/app-limit', u.h, { screenLimitMinutes: 120 });
    let me = (await call('POST', '/me/log', u.h, { steps: 8_000 })).json();
    // 800 step points with a first-day 1.05x streak.
    expect(me.today).toMatchObject({ steps: 8_000, stepPoints: 800, multiplier: 1.05, points: 840 });
    expect(me.balance).toBe(840);
    me = (await call('POST', '/me/log', u.h, { screenMinutes: 100, sleepMinutes: 420 })).json();
    // 800 + 400 screen + 150 discipline = 1350 * 1.05
    expect(me.today).toMatchObject({ screenPoints: 400, disciplinePoints: 150, points: 1418, appLimitHonoured: true });
    expect(me.balance).toBe(1418);
    expect(me.tier).toBe('rise');
    me = (await call('POST', '/me/log', u.h, { steps: 1_000 })).json();
    expect(me.balance).toBe(1418); // lowering an entry never claws back points
    expect(me.streakDays).toBe(1);
    const weekly = (await call('GET', '/me/weekly', u.h)).json();
    expect(weekly.days).toHaveLength(7);
    expect(weekly.averageSleepMinutes).toBe(420);
  });

  it('builds a streak from consecutive logged days', async () => {
    const u = await member();
    const today = new Date();
    for (let d = 3; d >= 1; d--) {
      const day = new Date(today.getTime() - d * 86_400_000).toISOString().slice(0, 10);
      await pool.query(`INSERT INTO daily_scores (user_id, day, streak_days) VALUES ($1, $2, $3)`, [u.id, day, 4 - d]);
    }
    const me = (await call('POST', '/me/log', u.h, { steps: 1_000 })).json();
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
    await call('POST', '/me/log', u.h, { steps: 12_000 });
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
