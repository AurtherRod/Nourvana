/**
 * Integration tests for admin reward management (Requirements 7.11, 20.1-20.7).
 * Skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { signAccessToken } from '../auth/tokens.js';
import type { Db } from '../db.js';
import { InMemoryRateLimiter } from '../rate-limit.js';
import { matchesMagicBytes } from './reward-images.js';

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

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(32)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), randomBytes(16)]);

describe('matchesMagicBytes', () => {
  it('accepts matching signatures and rejects mismatches', () => {
    expect(matchesMagicBytes(PNG, 'image/png')).toBe(true);
    expect(matchesMagicBytes(JPEG, 'image/jpeg')).toBe(true);
    expect(matchesMagicBytes(WEBP, 'image/webp')).toBe(true);
    expect(matchesMagicBytes(PNG, 'image/jpeg')).toBe(false);
    expect(matchesMagicBytes(Buffer.from('GIF89a....'), 'image/png')).toBe(false);
  });
});

describeDb('admin reward management', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let dir: string;
  let n = 0;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rewards-'));
    process.env.REWARD_IMAGE_DIR = dir;
    process.env.REWARD_IMAGE_BASE_URL = 'http://localhost:3000/uploads/rewards';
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
    rmSync(dir, { recursive: true, force: true });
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
  const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
  const audits = async (target: string, type: string) =>
    (await pool.query(`SELECT * FROM audit_entries WHERE target_id = $1 AND action_type = $2`, [target, type])).rows;
  const valid = { title: 'Coffee', description: 'A coffee voucher', coinPrice: 100, stock: 5 };
  const upload = (id: string, headers: Record<string, string>, contentType: string, bytes: Buffer) =>
    send('POST', `/admin/rewards/${id}/image`, headers, { contentType, data: bytes.toString('base64') });

  it('creates, updates and deactivates with audit before/after; role-gated', async () => {
    const a = await actor('admin');
    const create = await send('POST', '/admin/rewards', a.headers, valid);
    expect(create.statusCode).toBe(201);
    const r = create.json();
    expect(r).toMatchObject({ ...valid, active: true, redemptionCount: 0, imageUrl: null });
    expect((await audits(r.id, 'reward_create'))[0].after_value).toMatchObject({ title: 'Coffee', coinPrice: 100 });

    const upd = await send('PATCH', `/admin/rewards/${r.id}`, a.headers, { title: 'Tea', coinPrice: 150 });
    expect(upd.json()).toMatchObject({ title: 'Tea', coinPrice: 150, description: 'A coffee voucher' });
    const [e] = await audits(r.id, 'reward_update');
    expect(e.before_value).toMatchObject({ title: 'Coffee', coinPrice: 100 });
    expect(e.after_value).toMatchObject({ title: 'Tea', coinPrice: 150 });

    expect((await send('PATCH', `/admin/rewards/${r.id}`, a.headers, {})).statusCode).toBe(400);
    expect((await send('PATCH', `/admin/rewards/${r.id}`, a.headers, { stock: 1 })).statusCode).toBe(400);

    const deact = await send('POST', `/admin/rewards/${r.id}/deactivate`, a.headers);
    expect(deact.json().active).toBe(false);
    expect((await audits(r.id, 'reward_deactivate'))[0].after_value).toEqual({ active: false });

    const support = await actor('support');
    expect((await send('POST', '/admin/rewards', support.headers, valid)).statusCode).toBe(403);
    expect((await send('GET', '/admin/rewards', support.headers)).statusCode).toBe(403);
    expect((await send('PATCH', `/admin/rewards/00000000-0000-4000-8000-000000000000`, a.headers, { title: 'x' })).statusCode).toBe(404);
  });

  it('validates title, price and stock', async () => {
    const a = await actor('admin');
    const bad = async (patch: object) => (await send('POST', '/admin/rewards', a.headers, { ...valid, ...patch })).statusCode;
    expect(await bad({ title: '' })).toBe(400);
    expect(await bad({ title: 'x'.repeat(101) })).toBe(400);
    expect(await bad({ coinPrice: 0 })).toBe(400);
    expect(await bad({ coinPrice: 1.5 })).toBe(400);
    expect(await bad({ stock: -1 })).toBe(400);
    expect(await bad({ title: 'x'.repeat(100), stock: 0 })).toBe(201);
  });

  it('sets stock with a reason and audits it', async () => {
    const a = await actor('admin');
    const r = (await send('POST', '/admin/rewards', a.headers, valid)).json();
    const url = `/admin/rewards/${r.id}/stock`;
    expect((await send('PUT', url, a.headers, { stock: 9 })).statusCode).toBe(400);
    expect((await send('PUT', url, a.headers, { stock: -1, reason: 'Recount done' })).statusCode).toBe(400);
    const ok = await send('PUT', url, a.headers, { stock: 0, reason: 'Recount done' });
    expect(ok.json().stock).toBe(0);
    const [e] = await audits(r.id, 'reward_stock_set');
    expect(e.reason).toBe('Recount done');
    expect(e.before_value).toEqual({ stock: 5 });
    expect(e.after_value).toEqual({ stock: 0 });
  });

  it('lists active and inactive rewards with redemption counts, paginated', async () => {
    const a = await actor('admin');
    const r = (await send('POST', '/admin/rewards', a.headers, { ...valid, title: 'Counted' })).json();
    const u = await mkUser();
    await pool.query(
      `INSERT INTO redemptions (user_id, reward_id, coin_price, idempotency_key) VALUES ($1, $2, 100, 'k1'), ($1, $2, 100, 'k2')`,
      [u, r.id],
    );
    await send('POST', `/admin/rewards/${r.id}/deactivate`, a.headers);
    const list = (await send('GET', '/admin/rewards?pageSize=100', a.headers)).json();
    expect(list.pageSize).toBe(100);
    const found = list.items.find((x: { id: string }) => x.id === r.id);
    expect(found).toMatchObject({ active: false, redemptionCount: 2 });
    expect((await pool.query(`SELECT count(*)::int AS c FROM redemptions WHERE reward_id = $1`, [r.id])).rows[0].c).toBe(2);
    expect((await send('GET', '/admin/rewards?pageSize=101', a.headers)).statusCode).toBe(400);
    expect(list.total).toBeGreaterThanOrEqual(1);
  });

  it('uploads PNG/JPEG/WebP, serves them, and audits; rejects bad type, mismatch, oversize', async () => {
    const a = await actor('admin');
    const r = (await send('POST', '/admin/rewards', a.headers, valid)).json();
    for (const [mime, bytes] of [['image/png', PNG], ['image/jpeg', JPEG], ['image/webp', WEBP]] as const) {
      const res = await upload(r.id, a.headers, mime, bytes);
      expect(res.statusCode).toBe(200);
      const url = new URL(res.json().imageUrl);
      const served = await app.inject({ method: 'GET', url: url.pathname });
      expect(served.statusCode).toBe(200);
      expect(served.headers['content-type']).toBe(mime);
      expect(served.rawPayload.equals(bytes)).toBe(true);
    }
    expect((await audits(r.id, 'reward_image_upload')).length).toBe(3);

    expect((await upload(r.id, a.headers, 'image/gif', Buffer.from('GIF89a'))).statusCode).toBe(400);
    expect((await upload(r.id, a.headers, 'image/png', JPEG)).statusCode).toBe(400);
    expect((await send('POST', `/admin/rewards/${r.id}/image`, a.headers, { contentType: 'image/png', data: '***' })).statusCode).toBe(400);
    const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
    expect((await upload(r.id, a.headers, 'image/png', big)).statusCode).toBe(413);
    const exact = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 - PNG.length)]);
    expect((await upload(r.id, a.headers, 'image/png', exact)).statusCode).toBe(200);
    const support = await actor('support');
    expect((await upload(r.id, support.headers, 'image/png', PNG)).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/uploads/rewards/..%2F..%2Fetc%2Fpasswd' })).statusCode).toBe(404);
  });
});
