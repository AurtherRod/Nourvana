import { Readable } from 'node:stream';
import { AdminUserListQuerySchema } from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import type { Db } from '../db.js';
import { csvRecord } from './csv.js';
import type { AdminContext } from './index.js';
import { listUsers } from './users.js';

/** Same filters and sort as the user list (Requirement 15); paging is internal. */
export const UserExportQuerySchema = AdminUserListQuerySchema.omit({ page: true, pageSize: true });
export type UserExportQuery = z.infer<typeof UserExportQuerySchema>;

export const USER_EXPORT_HEADER = [
  'id',
  'email',
  'displayName',
  'role',
  'status',
  'createdAt',
  'balance',
  'lifetimeSteps',
  'lifetimeCoinsEarned',
] as const;

const PAGE_SIZE = 100;

/**
 * Streams the export one page at a time, then writes the Audit_Entry (25.4) once every row was
 * produced. If the audit write fails, the stream errors so the client never sees a complete file.
 * Only whitelisted columns from `listUsers` are used: no password hashes or tokens (15.6).
 */
export async function* userExportChunks(
  db: Pick<Db, 'query' | 'connect'>,
  q: UserExportQuery,
  audit: { adminId: string; requestId?: string | null },
): AsyncGenerator<string> {
  yield csvRecord(USER_EXPORT_HEADER);
  let rowCount = 0;
  for (let page = 1; ; page++) {
    const res = await listUsers(db, { ...q, page, pageSize: PAGE_SIZE });
    for (const u of res.items) {
      rowCount++;
      yield csvRecord([
        u.id,
        u.email,
        u.displayName,
        u.role,
        u.status,
        u.createdAt,
        u.balance,
        u.lifetimeSteps,
        u.lifetimeCoinsEarned,
      ]);
    }
    if (res.items.length < PAGE_SIZE) break;
  }
  await withAudit(db, (_tx, record) =>
    record({
      adminId: audit.adminId,
      actionType: 'user.export',
      targetType: 'user_export',
      after: { filters: q, rowCount },
      requestId: audit.requestId ?? null,
    }),
  );
}

export function registerUserExportRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  route({
    method: 'get',
    path: '/users/export',
    summary: 'Export users as CSV (Super_Admin only), honoring the user list filters',
    query: UserExportQuerySchema,
    preHandler: [guard('super_admin')],
    handler: async (req, reply) => {
      const stream = Readable.from(
        userExportChunks(db, req.query as UserExportQuery, { adminId: req.caller!.userId, requestId: req.id }),
        { objectMode: false },
      );
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="users.csv"')
        .header('cache-control', 'no-store')
        .send(stream);
    },
  });
}
