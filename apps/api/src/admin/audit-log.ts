import { AuditEntrySchema, AuditLogQuerySchema, UuidSchema, paginated } from '@fitbro/shared';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { AdminContext } from './index.js';

/** Shared Audit_Log query plus the target-type filter (24.3). */
export const AdminAuditLogQuerySchema = AuditLogQuerySchema.extend({ targetType: z.string().max(100).optional() });
export type AdminAuditLogQuery = z.infer<typeof AdminAuditLogQuerySchema>;

/** Rows may have no target (e.g. denied access), so the target type is nullable here. */
export const AdminAuditEntrySchema = AuditEntrySchema.extend({ targetType: z.string().nullable() });
export const AdminAuditLogResponseSchema = paginated(AdminAuditEntrySchema);
export type AdminAuditEntry = z.infer<typeof AdminAuditEntrySchema>;

interface Row {
  id: string;
  admin_id: string | null;
  action_type: string;
  target_type: string | null;
  target_id: string | null;
  reason: string | null;
  before_value: unknown;
  after_value: unknown;
  request_id: string | null;
  created_at: Date;
}

const toEntry = (r: Row): AdminAuditEntry => ({
  id: r.id,
  adminId: r.admin_id,
  actionType: r.action_type,
  targetType: r.target_type,
  targetId: r.target_id,
  reason: r.reason,
  beforeValue: r.before_value ?? null,
  afterValue: r.after_value ?? null,
  requestId: r.request_id,
  createdAt: r.created_at.toISOString(),
});

/**
 * Lists Audit_Entries newest first (24.3). `scopeAdminId` restricts the result to entries created
 * by that Administrator (24.6); omit it for Super_Admin.
 */
export async function listAuditLog(
  db: Pick<Db, 'query'>,
  q: AdminAuditLogQuery,
  scopeAdminId?: string,
) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (scopeAdminId) {
    where.push(`admin_id = $${args.push(scopeAdminId)}`);
    // An Admin filtering by another admin sees nothing rather than their own entries.
    if (q.adminId && q.adminId !== scopeAdminId) where.push('false');
  } else if (q.adminId) {
    where.push(`admin_id = $${args.push(q.adminId)}`);
  }
  if (q.actionType) where.push(`action_type = $${args.push(q.actionType)}`);
  if (q.targetType) where.push(`target_type = $${args.push(q.targetType)}`);
  if (q.from) where.push(`created_at >= $${args.push(q.from)}`);
  if (q.to) where.push(`created_at <= $${args.push(q.to)}`);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const count = await db.query<{ n: string }>(`SELECT count(*) AS n FROM audit_entries ${whereSql}`, args);
  const limit = `$${args.push(q.pageSize)}`;
  const offset = `$${args.push((q.page - 1) * q.pageSize)}`;
  const { rows } = await db.query<Row>(
    `SELECT id, admin_id, action_type, target_type, target_id, reason, before_value, after_value,
            request_id, created_at
       FROM audit_entries ${whereSql}
      ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
    args,
  );
  return {
    items: rows.map(toEntry),
    page: q.page,
    pageSize: q.pageSize,
    total: Number(count.rows[0]?.n ?? 0),
  };
}

export function registerAuditLogRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  route({
    method: 'get',
    path: '/audit-log',
    summary: 'List Audit_Entries; Super_Admin sees all, Admin sees only their own',
    query: AdminAuditLogQuerySchema,
    responses: { 200: AdminAuditLogResponseSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const caller = req.caller!;
      const scope = caller.role === 'super_admin' ? undefined : UuidSchema.parse(caller.userId);
      return listAuditLog(db, req.query as AdminAuditLogQuery, scope);
    },
  });
}
