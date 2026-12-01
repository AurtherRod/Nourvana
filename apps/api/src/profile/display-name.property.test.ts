/**
 * Property 14: Display name validation is enforced consistently.
 * Validates: Requirements 8.2, 8.3, 17.1, 17.2
 *
 * Pure checks cover the shared DisplayNameSchema, validateDisplayName and the admin edit schema.
 * The endpoint check runs PATCH /profile against a throwaway schema (skipped without DATABASE_URL).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminEditProfileRequestSchema, DisplayNameSchema } from '@fitbro/shared';
import { buildApp } from '../app.js';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { InMemoryRateLimiter } from '../rate-limit.js';
import { validateDisplayName } from './validation.js';

/** Strings centered on the 1..50 boundary, including empty, unicode and whitespace-only values. */
const candidate = fc.oneof(
  fc.string({ minLength: 0, maxLength: 120 }),
  fc.integer({ min: 0, max: 60 }).chain((n) => fc.string({ unit: 'grapheme-ascii', minLength: n, maxLength: n })),
  fc.integer({ min: 0, max: 60 }).map((n) => ' '.repeat(n)),
  fc.integer({ min: 0, max: 60 }).chain((n) => fc.string({ unit: 'binary', minLength: n, maxLength: n })),
);
const expected = (s: string) => s.length >= 1 && s.length <= 50;

describe('Property 14: display name validation (pure)', () => {
  // Feature: steps-rewards-app, Property 14: Display name validation is enforced consistently
  it('shared schema, validateDisplayName and admin schema accept iff length is 1..50', () => {
    fc.assert(
      fc.property(candidate, (s) => {
        const ok = expected(s);
        expect(DisplayNameSchema.safeParse(s).success).toBe(ok);
        expect(AdminEditProfileRequestSchema.safeParse({ displayName: s }).success).toBe(ok);
        if (ok) {
          expect(validateDisplayName(s)).toBe(s);
        } else {
          try {
            validateDisplayName(s);
            expect.unreachable('should have thrown');
          } catch (e) {
            expect(e).toBeInstanceOf(AppError);
            expect((e as AppError).statusCode).toBe(400);
            expect((e as AppError).fields?.[0]?.path).toBe('displayName');
          }
        }
      }),
      { numRuns: 500 },
    );
  });

  it('rejects non-string values', () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined)), (v) => {
        expect(DisplayNameSchema.safeParse(v).success).toBe(false);
        expect(() => validateDisplayName(v)).toThrow(AppError);
      }),
      { numRuns: 100 },
    );
  });
});

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `dn_${randomBytes(6).toString('hex')}`;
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

describeDb('Property 14: display name validation (PATCH /profile)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let token: string;
  let current = 'Original';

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
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'dn@example.com', password: 'password123', displayName: current },
    });
    token = res.json().accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  // Feature: steps-rewards-app, Property 14: Display name validation is enforced consistently
  it('PATCH /profile accepts iff length is 1..50 and leaves the name unchanged on rejection', async () => {
    // Postgres text cannot hold NUL, so exclude it from the endpoint run.
    const safe = candidate.filter((s) => !s.includes('\u0000'));
    await fc.assert(
      fc.asyncProperty(safe, async (s) => {
        const res = await app.inject({
          method: 'PATCH',
          url: '/profile',
          headers: { authorization: `Bearer ${token}` },
          payload: { displayName: s },
        });
        if (expected(s)) {
          expect(res.statusCode).toBe(200);
          expect(res.json().displayName).toBe(s);
          current = s;
        } else {
          expect(res.statusCode).toBe(400);
        }
        const { rows } = await pool.query('SELECT display_name FROM users WHERE email = $1', ['dn@example.com']);
        expect(rows[0].display_name).toBe(current);
      }),
      { numRuns: 100 },
    );
  });
});
