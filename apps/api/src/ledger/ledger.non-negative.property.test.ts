/**
 * Property test for Ledger non-negative balance.
 * Runs in a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { recordTransaction, type LedgerEntryInput } from './service.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `lp_${randomBytes(6).toString('hex')}`;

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

type Proposed = Pick<LedgerEntryInput, 'amount' | 'type'>;

const proposedArb: fc.Arbitrary<Proposed> = fc.oneof(
  fc.integer({ min: 1, max: 60 }).map((amount) => ({ amount, type: 'earn' as const })),
  fc.integer({ min: 1, max: 60 }).map((amount) => ({ amount, type: 'refund' as const })),
  fc.integer({ min: 1, max: 60 }).map((amount) => ({ amount: -amount, type: 'redeem' as const })),
  fc
    .integer({ min: -60, max: 60 })
    .filter((a) => a !== 0)
    .map((amount) => ({ amount, type: 'adjustment' as const })),
);

describeDb('ledger non-negative balance (property)', () => {
  let pool: pg.Pool;
  let db: Db;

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
  });

  afterAll(async () => {
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  const balanceOf = async (id: string) =>
    (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [id])).rows[0].balance as number;
  const countOf = async (id: string) =>
    (await pool.query('SELECT count(*)::int AS n FROM transactions WHERE user_id = $1', [id])).rows[0].n as number;

  // Feature: steps-rewards-app, Property 8: A Wallet balance never goes negative
  it('rejects entries that would drop the balance below 0 (wallet unchanged) and applies all others', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 100 }),
        fc.array(proposedArb, { minLength: 1, maxLength: 8 }),
        async (initial, proposals) => {
          const { rows } = await pool.query(`INSERT INTO users (role) VALUES ('user') RETURNING id`);
          const userId = rows[0].id as string;
          await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [userId, initial]);

          let expected = initial;
          let applied = 0;
          for (const p of proposals) {
            const before = await balanceOf(userId);
            const rowsBefore = await countOf(userId);
            if (expected + p.amount < 0) {
              const err = await recordTransaction(db, { userId, ...p }).catch((e) => e);
              expect(err).toBeInstanceOf(AppError);
              expect(err.code).toBe('INSUFFICIENT_BALANCE');
              expect(await balanceOf(userId)).toBe(before);
              expect(await countOf(userId)).toBe(rowsBefore);
            } else {
              const res = await recordTransaction(db, { userId, ...p });
              expected += p.amount;
              applied += 1;
              expect(res.balance).toBe(expected);
              expect(await balanceOf(userId)).toBe(expected);
            }
            expect(await balanceOf(userId)).toBeGreaterThanOrEqual(0);
          }
          expect(await countOf(userId)).toBe(applied);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
