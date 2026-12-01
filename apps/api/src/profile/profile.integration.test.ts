/**
 * Integration tests for stats and account deletion (Requirements 8.4, 8.5, 8.7).
 * Runs against the PostgreSQL named by DATABASE_URL in a throwaway schema built from
 * apps/api/migrations. Skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import type { Db } from '../db.js';
import { InMemoryRateLimiter } from '../rate-limit.js';
import { getSummaryStats } from './service.js';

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

const enabled = await reachable();
const describeDb = enabled ? describe : describe.skip;

const DAY_MS = 86_400_000;
const isoDay = (offset: number, base = Date.now()) => new Date(base + offset * DAY_MS).toISOString().slice(0, 10);

describeDb('profile stats and account deletion', () => {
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
    await admin.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
    const db = pool as unknown as Db;
    app = buildApp({
      db,
      nodeEnv: 'test',
      logSink: () => undefined,
      rateLimiter: new InMemoryRateLimiter(),
      auth: { db, jwtSecret: SECRET },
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

  async function newUser() {
    const email = `p${(n += 1)}@example.com`;
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'password123', displayName: 'Tester' },
    });
    expect(res.statusCode).toBe(201);
    const b = res.json();
    return {
      email,
      id: b.user.id as string,
      refreshToken: b.refreshToken as string,
      headers: { authorization: `Bearer ${b.accessToken}` },
    };
  }

  const counter = (userId: string, day: string, steps: number, coins: number) =>
    pool.query(
      `INSERT INTO user_daily_counters (user_id, day, accepted_steps, coins_earned) VALUES ($1, $2, $3, $4)`,
      [userId, day, steps, coins],
    );
  const tx = (userId: string, amount: number, type: string, key: string) =>
    pool.query(`INSERT INTO transactions (user_id, amount, type, idempotency_key) VALUES ($1, $2, $3, $4)`, [
      userId,
      amount,
      type,
      key,
    ]);

  describe('daily stats range', () => {
    const range = (u: { headers: { authorization: string } }, from: string, to: string) =>
      app.inject({ method: 'GET', url: `/stats/daily?from=${from}&to=${to}`, headers: u.headers });

    it('accepts a 90-day range and zero-fills days without data (8.4)', async () => {
      const u = await newUser();
      const from = '2024-01-01';
      const to = isoDay(89, Date.parse(from));
      await counter(u.id, '2024-01-05', 1234, 1);
      const res = await range(u, from, to);
      expect(res.statusCode).toBe(200);
      const days = res.json().days as { date: string; acceptedSteps: number; coinsEarned: number }[];
      expect(days).toHaveLength(90);
      expect(days[0]).toEqual({ date: from, acceptedSteps: 0, coinsEarned: 0 });
      expect(days[4]).toEqual({ date: '2024-01-05', acceptedSteps: 1234, coinsEarned: 1 });
      expect(days[89]!.date).toBe(to);
      expect(days.filter((d) => d.acceptedSteps > 0)).toHaveLength(1);
    });

    it('rejects a 91-day range with 400', async () => {
      const u = await newUser();
      const from = '2024-01-01';
      const res = await range(u, from, isoDay(90, Date.parse(from)));
      expect(res.statusCode).toBe(400);
    });

    it('rejects from after to with 400', async () => {
      const u = await newUser();
      expect((await range(u, '2024-02-02', '2024-02-01')).statusCode).toBe(400);
    });
  });

  describe('summary stats', () => {
    it('returns zeros for a new user', async () => {
      const u = await newUser();
      const res = await app.inject({ method: 'GET', url: '/stats/summary', headers: u.headers });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        lifetimeSteps: 0,
        lifetimeCoinsEarned: 0,
        totalCoinsRedeemed: 0,
        currentStreakDays: 0,
      });
    });

    it('sums steps and Coins, nets refunds from redemptions, and computes the streak (8.4)', async () => {
      const u = await newUser();
      const now = new Date('2024-06-15T12:00:00Z');
      await counter(u.id, '2024-06-15', 3000, 3);
      await counter(u.id, '2024-06-14', 2000, 2);
      await counter(u.id, '2024-06-13', 0, 0); // no coins: breaks the streak
      await counter(u.id, '2024-06-12', 5000, 5);
      await tx(u.id, 3, 'earn', 'e1');
      await tx(u.id, 2, 'earn', 'e2');
      await tx(u.id, 5, 'earn', 'e3');
      await tx(u.id, -7, 'redeem', 'r1');
      await tx(u.id, 4, 'refund', 'f1');
      await tx(u.id, 100, 'adjustment', 'a1'); // not counted as earned
      const s = await getSummaryStats(pool as unknown as Db, u.id, now);
      expect(s).toEqual({
        lifetimeSteps: 10000,
        lifetimeCoinsEarned: 10,
        totalCoinsRedeemed: 3,
        currentStreakDays: 2,
      });
    });
  });

  describe('account deletion', () => {
    it('scrubs personal data and removes tokens, identities and settings (8.5)', async () => {
      const u = await newUser();
      await pool.query(`UPDATE users SET avatar_url = 'https://example.com/a.png' WHERE id = $1`, [u.id]);
      await pool.query(`INSERT INTO device_tokens (user_id, token, platform) VALUES ($1, $2, 'ios')`, [
        u.id,
        `tok-${u.id}`,
      ]);
      await pool.query(`INSERT INTO social_identities (user_id, provider, subject) VALUES ($1, 'google', $2)`, [
        u.id,
        `sub-${u.id}`,
      ]);
      await pool.query(`INSERT INTO notification_settings (user_id) VALUES ($1)`, [u.id]);

      const res = await app.inject({ method: 'DELETE', url: '/profile', headers: u.headers });
      expect(res.statusCode).toBe(204);

      const user = (await pool.query(`SELECT * FROM users WHERE id = $1`, [u.id])).rows[0];
      expect(user.email).toBeNull();
      expect(user.password_hash).toBeNull();
      expect(user.display_name).toBeNull();
      expect(user.avatar_url).toBeNull();
      expect(user.deleted_at).not.toBeNull();

      for (const table of ['device_tokens', 'social_identities', 'notification_settings']) {
        const r = await pool.query(`SELECT count(*)::int AS c FROM ${table} WHERE user_id = $1`, [u.id]);
        expect(r.rows[0].c).toBe(0);
      }
      const tokens = await pool.query(`SELECT revoked_at FROM refresh_tokens WHERE user_id = $1`, [u.id]);
      expect(tokens.rows.every((r) => r.revoked_at !== null)).toBe(true);
    });

    it('retains ledger rows, no longer linked to personal data (8.7)', async () => {
      const u = await newUser();
      await tx(u.id, 5, 'earn', 'k1');
      await tx(u.id, -2, 'redeem', 'k2');
      await app.inject({ method: 'DELETE', url: '/profile', headers: u.headers });

      const rows = await pool.query(
        `SELECT t.amount, t.type, u.email, u.display_name, u.avatar_url
           FROM transactions t JOIN users u ON u.id = t.user_id WHERE t.user_id = $1 ORDER BY t.amount`,
        [u.id],
      );
      expect(rows.rows.map((r) => r.amount)).toEqual([-2, 5]);
      for (const r of rows.rows) {
        expect(r.email).toBeNull();
        expect(r.display_name).toBeNull();
        expect(r.avatar_url).toBeNull();
      }
      const w = await pool.query(`SELECT count(*)::int AS c FROM wallets WHERE user_id = $1`, [u.id]);
      expect(w.rows[0].c).toBe(1);
    });

    it('prevents the deleted user from logging in, refreshing or fetching the profile', async () => {
      const u = await newUser();
      await app.inject({ method: 'DELETE', url: '/profile', headers: u.headers });

      const login = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: u.email, password: 'password123' },
      });
      expect(login.statusCode).toBe(401);
      const refresh = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken: u.refreshToken },
      });
      expect(refresh.statusCode).toBe(401);
      const profile = await app.inject({ method: 'GET', url: '/profile', headers: u.headers });
      expect(profile.statusCode).toBe(401);
    });

    it('allows the email to be registered again after deletion', async () => {
      const u = await newUser();
      await app.inject({ method: 'DELETE', url: '/profile', headers: u.headers });
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: u.email, password: 'password123', displayName: 'Again' },
      });
      expect(res.statusCode).toBe(201);
    });

    it('is harmless when deleting twice', async () => {
      const u = await newUser();
      const first = await app.inject({ method: 'DELETE', url: '/profile', headers: u.headers });
      const before = (await pool.query(`SELECT deleted_at FROM users WHERE id = $1`, [u.id])).rows[0].deleted_at;
      const second = await app.inject({ method: 'DELETE', url: '/profile', headers: u.headers });
      expect(first.statusCode).toBe(204);
      expect(second.statusCode).toBe(204);
      const after = (await pool.query(`SELECT deleted_at FROM users WHERE id = $1`, [u.id])).rows[0].deleted_at;
      expect(after.getTime()).toBe(before.getTime());
    });
  });
});
