/**
 * Integration tests for admin Redemption management (Requirements 21.1-21.6).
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
import type { Notifier } from '../notifications/types.js';
import { InMemoryRateLimiter } from '../rate-limit.js';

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
const describeDb = (await reachable()) ? describe : describe.skip;

describeDb('admin redemption management', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  const notices: Array<[string, string, string | undefined]> = [];
  const notifier = {
    coinsEarned: async () => {},
    dailyCapReached: async () => {},
    redemptionStatusChanged: async (id: string, status: string, reward?: string) => {
      notices.push([id, status, reward]);
    },
  } as Notifier;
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
    app = buildApp({
      db: pool as unknown as Db,
      nodeEnv: 'test',
      logSink: () => undefined,
      rateLimiter: new InMemoryRateLimiter(),
      notifier,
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

  async function mkUser(role = 'user') {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, 'active', 'HASH', true) RETURNING id`,
      [`r${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
    return rows[0]!.id;
  }
  async function actor(role: string) {
    const id = await mkUser(role);
    const token = await signAccessToken(SECRET, { userId: id, scope: 'admin' });
    return { id, headers: { authorization: `Bearer ${token}` } };
  }
  async function mkReward(title = 'Gift Card') {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO rewards (title, description, coin_price, stock) VALUES ($1, 'd', 100, 5) RETURNING id`,
      [title],
    );
    return rows[0]!.id;
  }
  async function mkRedemption(userId: string, rewardId: string) {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO redemptions (user_id, reward_id, coin_price, idempotency_key) VALUES ($1, $2, 100, $3) RETURNING id`,
      [userId, rewardId, `k${n}`],
    );
    return rows[0]!.id;
  }
  const post = (url: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: 'POST', url, headers, payload: payload as object });
  const audits = async (target: string, type: string) =>
    (await pool.query(`SELECT * FROM audit_entries WHERE target_id = $1 AND action_type = $2`, [target, type])).rows;
  const tick = () => new Promise((r) => setTimeout(r, 20));

  it('lists with status and reward filters, paginated, Admin+ only', async () => {
    const a = await actor('admin');
    const support = await actor('support');
    const user = await mkUser();
    const rw = await mkReward('List Reward');
    const ids = [await mkRedemption(user, rw), await mkRedemption(user, rw), await mkRedemption(user, rw)];
    await pool.query(`UPDATE redemptions SET status = 'fulfilled' WHERE id = $1`, [ids[0]]);

    const all = await app.inject({ method: 'GET', url: `/admin/redemptions?rewardId=${rw}&pageSize=2`, headers: a.headers });
    expect(all.statusCode).toBe(200);
    expect(all.json()).toMatchObject({ page: 1, pageSize: 2, total: 3 });
    expect(all.json().items).toHaveLength(2);
    const pending = await app.inject({ method: 'GET', url: `/admin/redemptions?rewardId=${rw}&status=pending`, headers: a.headers });
    expect(pending.json().total).toBe(2);
    const future = await app.inject({
      method: 'GET',
      url: `/admin/redemptions?rewardId=${rw}&from=${encodeURIComponent('2999-01-01T00:00:00Z')}`,
      headers: a.headers,
    });
    expect(future.json().total).toBe(0);
    const denied = await app.inject({ method: 'GET', url: '/admin/redemptions', headers: support.headers });
    expect(denied.statusCode).toBe(403);
  });

  it('fulfills once with audit and notification; identical repeat is idempotent; different details 409', async () => {
    const a = await actor('admin');
    const user = await mkUser();
    const rw = await mkReward('Fulfill Reward');
    const id = await mkRedemption(user, rw);
    const url = `/admin/redemptions/${id}/fulfill`;
    const body = { fulfillmentDetails: { voucherCode: 'ABC-123', note: 'enjoy' } };

    const first = await post(url, a.headers, body);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ status: 'fulfilled', fulfillmentDetails: body.fulfillmentDetails });
    await tick();
    expect(notices.filter((x) => x[0] === user && x[1] === 'fulfilled')).toEqual([[user, 'fulfilled', 'Fulfill Reward']]);

    const again = await post(url, a.headers, { fulfillmentDetails: { note: 'enjoy', voucherCode: 'ABC-123' } });
    expect(again.statusCode).toBe(200);
    await tick();
    expect(await audits(id, 'redemption_fulfill')).toHaveLength(1);
    expect(notices.filter((x) => x[0] === user)).toHaveLength(1);

    const different = await post(url, a.headers, { fulfillmentDetails: { voucherCode: 'OTHER' } });
    expect(different.statusCode).toBe(409);
    expect(await audits(id, 'redemption_fulfill')).toHaveLength(1);

    expect((await post(`/admin/redemptions/${randomUuid()}/fulfill`, a.headers, body)).statusCode).toBe(404);
  });

  it('fails a pending redemption with refund, audit and notification; 409 when not pending; reason required', async () => {
    const a = await actor('admin');
    const user = await mkUser();
    const rw = await mkReward('Fail Reward');
    const id = await mkRedemption(user, rw);
    const url = `/admin/redemptions/${id}/fail`;

    expect((await post(url, a.headers, {})).statusCode).toBe(400);
    expect((await post(url, a.headers, { reason: 'bad' })).statusCode).toBe(400);

    const res = await post(url, a.headers, { reason: 'Voucher unavailable' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('refunded');
    const bal = await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [user]);
    expect(bal.rows[0].balance).toBe(100);
    const stock = await pool.query(`SELECT stock FROM rewards WHERE id = $1`, [rw]);
    expect(stock.rows[0].stock).toBe(6);
    expect(await audits(id, 'redemption_fail')).toHaveLength(1);
    await tick();
    expect(notices.filter((x) => x[0] === user && x[1] === 'failed')).toEqual([[user, 'failed', 'Fail Reward']]);

    expect((await post(url, a.headers, { reason: 'Voucher unavailable' })).statusCode).toBe(409);
    expect((await post(`/admin/redemptions/${id}/fulfill`, a.headers, { fulfillmentDetails: { note: 'x' } })).statusCode).toBe(409);

    const done = await mkRedemption(user, rw);
    await post(`/admin/redemptions/${done}/fulfill`, a.headers, { fulfillmentDetails: { note: 'x' } });
    expect((await post(`/admin/redemptions/${done}/fail`, a.headers, { reason: 'Too late now' })).statusCode).toBe(409);
    expect(await audits(done, 'redemption_fail')).toHaveLength(0);
  });
});

function randomUuid(): string {
  return '00000000-0000-4000-8000-000000000000';
}
