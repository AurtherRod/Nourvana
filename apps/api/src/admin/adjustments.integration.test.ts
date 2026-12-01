/**
 * Integration tests for manual Coin adjustments (Requirements 19.1-19.6).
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
import { InMemoryRateLimiter } from '../rate-limit.js';
import { requiresSuperAdmin } from './adjustments.js';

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

describe('requiresSuperAdmin', () => {
  it('is true only above 10,000 in absolute value', () => {
    expect(requiresSuperAdmin(10_000)).toBe(false);
    expect(requiresSuperAdmin(-10_000)).toBe(false);
    expect(requiresSuperAdmin(10_001)).toBe(true);
    expect(requiresSuperAdmin(-10_001)).toBe(true);
  });
});

describeDb('admin coin adjustments', () => {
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

  async function mkUser(role = 'user', balance = 0) {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, 'active', 'HASH', true) RETURNING id`,
      [`adj${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [rows[0]!.id, balance]);
    return rows[0]!.id;
  }
  async function actor(role: string) {
    const id = await mkUser(role);
    const token = await signAccessToken(SECRET, { userId: id, scope: 'admin' });
    return { id, headers: { authorization: `Bearer ${token}` } };
  }
  const post = (target: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: 'POST', url: `/admin/users/${target}/adjustments`, headers, payload: payload as object });
  const balanceOf = async (id: string) =>
    (await pool.query<{ balance: number }>(`SELECT balance FROM wallets WHERE user_id = $1`, [id])).rows[0]!.balance;
  const count = async (table: string, where: string, arg: string) =>
    Number((await pool.query(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, [arg])).rows[0].n);
  const REASON = 'Goodwill credit';

  it('credits and debits with one adjustment Transaction and Audit_Entry each (19.1)', async () => {
    const a = await actor('admin');
    const target = await mkUser('user', 100);
    const res = await post(target, a.headers, { amount: 50, reason: REASON, idempotencyKey: 'k1' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ balance: 150, transaction: { amount: 50, type: 'adjustment' } });
    const debit = await post(target, a.headers, { amount: -30, reason: REASON, idempotencyKey: 'k2' });
    expect(debit.json().balance).toBe(120);
    expect(await balanceOf(target)).toBe(120);
    expect(await count('transactions', `user_id = $1 AND type = 'adjustment'`, target)).toBe(2);
    const audits = await pool.query(
      `SELECT * FROM audit_entries WHERE target_id = $1 AND action_type = 'coin_adjustment' ORDER BY created_at`,
      [target],
    );
    expect(audits.rows).toHaveLength(2);
    expect(audits.rows[0].admin_id).toBe(a.id);
    expect(audits.rows[0].reason).toBe(REASON);
    expect(audits.rows[0].after_value).toMatchObject({ balance: 150, amount: 50 });
  });

  it('rejects zero amount, bad reason, missing key and non-admin callers (19.2)', async () => {
    const a = await actor('admin');
    const target = await mkUser();
    const ok = { amount: 5, reason: REASON, idempotencyKey: 'v' };
    expect((await post(target, a.headers, { ...ok, amount: 0 })).statusCode).toBe(400);
    expect((await post(target, a.headers, { ...ok, amount: 1.5 })).statusCode).toBe(400);
    expect((await post(target, a.headers, { ...ok, reason: 'abcd' })).statusCode).toBe(400);
    expect((await post(target, a.headers, { ...ok, reason: 'x'.repeat(501) })).statusCode).toBe(400);
    const noReason = { amount: ok.amount, idempotencyKey: ok.idempotencyKey };
    expect((await post(target, a.headers, noReason)).statusCode).toBe(400);
    const support = await actor('support');
    expect((await post(target, support.headers, ok)).statusCode).toBe(403);
    expect(await count('transactions', 'user_id = $1', target)).toBe(0);
  });

  it('rejects an overdraft with 409 and leaves wallet, ledger and audit unchanged (19.3)', async () => {
    const a = await actor('admin');
    const target = await mkUser('user', 10);
    const res = await post(target, a.headers, { amount: -11, reason: REASON, idempotencyKey: 'od' });
    expect(res.statusCode).toBe(409);
    expect(await balanceOf(target)).toBe(10);
    expect(await count('transactions', 'user_id = $1', target)).toBe(0);
    expect(await count('audit_entries', 'target_id = $1', target)).toBe(0);
  });

  it('requires Super_Admin above 10,000 Coins in either direction (19.4)', async () => {
    const a = await actor('admin');
    const sa = await actor('super_admin');
    const target = await mkUser('user', 20_000);
    expect((await post(target, a.headers, { amount: 10_001, reason: REASON, idempotencyKey: 'b1' })).statusCode).toBe(403);
    expect((await post(target, a.headers, { amount: -10_001, reason: REASON, idempotencyKey: 'b2' })).statusCode).toBe(403);
    expect((await post(target, a.headers, { amount: 10_000, reason: REASON, idempotencyKey: 'b3' })).statusCode).toBe(200);
    expect((await post(target, sa.headers, { amount: 10_001, reason: REASON, idempotencyKey: 'b4' })).statusCode).toBe(200);
    expect(await balanceOf(target)).toBe(40_001);
  });

  it('exposes no route to update or delete a Transaction (19.5)', async () => {
    const a = await actor('admin');
    const target = await mkUser();
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const res = await app.inject({ method, url: `/admin/users/${target}/adjustments`, headers: a.headers, payload: {} });
      expect(res.statusCode).toBe(404);
    }
    const res = await app.inject({ method: 'DELETE', url: `/admin/transactions/${target}`, headers: a.headers });
    expect(res.statusCode).toBe(404);
  });

  it('returns the original Transaction for a repeated key from the same admin (19.6)', async () => {
    const a1 = await actor('admin');
    const a2 = await actor('admin');
    const target = await mkUser('user', 0);
    const body = { amount: 25, reason: REASON, idempotencyKey: 'same' };
    const first = await post(target, a1.headers, body);
    const again = await post(target, a1.headers, body);
    expect(again.statusCode).toBe(200);
    expect(again.json().transaction.id).toBe(first.json().transaction.id);
    expect(await balanceOf(target)).toBe(25);
    expect(await count('transactions', `user_id = $1 AND type = 'adjustment'`, target)).toBe(1);
    expect(await count('audit_entries', `target_id = $1 AND action_type = 'coin_adjustment'`, target)).toBe(1);
    // A different Administrator using the same key string is a separate adjustment.
    const other = await post(target, a2.headers, body);
    expect(other.json().transaction.id).not.toBe(first.json().transaction.id);
    expect(await balanceOf(target)).toBe(50);
  });
});
