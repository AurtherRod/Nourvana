import {
  AdminEditProfileRequestSchema,
  AdminUserDetailSchema,
  AdminUserIdParamsSchema,
  AdminUserStatusRequestSchema,
  AssignRoleRequestSchema,
  type AdminEditProfileRequest,
  type AdminUserStatusRequest,
  type AssignRoleRequest,
  type Role,
  type UserStatus,
} from '@fitbro/shared';
import { withAudit } from '../audit.js';
import { revokeAllRefreshTokens } from '../auth/revoke.js';
import type { Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { validateDisplayName } from '../profile/validation.js';
import type { AdminContext } from './index.js';
import { getUserDetail } from './users.js';

const ROLE_RANK: Record<Role, number> = { user: 0, support: 1, admin: 2, super_admin: 3 };

interface TargetRow {
  id: string;
  email: string | null;
  display_name: string | null;
  role: Role;
  user_status: UserStatus;
}

const notFound = () => new AppError(404, 'USER_NOT_FOUND', 'User not found.');
const forbiddenSelf = () =>
  new AppError(403, 'FORBIDDEN', 'You cannot change the status or role of your own account.');

/** Locks and returns the live target row for the rest of the transaction. */
async function lockTarget(tx: Queryable, id: string): Promise<TargetRow> {
  const { rows } = await tx.query<TargetRow>(
    `SELECT id, email, display_name, role, user_status FROM users
      WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}

const STATUS_RULES: Record<
  AdminUserStatusRequest['action'],
  { from: UserStatus; to: UserStatus; superOnly: boolean }
> = {
  suspend: { from: 'active', to: 'suspended', superOnly: false },
  unsuspend: { from: 'suspended', to: 'active', superOnly: false },
  ban: { from: 'active', to: 'banned', superOnly: false },
  unban: { from: 'banned', to: 'active', superOnly: true },
};

/** Fire-and-forget push after commit (17.10); never affects the request outcome. */
function notifyStatus(ctx: AdminContext, userId: string, status: UserStatus): void {
  try {
    void ctx.notifier?.userStatusChanged?.(userId, status)?.catch(() => undefined);
  } catch {
    /* notification problems must not fail the admin action */
  }
}

export function registerUserManagementRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  const params = AdminUserIdParamsSchema;
  const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;
  const callerOf = (req: { caller?: { userId: string; role: Role } }) => req.caller!;

  route({
    method: 'patch',
    path: '/users/:id',
    summary: 'Edit a user profile (display name, email); Administrator or higher',
    params,
    body: AdminEditProfileRequestSchema,
    responses: { 200: AdminUserDetailSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const id = idOf(req);
      const body = req.body as AdminEditProfileRequest;
      const caller = callerOf(req);
      const displayName = body.displayName === undefined ? undefined : validateDisplayName(body.displayName);
      try {
        await withAudit(db, async (tx, audit) => {
          const before = await lockTarget(tx, id);
          const next = {
            displayName: displayName ?? before.display_name,
            email: body.email ?? before.email,
          };
          if (body.email !== undefined) {
            const dup = await tx.query(
              `SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2`,
              [body.email, id],
            );
            if (dup.rows[0]) throw new AppError(409, 'EMAIL_TAKEN', 'That email address is already in use.');
          }
          await tx.query(`UPDATE users SET display_name = $2, email = $3, updated_at = now() WHERE id = $1`, [
            id,
            next.displayName,
            next.email,
          ]);
          await audit({
            adminId: caller.userId,
            actionType: 'user_profile_edit',
            targetType: 'user',
            targetId: id,
            reason: body.reason ?? null,
            before: { displayName: before.display_name, email: before.email },
            after: next,
            requestId: req.id,
          });
        });
      } catch (err) {
        // Concurrent change to the same address: the unique index is the final arbiter.
        if ((err as { code?: string }).code === '23505') {
          throw new AppError(409, 'EMAIL_TAKEN', 'That email address is already in use.');
        }
        throw err;
      }
      return getUserDetail(db, id);
    },
  });

  route({
    method: 'post',
    path: '/users/:id/status',
    summary: 'Suspend, unsuspend, ban (Administrator+) or unban (Super_Admin) a user',
    params,
    body: AdminUserStatusRequestSchema,
    responses: { 200: AdminUserDetailSchema },
    preHandler: [guard('admin')],
    handler: async (req) => {
      const id = idOf(req);
      const { action, reason } = req.body as AdminUserStatusRequest;
      const caller = callerOf(req);
      if (id === caller.userId) throw forbiddenSelf();
      const rule = STATUS_RULES[action];
      if (rule.superOnly && caller.role !== 'super_admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only a Super_Admin can lift a ban.');
      }
      const newStatus = await withAudit(db, async (tx, audit) => {
        const before = await lockTarget(tx, id);
        const allowedFrom: UserStatus[] = action === 'ban' ? ['active', 'suspended'] : [rule.from];
        if (!allowedFrom.includes(before.user_status)) {
          throw new AppError(409, 'INVALID_STATUS_TRANSITION', `Cannot ${action} a user who is ${before.user_status}.`);
        }
        await tx.query(`UPDATE users SET user_status = $2, updated_at = now() WHERE id = $1`, [id, rule.to]);
        if (rule.to === 'banned') await revokeAllRefreshTokens(tx, id);
        await audit({
          adminId: caller.userId,
          actionType: `user_${action}`,
          targetType: 'user',
          targetId: id,
          reason,
          before: { status: before.user_status },
          after: { status: rule.to },
          requestId: req.id,
        });
        return rule.to;
      });
      notifyStatus(ctx, id, newStatus);
      return getUserDetail(db, id);
    },
  });

  route({
    method: 'put',
    path: '/users/:id/role',
    summary: 'Assign or remove a Role (Super_Admin only); the last Super_Admin cannot be demoted',
    params,
    body: AssignRoleRequestSchema,
    responses: { 200: AdminUserDetailSchema },
    preHandler: [guard('super_admin')],
    handler: async (req) => {
      const id = idOf(req);
      const { role, reason } = req.body as AssignRoleRequest;
      const caller = callerOf(req);
      if (id === caller.userId) throw forbiddenSelf();
      await withAudit(db, async (tx, audit) => {
        // Lock every Super_Admin in a stable order first, so concurrent demotions serialize
        // and each one sees the true remaining count.
        const supers = await tx.query<{ id: string }>(
          `SELECT id FROM users WHERE role = 'super_admin' AND deleted_at IS NULL ORDER BY id FOR UPDATE`,
        );
        const before = await lockTarget(tx, id);
        if (before.role === role) throw new AppError(409, 'ROLE_UNCHANGED', 'The user already has that Role.');
        if (before.role === 'super_admin' && role !== 'super_admin' && supers.rows.length <= 1) {
          throw new AppError(409, 'LAST_SUPER_ADMIN', 'The last remaining Super_Admin cannot lose that Role.');
        }
        await tx.query(`UPDATE users SET role = $2, updated_at = now() WHERE id = $1`, [id, role]);
        if (ROLE_RANK[role] < ROLE_RANK[before.role] && before.role !== 'user') {
          await revokeAllRefreshTokens(tx, id);
        }
        await audit({
          adminId: caller.userId,
          actionType: ROLE_RANK[role] > ROLE_RANK[before.role] ? 'role_assign' : 'role_remove',
          targetType: 'user',
          targetId: id,
          reason,
          before: { role: before.role },
          after: { role },
          requestId: req.id,
        });
      });
      return getUserDetail(db, id);
    },
  });
}
