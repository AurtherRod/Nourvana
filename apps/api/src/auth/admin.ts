import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  AdminLoginRequestSchema,
  AuthResponseSchema,
  LogoutRequestSchema,
  type AdminLoginRequest,
  type AuthResponse,
  type LogoutRequest,
  type Role,
} from '@fitbro/shared';
import {
  ADMIN_REFRESH_COOKIE,
  clearRefreshCookie,
  readCookie,
  setRefreshCookie,
} from '../admin/security.js';
import { recordAudit } from '../audit.js';
import { withTransaction, type Db, type Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { defineRoute, type RouteRegistry } from '../openapi.js';
import { rateLimit, type RateLimiter } from '../rate-limit.js';
import { burnPasswordCheck, verifyPassword } from './password.js';
import { revokeAllRefreshTokens } from './revoke.js';
import {
  ADMIN_ACCESS_TOKEN_TTL_SECONDS,
  ADMIN_REFRESH_TOKEN_TTL_MS,
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from './tokens.js';
import { verifyTotp } from './totp.js';
import { invalidCredentials } from './service.js';

/** Admin login attempts allowed per IP per minute (Requirement 14.9). */
export const ADMIN_LOGIN_RATE_LIMIT = { limit: 5, windowMs: 60_000 };

const ADMIN_ROLES: readonly Role[] = ['support', 'admin', 'super_admin'];

interface AdminRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  role: Role;
  user_status: 'active' | 'suspended' | 'banned';
  deleted_at: Date | null;
  mfa_enabled: boolean;
  mfa_secret: string | null;
}

const COLUMNS = 'id, email, password_hash, role, user_status, deleted_at, mfa_enabled, mfa_secret';

const invalidRefresh = (): AppError =>
  new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired.');

export interface AdminAuthServiceDeps {
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
  now?: () => Date;
}

export class AdminAuthService {
  private readonly now: () => Date;

  constructor(private readonly deps: AdminAuthServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Non-admin accounts, unknown accounts, wrong passwords and bad MFA codes all return the same
   * error (14.3). MFA is demanded only after the password has been verified for an admin account.
   */
  async login(input: AdminLoginRequest): Promise<AuthResponse> {
    const { rows } = await this.deps.db.query<AdminRow>(
      `SELECT ${COLUMNS} FROM users WHERE lower(email) = lower($1)`,
      [input.email],
    );
    const user = rows[0];
    if (!user || !user.password_hash || user.deleted_at) {
      await burnPasswordCheck(input.password);
      throw invalidCredentials();
    }
    const ok = await verifyPassword(user.password_hash, input.password);
    if (!ok || !ADMIN_ROLES.includes(user.role) || user.user_status === 'banned') {
      throw invalidCredentials();
    }
    if (user.mfa_enabled) {
      if (!input.mfaCode) throw new AppError(401, 'MFA_REQUIRED', 'A one-time passcode is required.');
      if (!user.mfa_secret || !verifyTotp(user.mfa_secret, input.mfaCode, this.now().getTime())) {
        throw invalidCredentials();
      }
    }
    return this.issueSession(this.deps.db, user, null);
  }

  /** Rotates an admin refresh token. Reuse of a rotated token revokes everything (27.7). */
  async refresh(presented: string, requestId?: string): Promise<AuthResponse> {
    const hash = hashRefreshToken(presented);
    const outcome = await withTransaction(this.deps.db, async (tx) => {
      const found = await tx.query<{
        id: string;
        user_id: string;
        expires_at: Date;
        revoked_at: Date | null;
        rotated_at: Date | null;
      }>(
        `SELECT id, user_id, expires_at, revoked_at, rotated_at
           FROM refresh_tokens WHERE token_hash = $1 AND scope = 'admin' FOR UPDATE`,
        [hash],
      );
      const token = found.rows[0];
      if (!token) return { kind: 'invalid' as const };
      if (token.rotated_at) {
        await revokeAllRefreshTokens(tx, token.user_id);
        await recordAudit(tx, {
          adminId: token.user_id,
          actionType: 'refresh_token_reuse',
          targetType: 'user',
          targetId: token.user_id,
          reason: 'Rotated admin refresh token was presented again; all refresh tokens revoked.',
          requestId,
        });
        return { kind: 'reuse' as const };
      }
      if (token.revoked_at || token.expires_at <= this.now()) return { kind: 'invalid' as const };

      const userRes = await tx.query<AdminRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [token.user_id]);
      const user = userRes.rows[0];
      if (!user || user.deleted_at || user.user_status === 'banned' || !user.email || !ADMIN_ROLES.includes(user.role)) {
        return { kind: 'invalid' as const };
      }
      await tx.query(`UPDATE refresh_tokens SET rotated_at = now(), revoked_at = now() WHERE id = $1`, [token.id]);
      return { kind: 'ok' as const, session: await this.issueSession(tx, user, token.id) };
    });
    // Thrown after commit so the revocation and Audit_Entry persist.
    if (outcome.kind !== 'ok') throw invalidRefresh();
    return outcome.session;
  }

  /** Revokes the submitted admin refresh token; unknown tokens are a no-op (14.10). */
  async logout(presented: string | undefined): Promise<void> {
    if (!presented) return;
    await this.deps.db.query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE token_hash = $1 AND scope = 'admin' AND revoked_at IS NULL`,
      [hashRefreshToken(presented)],
    );
  }

  private async issueSession(q: Queryable, user: AdminRow, rotatedFrom: string | null): Promise<AuthResponse> {
    const refreshToken = generateRefreshToken();
    const expiresAt = new Date(this.now().getTime() + ADMIN_REFRESH_TOKEN_TTL_MS);
    await q.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, scope, rotated_from, expires_at)
       VALUES ($1, $2, 'admin', $3, $4)`,
      [user.id, hashRefreshToken(refreshToken), rotatedFrom, expiresAt],
    );
    const accessToken = await signAccessToken(
      this.deps.jwtSecret,
      { userId: user.id, scope: 'admin' },
      ADMIN_ACCESS_TOKEN_TTL_SECONDS,
    );
    return {
      accessToken,
      refreshToken,
      expiresIn: ADMIN_ACCESS_TOKEN_TTL_SECONDS,
      user: { id: user.id, email: user.email!, role: user.role },
    };
  }
}

