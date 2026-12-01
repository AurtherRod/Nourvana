/**
 * CSV serialization unit tests and user export integration tests (Requirement 25.1-25.5).
 * Integration part skipped when DATABASE_URL is unset or unreachable.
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
import { parseCsv, parseCsvUnprefixed, prefixFormula, toCsv, unprefixFormula } from './csv.js';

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

describe('csv serialization', () => {
  it('prefixes formula triggers, tab and CR', () => {
    for (const c of ['=1+1', '+1', '-1', '@x', '\tx', '\rx']) expect(prefixFormula(c)).toBe(`'${c}`);
    expect(prefixFormula('abc')).toBe('abc');
  });

  it('escapes commas, quotes and line breaks per RFC 4180 with CRLF records', () => {
    expect(toCsv([['a,b', 'say "hi"', 'l1\nl2', 'plain']])).toBe('"a,b","say ""hi""","l1\nl2",plain\r\n');
  });

  it('round-trips awkward values, including literal leading quotes', () => {
    const rows = [
      ['=cmd', "'=cmd", "''@x", "'plain", '', 'a"b,c\r\nd', '-5', '\t'],
      [''],
      ['x'],
    ];
    expect(parseCsvUnprefixed(toCsv(rows))).toEqual(rows);
    expect(unprefixFormula(prefixFormula("'=1"))).toBe("'=1");
  });

  it('parses a header-only file and rejects unterminated quotes', () => {
    expect(parseCsv('a,b\r\n')).toEqual([['a', 'b']]);
    expect(() => parseCsv('"abc')).toThrow();
  });
});

describeDb('GET /admin/users/export', () => {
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

  async function mkUser(o: { email?: string; name?: string; role?: string; status?: string } = {}) {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_secret)
       VALUES ($1, $2, $3, $4, 'SECRETHASH', 'MFASECRET') RETURNING id`,
      [o.email ?? `u${n}@example.com`, o.name ?? `User ${n}`, o.role ?? 'user', o.status ?? 'active'],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [rows[0]!.id]);
    return rows[0]!.id;
  }
  async function headersFor(role: string) {
    const id = await mkUser({ role });
    await pool.query(`UPDATE users SET mfa_enabled = true WHERE id = $1`, [id]);
    return { id, headers: { authorization: `Bearer ${await signAccessToken(SECRET, { userId: id, scope: 'admin' })}` } };
  }

  it('returns 403 for roles below Super_Admin and writes no audit entry', async () => {
    for (const role of ['support', 'admin']) {
      const { headers } = await headersFor(role);
      const res = await app.inject({ method: 'GET', url: '/admin/users/export', headers });
      expect(res.statusCode).toBe(403);
    }
    const { rows } = await pool.query(`SELECT 1 FROM audit_entries WHERE action_type = 'user.export'`);
    expect(rows).toHaveLength(0);
  });

  it('exports filtered users as escaped, formula-safe UTF-8 CSV and audits filters and row count', async () => {
    const { id: adminId, headers } = await headersFor('super_admin');
    const tag = `xp${randomBytes(3).toString('hex')}`;
    const evil = await mkUser({ email: `${tag}.a@example.com`, name: `=SUM(A1), "q"` });
    await mkUser({ email: `${tag}.b@example.com`, name: `Zoë ${tag}\nline2`, status: 'suspended' });
    await mkUser({ email: `other@example.com`, name: 'Unrelated' });

    const res = await app.inject({ method: 'GET', url: `/admin/users/export?search=${tag}&sortBy=createdAt&sortDir=asc`, headers });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-type']).toContain('utf-8');
    const text = res.body;
    expect(text).not.toContain('SECRETHASH');
    expect(text).not.toContain('MFASECRET');
    expect(text).toContain(`"'=SUM(A1), ""q"""`);

    const rows = parseCsvUnprefixed(text);
    expect(rows[0]).toEqual([
      'id', 'email', 'displayName', 'role', 'status', 'createdAt', 'balance', 'lifetimeSteps', 'lifetimeCoinsEarned',
    ]);
    expect(rows).toHaveLength(3);
    expect(rows[1]![0]).toBe(evil);
    expect(rows[1]![2]).toBe('=SUM(A1), "q"');
    expect(rows[2]![2]).toBe(`Zoë ${tag}\nline2`);
    expect(rows[2]![4]).toBe('suspended');

    const { rows: audit } = await pool.query<{ admin_id: string; after_value: { filters: { search: string }; rowCount: number } }>(
      `SELECT admin_id, after_value FROM audit_entries WHERE action_type = 'user.export'`,
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.admin_id).toBe(adminId);
    expect(audit[0]!.after_value.rowCount).toBe(2);
    expect(audit[0]!.after_value.filters.search).toBe(tag);
  });

  it('paginates internally past one page of 100 rows', async () => {
    const { headers } = await headersFor('super_admin');
    const tag = `pg${randomBytes(3).toString('hex')}`;
    await pool.query(
      `INSERT INTO users (email, display_name, password_hash)
       SELECT $1 || i || '@example.com', 'Bulk ' || i, 'H' FROM generate_series(1, 105) i`,
      [tag],
    );
    const res = await app.inject({ method: 'GET', url: `/admin/users/export?search=${tag}`, headers });
    expect(res.statusCode).toBe(200);
    const rows = parseCsv(res.body);
    expect(rows).toHaveLength(106);
    expect(new Set(rows.slice(1).map((r) => r[0])).size).toBe(105);
  });
});
