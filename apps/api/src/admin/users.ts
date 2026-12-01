import {
  AdminDevicesResponseSchema,
  AdminStepRecordsQuerySchema,
  AdminStepRecordsResponseSchema,
  AdminTransactionsResponseSchema,
  AdminUserDetailSchema,
  AdminUserIdParamsSchema,
  AdminUserListQuerySchema,
  AdminUserListResponseSchema,
  PaginationQuerySchema,
  RedemptionsResponseSchema,
  type AdminUserListQuery,
  type PaginationQuery,
} from '@fitbro/shared';
import { z } from 'zod';
import type { Queryable } from '../db.js';
import { AppError } from '../errors.js';
import type { AdminContext } from './index.js';
type AdminStepRecordsQuery = z.infer<typeof AdminStepRecordsQuerySchema>;
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const SORT_COLUMNS = { createdAt: 'created_at', lifetimeCoinsEarned: 'lifetime_coins', balance: 'balance' } as const;
interface UserRow {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  role: 'user' | 'support' | 'admin' | 'super_admin';
  user_status: 'active' | 'suspended' | 'banned';
  created_at: Date;
  balance: number;
  lifetime_steps: string;
  lifetime_coins: string;
}
/** Only whitelisted columns are selected: never password hashes, MFA secrets or tokens (16.5). */
const USER_SELECT = `
  SELECT u.id, u.email, u.display_name, u.avatar_url, u.role, u.user_status, u.created_at,
         COALESCE(w.balance, 0) AS balance,
         COALESCE((SELECT sum(c.accepted_steps) FROM user_daily_counters c WHERE c.user_id = u.id), 0) AS lifetime_steps,
         COALESCE((SELECT sum(t.amount) FROM transactions t WHERE t.user_id = u.id AND t.type = 'earn'), 0) AS lifetime_coins
    FROM users u LEFT JOIN wallets w ON w.user_id = u.id`;