export interface AdminAuthRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  service: AdminAuthService;
  rateLimiter: RateLimiter;
}

/** Admin responses never carry the refresh token; it travels only in the HttpOnly cookie (27.4). */
const AdminSessionResponseSchema = AuthResponseSchema.omit({ refreshToken: true });
type AdminSessionResponse = z.infer<typeof AdminSessionResponseSchema>;

/** Body token is optional: the cookie is the normal carrier. */
const OptionalRefreshBodySchema = LogoutRequestSchema.optional();

const presentedToken = (req: FastifyRequest): string | undefined =>
  (req.body as LogoutRequest | undefined)?.refreshToken ?? readCookie(req, ADMIN_REFRESH_COOKIE);

function startSession(reply: FastifyReply, session: AuthResponse): AdminSessionResponse {
  const { refreshToken, ...rest } = session;
  setRefreshCookie(reply, refreshToken, ADMIN_REFRESH_TOKEN_TTL_MS / 1000);
  return rest;
}

export function registerAdminAuthRoutes({ app, registry, service, rateLimiter }: AdminAuthRouteDeps): void {
  defineRoute(app, registry, {
    method: 'post',
    path: '/admin/auth/login',
    summary: 'Admin login (optional TOTP code); sets the refresh cookie',
    body: AdminLoginRequestSchema,
    responses: { 200: AdminSessionResponseSchema },
    preHandler: [rateLimit({ limiter: rateLimiter, rule: ADMIN_LOGIN_RATE_LIMIT, name: 'admin-login' })],
    handler: async (req, reply) => startSession(reply, await service.login(req.body as AdminLoginRequest)),
  });

  defineRoute(app, registry, {
    method: 'post',
    path: '/admin/auth/refresh',
    summary: 'Rotate the admin refresh token (cookie, or body fallback)',
    body: OptionalRefreshBodySchema,
    responses: { 200: AdminSessionResponseSchema },
    handler: async (req, reply) => {
      const presented = presentedToken(req);
      try {
        if (!presented) throw invalidRefresh();
        return startSession(reply, await service.refresh(presented, req.id));
      } catch (err) {
        if (err instanceof AppError && err.code === 'INVALID_REFRESH_TOKEN') clearRefreshCookie(reply);
        throw err;
      }
    },
  });

  defineRoute(app, registry, {
    method: 'post',
    path: '/admin/auth/logout',
    summary: 'Revoke the admin refresh token and clear the cookie',
    body: OptionalRefreshBodySchema,
    handler: async (req, reply) => {
      await service.logout(presentedToken(req));
      clearRefreshCookie(reply);
      return reply.status(204).send();
    },
  });
}
