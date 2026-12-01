/**
 * Property test for adjustment idempotency.
 * Skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../db.js';
import { applyAdjustment } from './adjustments.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `pf_${randomBytes(6).toString('hex')}`;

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

describeDb('adjustment idempotency (property)', () => {
  let pool: pg.Pool;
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
  });

  afterAll(async () => {
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  async function mkUser(role: string, balance = 0): Promise<string> {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, 'active', 'HASH', true) RETURNING id`,
      [`idem${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [rows[0]!.id, balance]);
    return rows[0]!.id;
  }

  const num = async (sql: string, arg: string) => Number((await pool.query(sql, [arg])).rows[0].n);
  const balanceOf = async (id: string) =>
    Number((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [id])).rows[0].balance);
  const txCount = (id: string) =>
    num(`SELECT count(*) AS n FROM transactions WHERE user_id = $1 AND type = 'adjustment'`, id);
  const auditCount = (id: string) =>
    num(`SELECT count(*) AS n FROM audit_entries WHERE target_id = $1 AND action_type = 'coin_adjustment'`, id);

  // Feature: steps-rewards-app, Property 19: Adjustment idempotency key prevents duplicate Transactions
  // **Validates: Requirements 19.6**
  it('repeating an (admin, key) returns the original Transaction and changes nothing', async () => {
    const db = pool as unknown as Db;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5000 }),
        fc.boolean(),
        fc.integer({ min: 1, max: 5 }),
        fc.boolean(),
        fc.stringMatching(/^[a-zA-Z0-9_-]{1,40}$/),
        async (magnitude, credit, repeats, concurrent, key) => {
          const amount = credit ? magnitude : -magnitude;
          const adminId = await mkUser('admin');
          const otherAdminId = await mkUser('admin');
          const target = await mkUser('user', 12000);
          const input = (id: string) => ({
            adminId: id,
            adminRole: 'admin' as const,
            userId: target,
            amount,
            reason: 'Goodwill credit',
            idempotencyKey: key,
          });

          const first = await applyAdjustment(db, input(adminId));
          expect(first.duplicate).toBe(false);
          const afterFirst = await balanceOf(target);
          expect(afterFirst).toBe(12000 + amount);

          const calls = Array.from({ length: repeats }, () => () => applyAdjustment(db, input(adminId)));
          const results = concurrent
            ? await Promise.all(calls.map((c) => c()))
            : await (async () => {
                const out = [];
                for (const c of calls) out.push(await c());
                return out;
              })();
          for (const r of results) {
            expect(r.duplicate).toBe(true);
            expect(r.transaction.id).toBe(first.transaction.id);
            expect(r.balance).toBe(first.balance);
          }
          expect(await balanceOf(target)).toBe(afterFirst);
          expect(await txCount(target)).toBe(1);
          expect(await auditCount(target)).toBe(1);

          // A different admin with the same key is independent.
          const other = await applyAdjustment(db, input(otherAdminId));
          expect(other.duplicate).toBe(false);
          expect(other.transaction.id).not.toBe(first.transaction.id);
          expect(await balanceOf(target)).toBe(afterFirst + amount);
          expect(await txCount(target)).toBe(2);
          expect(await auditCount(target)).toBe(2);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
