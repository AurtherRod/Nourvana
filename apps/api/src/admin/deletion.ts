import { AdminUserIdParamsSchema, DeleteUserRequestSchema, type DeleteUserRequest } from '@fitbro/shared';
import { z } from 'zod';
import { withAudit } from '../audit.js';
import { AppError } from '../errors.js';
import { anonymizeUser } from '../profile/service.js';
import type { AdminContext } from './index.js';

const DeletedSchema = z.object({ id: z.string(), deleted: z.literal(true) });

/**
 * Super_Admin user deletion (26.1-26.4, 26.6). The users row stays as the anonymous identifier
 * referenced by the Ledger; the Audit_Entry carries only that id, never the email or name.
 */
export function registerUserDeletionRoutes(ctx: AdminContext): void {
  const { db, guard, route } = ctx;
  route({
    method: 'post',
    path: '/users/:id/delete',
    summary: 'Delete and anonymize a user (Super_Admin only); blocked while the user holds an Administrator Role',
    params: AdminUserIdParamsSchema,
    body: DeleteUserRequestSchema,
    responses: { 200: DeletedSchema },
    preHandler: [guard('super_admin')],
    handler: async (req) => {
      const id = (req.params as { id: string }).id;
      const { confirmEmail, reason } = req.body as DeleteUserRequest;
      const caller = req.caller!;
      await withAudit(db, async (tx, audit) => {
        const { rows } = await tx.query<{ email: string | null; role: string }>(
          `SELECT email, role FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
          [id],
        );
        const target = rows[0];
        if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
        if (target.role !== 'user') {
          throw new AppError(
            409,
            'ADMIN_ROLE_HELD',
            'Remove the account’s Administrator Role before deleting it.',
          );
        }
        if ((target.email ?? '').toLowerCase() !== confirmEmail.toLowerCase()) {
          throw new AppError(400, 'CONFIRMATION_MISMATCH', 'The confirmation email does not match the user.');
        }
        await anonymizeUser(tx, id);
        await audit({
          adminId: caller.userId,
          actionType: 'user_delete',
          targetType: 'user',
          targetId: id,
          reason,
          before: null,
          after: { deleted: true },
          requestId: req.id,
        });
      });
      return { id, deleted: true as const };
    },
  });
}
