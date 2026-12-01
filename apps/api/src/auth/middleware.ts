import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '@fitbro/shared';
import { recordAudit } from '../audit.js';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { verifyAccessToken, type TokenScope } from './tokens.js';

export interface AuthContext {
  userId: string;
  scope: TokenScope;
}

export interface CallerContext extends AuthContext {
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    caller?: CallerContext;
  }
}

export interface AuthMiddlewareDeps {
  db: Pick<Db, 'query'>;
  jwtSecret: string;
}

type PreHandler = (req: FastifyRequest, reply: FastifyReply) => Promise<void>;

const unauthorized = (): AppError => new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');

/** Responds 401 unless the request carries a valid access token (1.8, 14.4). */
export function requireAuth(deps: AuthMiddlewareDeps): PreHandler {
  return async (req) => {
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer (\S+)$/i.exec(header) : null;
    const claims = match ? await verifyAccessToken(deps.jwtSecret, match[1]!) : null;
    if (!claims) throw unauthorized();
    req.auth = claims;
  };
}

/**
 * Allows only callers whose Role, read from the database on every request (14.6), is in `roles`.
 * Denials respond 403 and are written to the Audit_Log (14.5, 7.12).
 * Admin-only endpoints (those not open to the `user` Role) additionally require an admin-scope
 * token, so a plain user login can never bypass admin MFA, and a Super_Admin must have MFA
 * enabled (27.9).
 */
export function requireRole(deps: AuthMiddlewareDeps, ...roles: Role[]): PreHandler {
  const authenticate = requireAuth(deps);
  const adminOnly = !roles.includes('user');
  return async (req, reply) => {
    await authenticate(req, reply);
    const auth = req.auth!;
    const { rows } = await deps.db.query<{
      role: Role;
      user_status: string;
      deleted_at: Date | null;
      mfa_enabled: boolean;
    }>(`SELECT role, user_status, deleted_at, mfa_enabled FROM users WHERE id = $1`, [auth.userId]);
    const user = rows[0];
    if (!user || user.deleted_at || user.user_status === 'banned') throw unauthorized();
    if (adminOnly && auth.scope !== 'admin') throw unauthorized();

    if (!roles.includes(user.role)) {
      await recordAudit(deps.db, {
        adminId: auth.userId,
        actionType: 'access_denied',
        reason: 'insufficient_role',
        after: { method: req.method, route: req.routeOptions?.url ?? req.url.split('?')[0], requiredRoles: roles },
        requestId: req.id,
      });
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
    }
    if (user.role === 'super_admin' && !user.mfa_enabled) {
      throw new AppError(403, 'MFA_REQUIRED', 'Multi-factor authentication must be enabled for this account.');
    }
    req.caller = { ...auth, role: user.role };
  };
}
