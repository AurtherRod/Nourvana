/**
 * Integration tests for the Wallet and Ledger service (Requirements 6.1-6.7).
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
import { withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { appendTransaction, recordTransaction } from './service.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `lt_${randomBytes(6).toString('hex')}`;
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

describeDb('wallet and ledger', () => {
  let pool: pg.Pool;
  let db: Db;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;

  async function newUser(): Promise<{ id: string; token: string }> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `ledger${(n += 1)}@example.com`, password: 'password123', displayName: 'Tester' },
    });
    const body = res.json();
    return { id: body.user.id, token: body.accessToken };
  }
  const balanceOf = async (id: string) =>
    (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [id])).rows[0].balance as number;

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
    db = pool as unknown as Db;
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

  it('applies entries to the balance and rejects overdrafts leaving the wallet unchanged (6.2, 6.3)', async () => {
    const u = await newUser();
    await recordTransaction(db, { userId: u.id, amount: 10, type: 'earn' });
    const err = await recordTransaction(db, { userId: u.id, amount: -11, type: 'redeem' }).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe('INSUFFICIENT_BALANCE');
    expect(await balanceOf(u.id)).toBe(10);
    const rows = await pool.query('SELECT count(*)::int AS n FROM transactions WHERE user_id = $1', [u.id]);
    expect(rows.rows[0].n).toBe(1);
  });

  it('serializes concurrent entries on one wallet (6.6)', async () => {
    const u = await newUser();
    await Promise.all(Array.from({ length: 20 }, () => recordTransaction(db, { userId: u.id, amount: 3, type: 'earn' })));
    expect(await balanceOf(u.id)).toBe(60);
  });

  it('composes into a caller transaction and rolls back with it (reusable client)', async () => {
    const u = await newUser();
    await withTransaction(db, (tx) => appendTransaction(tx, { userId: u.id, amount: 5, type: 'earn' }));
    await withTransaction(db, async (tx) => {
      await appendTransaction(tx, { userId: u.id, amount: 5, type: 'earn' });
      throw new Error('abort');
    }).catch(() => undefined);
    expect(await balanceOf(u.id)).toBe(5);
  });

  it('returns the existing entry for a repeated idempotency key (no second effect)', async () => {
    const u = await newUser();
    const a = await recordTransaction(db, { userId: u.id, amount: 7, type: 'adjustment', idempotencyKey: 'k1' });
    const b = await recordTransaction(db, { userId: u.id, amount: 7, type: 'adjustment', idempotencyKey: 'k1' });
    expect(b.duplicate).toBe(true);
    expect(b.transaction.id).toBe(a.transaction.id);
    expect(await balanceOf(u.id)).toBe(7);
  });

  it('serves wallet and paginated history, newest first, requiring auth (6.4, 6.5)', async () => {
    const u = await newUser();
    for (let i = 1; i <= 3; i += 1) await recordTransaction(db, { userId: u.id, amount: i, type: 'earn' });
    await recordTransaction(db, { userId: u.id, amount: -2, type: 'redeem' });
    const headers = { authorization: `Bearer ${u.token}` };

    expect((await app.inject({ method: 'GET', url: '/wallet' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/wallet/transactions' })).statusCode).toBe(401);

    const w = await app.inject({ method: 'GET', url: '/wallet', headers });
    expect(w.json()).toEqual({ balance: 4, lifetimeCoinsEarned: 6, dailyCap: expect.any(Number) });

    const p1 = (await app.inject({ method: 'GET', url: '/wallet/transactions?pageSize=3', headers })).json();
    expect(p1.total).toBe(4);
    expect(p1.items.map((t: { amount: number }) => t.amount)).toEqual([-2, 3, 2]);
    const p2 = (await app.inject({ method: 'GET', url: '/wallet/transactions?pageSize=3&page=2', headers })).json();
    expect(p2.items.map((t: { amount: number }) => t.amount)).toEqual([1]);

    const tooBig = await app.inject({ method: 'GET', url: '/wallet/transactions?pageSize=51', headers });
    expect(tooBig.statusCode).toBe(400);
  });

  it('has no update or delete path for transactions (6.1, 6.7)', async () => {
    const u = await newUser();
    const { transaction } = await recordTransaction(db, { userId: u.id, amount: 1, type: 'earn' });
    await expect(pool.query('UPDATE transactions SET amount = 99 WHERE id = $1', [transaction.id])).rejects.toThrow();
    await expect(pool.query('DELETE FROM transactions WHERE id = $1', [transaction.id])).rejects.toThrow();
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const res = await app.inject({ method, url: `/wallet/transactions/${transaction.id}` });
      expect(res.statusCode).toBe(404);
    }
  });
});
