/**
 * Integration tests for POST /steps (Requirements 3.8, 4.1, 5.5, 13.2).
 * Runs in a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import type { Db } from '../db.js';
import type { Notifier } from '../notifications/types.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `st_${randomBytes(6).toString('hex')}`;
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

interface Interval {
  startTime: string;
  endTime: string;
  steps: number;
  dataSource: 'healthkit';
  deviceId: string;
  manualEntry: boolean;
  tamperIndicator: boolean;
}

// Midnight UTC yesterday: every test interval lies in the past on a single UTC day.
const BASE = new Date();
BASE.setUTCHours(0, 0, 0, 0);
BASE.setTime(BASE.getTime() - 86_400_000);

/** One-hour interval starting `hour` hours after BASE (so steps up to 14,400 stay under 4 steps/s). */
function iv(hour: number, steps: number, over: Partial<Interval> = {}): Interval {
  const start = BASE.getTime() + hour * 3_600_000;
  return {
    startTime: new Date(start).toISOString(),
    endTime: new Date(start + 3_600_000).toISOString(),
    steps,
    dataSource: 'healthkit',
    deviceId: 'dev-1',
    manualEntry: false,
    tamperIndicator: false,
    ...over,
  };
}

describeDb('POST /steps integration', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;
  const calls: Array<{ kind: 'earned' | 'cap'; userId: string; coins?: number }> = [];
  const notifier: Notifier = {
    coinsEarned: async (userId, coins) => void calls.push({ kind: 'earned', userId, coins }),
    dailyCapReached: async (userId) => void calls.push({ kind: 'cap', userId }),
  };

  async function newUser(): Promise<{ id: string; headers: { authorization: string } }> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `steps${(n += 1)}@example.com`, password: 'password123', displayName: 'Walker' },
    });
    const body = res.json();
    return { id: body.user.id, headers: { authorization: `Bearer ${body.accessToken}` } };
  }
  const submit = (u: { headers: { authorization: string } }, intervals: unknown[]) =>
    app.inject({ method: 'POST', url: '/steps', headers: u.headers, payload: { intervals } });
  const balanceOf = async (id: string) =>
    (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [id])).rows[0].balance as number;
  const count = async (table: string, id: string) =>
    Number((await pool.query(`SELECT count(*) FROM ${table} WHERE user_id = $1`, [id])).rows[0].count);
  const earnTx = async (id: string) =>
    (await pool.query(`SELECT amount, type, reference FROM transactions WHERE user_id = $1 ORDER BY created_at, id`, [id]))
      .rows as Array<{ amount: number; type: string; reference: string | null }>;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    // Nourvana points replace steps-to-coins; these tests exercise the legacy engine directly.
    await admin.query("UPDATE system_config SET scoring_mode = 'legacy'");
    // Pin the Earning_Rate and Daily_Cap so expectations do not depend on defaults.
    await admin.query(`UPDATE system_config SET earning_rate = 1000, daily_cap = 10 WHERE id = 1`);
    await admin.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
    const db = pool as unknown as Db;
    app = buildApp({
      db, nodeEnv: 'test', logSink: () => undefined, notifier, auth: { db, jwtSecret: SECRET },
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

  describe('auth and payload validation', () => {
    it('returns 401 without a valid access token (13.2)', async () => {
      const payload = { intervals: [iv(1, 100)] };
      expect((await app.inject({ method: 'POST', url: '/steps', payload })).statusCode).toBe(401);
      const bad = await app.inject({
        method: 'POST', url: '/steps', payload, headers: { authorization: 'Bearer not-a-token' },
      });
      expect(bad.statusCode).toBe(401);
    });

    it('returns 400 with field errors for malformed payloads and stores nothing (13.2)', async () => {
      const u = await newUser();
      const bodies: unknown[] = [
        {},
        { intervals: [] },
        { intervals: [iv(1, -5)] },
        { intervals: [{ ...iv(1, 10), startTime: 'yesterday' }] },
        { intervals: [{ ...iv(1, 10), deviceId: undefined }] },
        { intervals: 'nope' },
      ];
      for (const payload of bodies) {
        const res = await app.inject({ method: 'POST', url: '/steps', headers: u.headers, payload: payload as object });
        expect(res.statusCode).toBe(400);
        expect(res.json().error?.code ?? res.json().code).toBe('VALIDATION_ERROR');
      }
      const malformedJson = await app.inject({
        method: 'POST', url: '/steps',
        headers: { ...u.headers, 'content-type': 'application/json' },
        payload: '{"intervals": [',
      });
      expect(malformedJson.statusCode).toBe(400);
      expect(await count('step_records', u.id)).toBe(0);
    });
  });

  describe('accepted path', () => {
    it('stores the record, awards floor(steps / rate) Coins and carries the remainder (4.1, 5.5)', async () => {
      const u = await newUser();
      const res = await submit(u, [iv(1, 2500)]);
      expect(res.statusCode).toBe(201);
      const [rec] = res.json().records;
      expect(rec).toMatchObject({ steps: 2500, status: 'accepted', reasonCode: null, deviceId: 'dev-1' });

      const stored = (await pool.query('SELECT status, reason_code, steps FROM step_records WHERE id = $1', [rec.id])).rows[0];
      expect(stored).toEqual({ status: 'accepted', reason_code: null, steps: 2500 });

      expect(await balanceOf(u.id)).toBe(2);
      expect(await earnTx(u.id)).toEqual([{ amount: 2, type: 'earn', reference: `step_record:${rec.id}` }]);
      expect(calls).toContainEqual({ kind: 'earned', userId: u.id, coins: 2 });

      // Remainder 500 + 600 steps => 1 more Coin.
      const res2 = await submit(u, [iv(2, 600)]);
      expect(res2.statusCode).toBe(201);
      expect(await balanceOf(u.id)).toBe(3);
    });

    it('records a zero-Coin award without a Transaction when below one Coin', async () => {
      const u = await newUser();
      expect((await submit(u, [iv(1, 400)])).statusCode).toBe(201);
      expect(await balanceOf(u.id)).toBe(0);
      expect(await count('transactions', u.id)).toBe(0);
      expect(await count('coin_awards', u.id)).toBe(1);
    });

    it('clamps to the Daily_Cap and notifies once (5.5)', async () => {
      const u = await newUser();
      await submit(u, [iv(1, 12_000)]); // 12 Coins potential, cap 10
      expect(await balanceOf(u.id)).toBe(10);
      await submit(u, [iv(3, 12_000)]);
      expect(await balanceOf(u.id)).toBe(10);
      expect(calls.filter((c) => c.kind === 'cap' && c.userId === u.id)).toHaveLength(1);
    });
  });

  describe('rejected path', () => {
    it('stores the reason code and awards nothing (4.1)', async () => {
      const u = await newUser();
      const future = new Date(Date.now() + 3_600_000);
      const cases: Array<[Interval, string]> = [
        [iv(1, 5000, { manualEntry: true }), 'manual_entry'],
        [iv(2, 20_000), 'cadence_exceeded'],
        [{ ...iv(3, 500), endTime: iv(3, 500).startTime }, 'end_not_after_start'],
        [
          { ...iv(4, 500), startTime: new Date(future.getTime() - 60_000).toISOString(), endTime: future.toISOString() },
          'future_end_time',
        ],
      ];
      const res = await submit(u, cases.map(([i]) => i));
      expect(res.statusCode).toBe(201);
      const records = res.json().records as Array<{ status: string; reasonCode: string }>;
      expect(records.map((r) => [r.status, r.reasonCode])).toEqual(cases.map(([, code]) => ['rejected', code]));

      const stored = (await pool.query(
        `SELECT status, reason_code FROM step_records WHERE user_id = $1 ORDER BY start_time`, [u.id],
      )).rows;
      expect(stored.map((r) => r.reason_code).sort()).toEqual(cases.map(([, c]) => c).sort());
      expect(await balanceOf(u.id)).toBe(0);
      expect(await count('transactions', u.id)).toBe(0);
      expect(await count('coin_awards', u.id)).toBe(0);
    });
  });

  describe('flagged path', () => {
    it('stores a flagged record, awards nothing, and suspends at 5 flagged in 7 days (4.1)', async () => {
      const u = await newUser();
      const suspensions = async () => count('suspensions', u.id);

      for (let h = 1; h <= 4; h += 1) {
        const res = await submit(u, [iv(h, 5000, { tamperIndicator: true })]);
        expect(res.statusCode).toBe(201);
        expect(res.json().records[0]).toMatchObject({ status: 'flagged', reasonCode: 'tamper_indicator' });
      }
      expect(await suspensions()).toBe(0);
      expect(await balanceOf(u.id)).toBe(0);

      await submit(u, [iv(5, 5000, { tamperIndicator: true })]);
      expect(await suspensions()).toBe(1);
      const row = (await pool.query('SELECT status, source FROM suspensions WHERE user_id = $1', [u.id])).rows[0];
      expect(row).toEqual({ status: 'pending_review', source: 'automatic' });

      expect(await balanceOf(u.id)).toBe(0);
      expect(await count('transactions', u.id)).toBe(0);
      expect(await count('coin_awards', u.id)).toBe(0);

      // Earning is suspended: a later accepted record earns nothing.
      const res = await submit(u, [iv(8, 5000)]);
      expect(res.json().records[0].status).toBe('accepted');
      expect(await balanceOf(u.id)).toBe(0);
    });
  });

  describe('duplicate handling', () => {
    it('returns the existing record with 200 and does not award twice (3.8)', async () => {
      const u = await newUser();
      const interval = iv(1, 3000);
      const first = await submit(u, [interval]);
      expect(first.statusCode).toBe(201);
      expect(await balanceOf(u.id)).toBe(3);

      const second = await submit(u, [interval]);
      expect(second.statusCode).toBe(200);
      expect(second.json().records[0]).toEqual(first.json().records[0]);

      // Same key with different step count still resolves to the original record.
      const third = await submit(u, [{ ...interval, steps: 9000 }]);
      expect(third.statusCode).toBe(200);
      expect(third.json().records[0].id).toBe(first.json().records[0].id);
      expect(third.json().records[0].steps).toBe(3000);

      expect(await count('step_records', u.id)).toBe(1);
      expect(await count('transactions', u.id)).toBe(1);
      expect(await balanceOf(u.id)).toBe(3);
    });

    it('returns 201 for a mixed batch, awarding only the new interval', async () => {
      const u = await newUser();
      const a = iv(1, 1000);
      await submit(u, [a]);
      const res = await submit(u, [a, iv(2, 1000)]);
      expect(res.statusCode).toBe(201);
      const records = res.json().records;
      expect(records).toHaveLength(2);
      expect(await count('step_records', u.id)).toBe(2);
      expect(await balanceOf(u.id)).toBe(2);
    });

    it('treats concurrent identical submissions as one record and one award', async () => {
      const u = await newUser();
      const interval = iv(1, 1000);
      const results = await Promise.all(Array.from({ length: 5 }, () => submit(u, [interval])));
      expect(results.every((r) => r.statusCode === 200 || r.statusCode === 201)).toBe(true);
      expect(new Set(results.map((r) => r.json().records[0].id)).size).toBe(1);
      expect(await count('step_records', u.id)).toBe(1);
      expect(await balanceOf(u.id)).toBe(1);
    });
  });

  describe('resulting ledger state', () => {
    it('keeps the wallet balance equal to the sum of Transactions across mixed outcomes (5.5)', async () => {
      const u = await newUser();
      await submit(u, [
        iv(1, 2500),
        iv(2, 5000, { manualEntry: true }),
        iv(3, 5000, { tamperIndicator: true }),
        iv(4, 1600),
        iv(1, 2500), // duplicate within the batch window
      ]);
      const sum = Number(
        (await pool.query('SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE user_id = $1', [u.id])).rows[0].s,
      );
      expect(await balanceOf(u.id)).toBe(sum);
      expect(sum).toBe(4); // 2500 + 1600 = 4100 accepted steps
      const w = (await app.inject({ method: 'GET', url: '/wallet', headers: u.headers })).json();
      expect(w).toMatchObject({ balance: 4, lifetimeCoinsEarned: 4, dailyCap: expect.any(Number) });
      const awards = await pool.query('SELECT count(*)::int AS n FROM coin_awards WHERE user_id = $1', [u.id]);
      expect(awards.rows[0].n).toBe(2);
    });
  });
});