const toUser = (r: UserRow) => ({
  id: r.id,
  email: r.email,
  displayName: r.display_name,
  role: r.role,
  status: r.user_status,
  createdAt: r.created_at.toISOString(),
  balance: r.balance,
  lifetimeSteps: Number(r.lifetime_steps),
  lifetimeCoinsEarned: Number(r.lifetime_coins),
});
export async function listUsers(db: Queryable, q: AdminUserListQuery) {
  const where: string[] = ['u.deleted_at IS NULL'];
  const params: unknown[] = [];
  const add = (v: unknown): string => {
    params.push(v);
    return `$${params.length}`;
  };
  if (q.search?.trim()) {
    const p = add(`%${escapeLike(q.search.trim())}%`);
    where.push(`(u.email ILIKE ${p} OR u.display_name ILIKE ${p})`);
  }
  if (q.status) where.push(`u.user_status = ${add(q.status)}`);
  if (q.role) where.push(`u.role = ${add(q.role)}`);
  if (q.registeredFrom) where.push(`u.created_at >= ${add(q.registeredFrom)}`);
  if (q.registeredTo) where.push(`u.created_at <= ${add(q.registeredTo)}`);
  const whereSql = where.join(' AND ');
  const dir = q.sortDir === 'asc' ? 'ASC' : 'DESC';
  const col = SORT_COLUMNS[q.sortBy];
  const count = await db.query<{ n: string }>(`SELECT count(*) AS n FROM users u WHERE ${whereSql}`, params);
  const limit = add(q.pageSize);
  const offset = add((q.page - 1) * q.pageSize);
  const rows = await db.query<UserRow>(
    `SELECT * FROM (${USER_SELECT} WHERE ${whereSql}) x
      ORDER BY ${col} ${dir}, id ${dir} LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return {
    items: rows.rows.map(toUser),
    page: q.page,
    pageSize: q.pageSize,
    total: Number(count.rows[0]?.n ?? 0),
  };
}
export async function getUserDetail(db: Queryable, id: string) {
  const { rows } = await db.query<UserRow>(`${USER_SELECT} WHERE u.id = $1 AND u.deleted_at IS NULL`, [id]);
  if (!rows[0]) throw userNotFound();
  return { ...toUser(rows[0]), avatarUrl: rows[0].avatar_url };
}
const userNotFound = () => new AppError(404, 'USER_NOT_FOUND', 'User not found.');
async function assertUserExists(db: Queryable, id: string): Promise<void> {
  const { rows } = await db.query(`SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!rows[0]) throw userNotFound();
}
export function registerAdminUserReadRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  const support = guard('support');
  const params = AdminUserIdParamsSchema;
  const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;
  route({
    method: 'get',
    path: '/users',
    summary: 'List users with search, filters and sort (page size up to 100)',
    query: AdminUserListQuerySchema,
    responses: { 200: AdminUserListResponseSchema },
    preHandler: [support],
    handler: async (req) => listUsers(db, req.query as AdminUserListQuery),
  });
  route({
    method: 'get',
    path: '/users/:id',
    summary: 'User detail',
    params,
    responses: { 200: AdminUserDetailSchema },
    preHandler: [support],
    handler: async (req) => getUserDetail(db, idOf(req)),
  });
  route({
    method: 'get',
    path: '/users/:id/transactions',
    summary: 'User Transactions, newest first (page size up to 100)',
    params,
    query: PaginationQuerySchema,
    responses: { 200: AdminTransactionsResponseSchema },
    preHandler: [support],
    handler: async (req) => {
      const id = idOf(req);
      const { page, pageSize } = req.query as PaginationQuery;
      await assertUserExists(db, id);
      const [count, rows] = await Promise.all([
        db.query<{ n: string }>(`SELECT count(*) AS n FROM transactions WHERE user_id = $1`, [id]),
        db.query<{ id: string; amount: number; type: string; reference: string | null; reason: string | null; created_at: Date }>(
          `SELECT id, amount, type, reference, reason, created_at FROM transactions
            WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
          [id, pageSize, (page - 1) * pageSize],
        ),
      ]);
      return {
        items: rows.rows.map((r) => ({
          id: r.id,
          amount: r.amount,
          type: r.type,
          reference: r.reference,
          reason: r.reason,
          createdAt: r.created_at.toISOString(),
        })),
        page,
        pageSize,
        total: Number(count.rows[0]?.n ?? 0),
      };
    },
  });
  route({
    method: 'get',
    path: '/users/:id/step-records',
    summary: 'User Step_Records, newest start time first, optional status and date-range filters',
    params,
    query: AdminStepRecordsQuerySchema,
    responses: { 200: AdminStepRecordsResponseSchema },
    preHandler: [support],
    handler: async (req) => {
      const id = idOf(req);
      const q = req.query as AdminStepRecordsQuery;
      await assertUserExists(db, id);
      const where = ['user_id = $1'];
      const args: unknown[] = [id];
      if (q.status) where.push(`status = $${args.push(q.status)}`);
      if (q.from) where.push(`start_time >= $${args.push(q.from)}`);
      if (q.to) where.push(`start_time <= $${args.push(q.to)}`);
      const whereSql = where.join(' AND ');
      const count = await db.query<{ n: string }>(`SELECT count(*) AS n FROM step_records WHERE ${whereSql}`, args);
      const limit = `$${args.push(q.pageSize)}`;
      const offset = `$${args.push((q.page - 1) * q.pageSize)}`;
      const rows = await db.query<{
        id: string; start_time: Date; end_time: Date; steps: number; data_source: string;
        device_id: string; status: string; reason_code: string | null; created_at: Date;
      }>(
        `SELECT id, start_time, end_time, steps, data_source, device_id, status, reason_code, created_at
           FROM step_records WHERE ${whereSql}
          ORDER BY start_time DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
        args,
      );
      return {
        items: rows.rows.map((r) => ({
          id: r.id,
          startTime: r.start_time.toISOString(),
          endTime: r.end_time.toISOString(),
          steps: r.steps,
          dataSource: r.data_source,
          deviceId: r.device_id,
          status: r.status,
          reasonCode: r.reason_code,
          createdAt: r.created_at.toISOString(),
        })),
        page: q.page,
        pageSize: q.pageSize,
        total: Number(count.rows[0]?.n ?? 0),
      };
    },
  });
  route({
    method: 'get',
    path: '/users/:id/redemptions',
    summary: 'User Redemptions, newest first',
    params,
    query: PaginationQuerySchema,
    responses: { 200: RedemptionsResponseSchema },
    preHandler: [support],
    handler: async (req) => {
      const id = idOf(req);
      const { page, pageSize } = req.query as PaginationQuery;
      await assertUserExists(db, id);
      const [count, rows] = await Promise.all([
        db.query<{ n: string }>(`SELECT count(*) AS n FROM redemptions WHERE user_id = $1`, [id]),
        db.query<{
          id: string; reward_id: string; title: string; coin_price: number; status: string;
          fulfillment_details: unknown; created_at: Date;
        }>(
          `SELECT r.id, r.reward_id, w.title, r.coin_price, r.status, r.fulfillment_details, r.created_at
             FROM redemptions r JOIN rewards w ON w.id = r.reward_id
            WHERE r.user_id = $1 ORDER BY r.created_at DESC, r.id DESC LIMIT $2 OFFSET $3`,
          [id, pageSize, (page - 1) * pageSize],
        ),
      ]);
      return {
        items: rows.rows.map((r) => ({
          id: r.id,
          rewardId: r.reward_id,
          rewardTitle: r.title,
          coinPrice: r.coin_price,
          status: r.status,
          fulfillmentDetails: r.fulfillment_details ?? null,
          createdAt: r.created_at.toISOString(),
        })),
        page,
        pageSize,
        total: Number(count.rows[0]?.n ?? 0),
      };
    },
  });
  route({
    method: 'get',
    path: '/users/:id/devices',
    summary: 'User devices: device id, platform, last sync time, whether a Device_Token exists',
    params,
    responses: { 200: AdminDevicesResponseSchema },
    preHandler: [support],
    handler: async (req) => {
      const id = idOf(req);
      await assertUserExists(db, id);
      const { rows } = await db.query<{
        device_id: string | null; platform: 'ios' | 'android' | null; last_sync: Date | null; has_token: boolean;
      }>(
        `SELECT COALESCE(t.device_id, s.device_id) AS device_id, t.platform,
                GREATEST(t.last_sync_at, s.last_sync) AS last_sync, (t.device_id IS NOT NULL) AS has_token
           FROM (SELECT device_id, min(platform) AS platform, max(last_sync_at) AS last_sync_at
                   FROM device_tokens WHERE user_id = $1 AND device_id IS NOT NULL GROUP BY device_id) t
           FULL JOIN (SELECT device_id, max(received_at) AS last_sync
                        FROM step_records WHERE user_id = $1 GROUP BY device_id) s ON s.device_id = t.device_id
         UNION ALL
         SELECT NULL, platform, last_sync_at, true FROM device_tokens WHERE user_id = $1 AND device_id IS NULL
         ORDER BY last_sync DESC NULLS LAST, device_id`,
        [id],
      );
      return {
        items: rows.map((r) => ({
          deviceId: r.device_id,
          platform: r.platform,
          lastSyncAt: iso(r.last_sync),
          hasDeviceToken: r.has_token,
        })),
      };
    },
  });
}
