import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

/** User access token lifetime: 15 minutes (Requirement 1.4). */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
/** User refresh token lifetime: 30 days (Requirement 1.4). */
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Admin access token lifetime: 10 minutes (Requirement 14.2). */
export const ADMIN_ACCESS_TOKEN_TTL_SECONDS = 10 * 60;
/** Admin refresh token lifetime: 8 hours (Requirement 14.2). */
export const ADMIN_REFRESH_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

export type TokenScope = 'user' | 'admin';

export interface AccessClaims {
  userId: string;
  scope: TokenScope;
}

const key = (secret: string): Uint8Array => new TextEncoder().encode(secret);

export async function signAccessToken(
  secret: string,
  claims: AccessClaims,
  ttlSeconds: number = ACCESS_TOKEN_TTL_SECONDS,
): Promise<string> {
  return new SignJWT({ scope: claims.scope })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key(secret));
}

/** Returns the claims, or null when the token is invalid or expired. */
export async function verifyAccessToken(secret: string, token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string') return null;
    const scope = payload.scope === 'admin' ? 'admin' : 'user';
    return { userId: payload.sub, scope };
  } catch {
    return null;
  }
}

/** Opaque, high-entropy refresh token. Only its hash is persisted. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 is appropriate here: the input is 256 bits of randomness, not a password. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
