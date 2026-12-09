import type { AuthResponse, Role } from '@fitbro/shared';
import { withTransaction, type Db, type Queryable } from '../db.js';
import { AppError } from '../errors.js';
import { randomBytes } from 'node:crypto';
import { resolveInvite } from '../nourvana/service.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';
import type { SocialProvider, SocialVerifier } from './social.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from './tokens.js';

export interface AuthServiceDeps {
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
  social?: SocialVerifier;
  now?: () => Date;
}

interface UserRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  role: Role;
  user_status: 'active' | 'suspended' | 'banned';
  deleted_at: Date | null;
}

const PG_UNIQUE_VIOLATION = '23505';
const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === PG_UNIQUE_VIOLATION;

/** One message for every credential failure so callers cannot probe for accounts (1.5). */
export const invalidCredentials = (): AppError =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
const invalidRefresh = (): AppError =>
  new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired.');

const USER_COLUMNS = 'id, email, password_hash, role, user_status, deleted_at';

export class AuthService {
  private readonly now: () => Date;

  constructor(private readonly deps: AuthServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async register(input: { email: string; password: string; displayName: string; inviteCode?: string }): Promise<AuthResponse> {
    const inviteRequired = process.env.INVITE_REQUIRED === 'true';
    let inviterId: string | null = null;
    let waitlistId: string | null = null;
    if (input.inviteCode) {
      const invite = await resolveInvite(this.deps.db, input.inviteCode);
      if (!invite.valid) throw new AppError(400, 'INVALID_INVITE', 'That invite code is not valid.');
      inviterId = invite.inviterId;
      waitlistId = invite.waitlistId;
    } else if (inviteRequired) {
      throw new AppError(400, 'INVITE_REQUIRED', 'Nourvana Club is invite only. Enter an invite code.');
    }
    const passwordHash = await hashPassword(input.password);
    try {
      return await withTransaction(this.deps.db, async (tx) => {
        const created = await tx.query<{ id: string }>(
          `INSERT INTO users (email, password_hash, display_name, invited_by, invite_code)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [input.email, passwordHash, input.displayName, inviterId, randomBytes(5).toString('hex').toUpperCase()],
        );
        const userId = created.rows[0]!.id;
        if (waitlistId) {
          // Single use: a concurrent registration with the same code loses here and rolls back.
          const used = await tx.query(`UPDATE waitlist SET used_at = now() WHERE id = $1 AND used_at IS NULL`, [waitlistId]);
          if (!used.rowCount) throw new AppError(400, 'INVALID_INVITE', 'That invite code is not valid.');
        }
        await tx.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [userId]);
        return this.issueSession(tx, { id: userId, email: input.email, role: 'user' });
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
      }
      throw err;
    }
  }

  async login(input: { email: string; password: string }): Promise<AuthResponse> {
    const { rows } = await this.deps.db.query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1)`,
      [input.email],
    );
    const user = rows[0];
    if (!user || !user.password_hash || user.deleted_at) {
      await burnPasswordCheck(input.password);
      throw invalidCredentials();
    }
    const ok = await verifyPassword(user.password_hash, input.password);
    // Banned accounts get the same error as a wrong password (17.9).
    if (!ok || user.user_status === 'banned') throw invalidCredentials();
    return this.issueSession(this.deps.db, { id: user.id, email: user.email!, role: user.role });
  }

  /** Rotates the refresh token: the presented token is consumed and a successor is issued (1.6). */
  async refresh(presented: string): Promise<AuthResponse> {
    const hash = hashRefreshToken(presented);
    return withTransaction(this.deps.db, async (tx) => {
      const found = await tx.query<{
        id: string;
        user_id: string;
        expires_at: Date;
        revoked_at: Date | null;
        rotated_at: Date | null;
      }>(
        `SELECT id, user_id, expires_at, revoked_at, rotated_at
           FROM refresh_tokens WHERE token_hash = $1 AND scope = 'user' FOR UPDATE`,
        [hash],
      );
      const token = found.rows[0];
      if (!token || token.revoked_at || token.rotated_at || token.expires_at <= this.now()) {
        throw invalidRefresh();
      }
      const userRes = await tx.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [
        token.user_id,
      ]);
      const user = userRes.rows[0];
      if (!user || user.deleted_at || user.user_status === 'banned' || !user.email) {
        throw invalidRefresh();
      }
      await tx.query(`UPDATE refresh_tokens SET rotated_at = now(), revoked_at = now() WHERE id = $1`, [
        token.id,
      ]);
      return this.issueSession(tx, { id: user.id, email: user.email, role: user.role }, token.id);
    });
  }

  /** Revokes the submitted refresh token; unknown or already-revoked tokens are a no-op (1.7). */
  async logout(presented: string | undefined): Promise<void> {
    if (!presented) return;
    await this.deps.db.query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE token_hash = $1 AND scope = 'user' AND revoked_at IS NULL`,
      [hashRefreshToken(presented)],
    );
  }

  async socialSignIn(
    provider: SocialProvider,
    input: { idToken: string; displayName?: string },
  ): Promise<AuthResponse> {
    const verifier = this.deps.social;
    if (!verifier || !verifier.isEnabled(provider)) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found.');
    }
    const profile = await verifier.verify(provider, input.idToken);
    if (!profile) throw new AppError(401, 'INVALID_SOCIAL_TOKEN', 'Social sign-in token is invalid.');

    try {
      return await withTransaction(this.deps.db, async (tx) => {
        const linked = await tx.query<UserRow>(
          `SELECT ${prefixed('u')} FROM social_identities s JOIN users u ON u.id = s.user_id
            WHERE s.provider = $1 AND s.subject = $2`,
          [provider, profile.subject],
        );
        let user = linked.rows[0];
        if (!user) {
          if (!profile.email) {
            throw new AppError(401, 'INVALID_SOCIAL_TOKEN', 'Social sign-in token is invalid.');
          }
          const existing = await tx.query<UserRow>(
            `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1)`,
            [profile.email],
          );
          user = existing.rows[0];
          if (user) {
            // Linking by email is only safe when the provider vouches for the address.
            if (!profile.emailVerified) {
              throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
            }
          } else {
            const name = (input.displayName ?? profile.name ?? profile.email.split('@')[0]!)
              .trim()
              .slice(0, 50);
            const created = await tx.query<UserRow>(
              `INSERT INTO users (email, display_name) VALUES ($1, $2) RETURNING ${USER_COLUMNS}`,
              [profile.email, name || 'User'],
            );
            user = created.rows[0]!;
            await tx.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [user.id]);
          }
          await tx.query(
            `INSERT INTO social_identities (user_id, provider, subject) VALUES ($1, $2, $3)`,
            [user.id, provider, profile.subject],
          );
        }
        if (user.deleted_at || user.user_status === 'banned') {
          throw new AppError(401, 'INVALID_SOCIAL_TOKEN', 'Social sign-in token is invalid.');
        }
        return this.issueSession(tx, { id: user.id, email: user.email ?? profile.email ?? '', role: user.role });
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'CONFLICT', 'Sign-in conflicted with a concurrent request. Please retry.');
      }
      throw err;
    }
  }

  private async issueSession(
    q: Queryable,
    user: { id: string; email: string; role: Role },
    rotatedFrom?: string,
  ): Promise<AuthResponse> {
    const refreshToken = generateRefreshToken();
    const expiresAt = new Date(this.now().getTime() + REFRESH_TOKEN_TTL_MS);
    await q.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, scope, rotated_from, expires_at)
       VALUES ($1, $2, 'user', $3, $4)`,
      [user.id, hashRefreshToken(refreshToken), rotatedFrom ?? null, expiresAt],
    );
    const accessToken = await signAccessToken(this.deps.jwtSecret, { userId: user.id, scope: 'user' });
    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: { id: user.id, email: user.email, role: user.role },
    };
  }
}

function prefixed(alias: string): string {
  return USER_COLUMNS.split(', ')
    .map((c) => `${alias}.${c}`)
    .join(', ');
}
