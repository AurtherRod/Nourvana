/**
 * Integration tests for checkSuspension (Requirement 4.12).
 * Runs in a throwaway schema built from apps/api/migrations; skipped when DATABASE_URL is unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../db.js';
import { checkSuspension } from './suspension-watcher.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `sw_${randomBytes(6).toString('hex')}`;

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

describeDb('checkSuspension', () => {
  let pool: pg.Pool;
  let db: Db;
  const NOW = new Date('2024-06-10T12:00:00.000Z');
  let seq = 0;

  async function newUser(): Promise<string> {
    const r = await pool.query(`INSERT INTO users (email) VALUES ($1) RETURNING id`, [
      `sw${(seq += 1)}@example.com`,
    ]);
    return r.rows[0].id as string;
  }
  async function addFlagged(userId: string, count: number, receivedAt: Date): Promise<void> {
    for (let i = 0; i < count; i += 1) {
      const start = new Date(receivedAt.getTime() - 120_000 - (seq += 1) * 1000);
      await pool.query(
        `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source,
                                  status, reason_code, received_at)
         VALUES ($1, 'dev', $2, $3, 10, 'test', 'flagged', 'tamper_indicator', $4)`,
        [userId, start, new Date(start.getTime() + 60_000), receivedAt],
      );
    }
  }
  const suspensionCount = async (id: string) =>
    Number((await pool.query('SELECT count(*) FROM suspensions WHERE user_id = $1', [id])).rows[0].count);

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

  it('does not suspend at 4 flagged records in 7 days', async () => {
    const u = await newUser();
    await addFlagged(u, 4, new Date(NOW.getTime() - 3600_000));
    expect(await checkSuspension(db, u, NOW)).toEqual({ flaggedCount: 4, suspended: false });
    expect(await suspensionCount(u)).toBe(0);
  });

  it('suspends at 5 flagged records in 7 days', async () => {
    const u = await newUser();
    await addFlagged(u, 5, new Date(NOW.getTime() - 3600_000));
    expect(await checkSuspension(db, u, NOW)).toEqual({ flaggedCount: 5, suspended: true });
    const row = (await pool.query('SELECT status, source FROM suspensions WHERE user_id = $1', [u])).rows[0];
    expect(row).toEqual({ status: 'pending_review', source: 'automatic' });
  });

  it('excludes records older than 7 days', async () => {
    const u = await newUser();
    await addFlagged(u, 4, new Date(NOW.getTime() - 3600_000));
    await addFlagged(u, 3, new Date(NOW.getTime() - 7 * 86_400_000 - 1000));
    expect(await checkSuspension(db, u, NOW)).toEqual({ flaggedCount: 4, suspended: false });
    expect(await suspensionCount(u)).toBe(0);
  });

  it('does not create a duplicate suspension when one is already active', async () => {
    const u = await newUser();
    await addFlagged(u, 6, new Date(NOW.getTime() - 3600_000));
    expect((await checkSuspension(db, u, NOW)).suspended).toBe(true);
    expect(await checkSuspension(db, u, NOW)).toEqual({ flaggedCount: 6, suspended: false });
    expect(await suspensionCount(u)).toBe(1);
  });
});
