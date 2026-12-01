import type { Queryable } from '../db.js';

/**
 * Revokes every live refresh token of an account. Call this in the same transaction that
 * bans the account or removes its Role (Requirements 14.11, 27.7).
 * Returns the number of tokens revoked.
 */
export async function revokeAllRefreshTokens(q: Queryable, userId: string): Promise<number> {
  const res = await q.query(
    `UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
  return res.rowCount ?? 0;
}
