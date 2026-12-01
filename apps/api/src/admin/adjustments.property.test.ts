/**
 * Property tests for adjustment magnitude gating.
 * Skipped (endpoint part) when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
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

const amountArb = fc
  .integer({ min: 1, max: 50_000 })
  .chain((m) => fc.boolean().map((neg) => (neg ? -m : m)));

// Feature: steps-rewards-app, Property 18: Coin adjustments requiring Super_Admin are gated by magnitude
// **Validates: Requirements 19.4**
describe('Property 18: adjustment magnitude gating (pure)', () => {
  it('requiresSuperAdmin is true iff |amount| > 10,000', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (amount) => {
        expect(requiresSuperAdmin(amount)).toBe(Math.abs(amount) > 10_000);
      }),
      { numRuns: 200 },
    );
  });
});

describeDb('Property 18: adjustment magnitude gating (endpoint)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;
  let k = 0;
  const actors: Record<'admin' | 'super_admin', { authorization: string }> = {} as never;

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
    for (const role of ['admin', 'super_admin'] as const) {
      const id = await mkUser(role);
      const token = await signAccessToken(SECRET, { userId: id, scope: 'admin' });
      actors[role] = { authorization: `Bearer ${token}` };
    }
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
      [`p18_${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [rows[0]!.id, balance]);
    return rows[0]!.id;
  }
  const balanceOf = async (id: string) =>
    Number((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [id])).rows[0].balance);

  it('accepts |amount| > 10,000 only for Super_Admin; everything else is accepted', async () => {
    await fc.assert(
      fc.asyncProperty(amountArb, fc.constantFrom('admin', 'super_admin' as const), async (amount, role) => {
        const start = 100_000;
        const target = await mkUser('user', start);
        k += 1;
        const res = await app.inject({
          method: 'POST',
          url: `/admin/users/${target}/adjustments`,
          headers: actors[role as 'admin' | 'super_admin'],
          payload: { amount, reason: 'Property test adjustment', idempotencyKey: `p18-${k}` },
        });
        if (Math.abs(amount) > 10_000 && role !== 'super_admin') {
          expect(res.statusCode).toBe(403);
          expect(await balanceOf(target)).toBe(start);
        } else {
          expect(res.statusCode).toBe(200);
          expect(await balanceOf(target)).toBe(start + amount);
        }
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
