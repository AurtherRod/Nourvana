import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '@fitbro/shared';
import { AppError } from '../errors.js';
import { requireRole } from './middleware.js';
import { signAccessToken } from './tokens.js';

const SECRET = 'test-secret-test-secret-test-secret';
const RANK: Record<Role, number> = { user: 0, support: 1, admin: 2, super_admin: 3 };
const ROLES: Role[] = ['user', 'support', 'admin', 'super_admin'];

/** An Admin_API endpoint is characterised by its minimum required Role. */
const rolesAtOrAbove = (min: Role): Role[] => ROLES.filter((r) => RANK[r] >= RANK[min]);

async function call(callerRole: Role, minRole: Role): Promise<{ status: number; audited: boolean }> {
  let audited = false;
  const db = {
    query: async (sql: string) => {
      if (sql.includes('INSERT INTO audit_entries')) {
        audited = true;
        return { rows: [], rowCount: 1 };
      }
      return {
        rows: [{ role: callerRole, user_status: 'active', deleted_at: null, mfa_enabled: true }],
        rowCount: 1,
      };
    },
  };
  const token = await signAccessToken(SECRET, { userId: 'u1', scope: 'admin' });
  const req = {
    headers: { authorization: `Bearer ${token}` },
    method: 'POST',
    url: '/admin/x',
    id: 'req-1',
  } as unknown as FastifyRequest;
  const handler = requireRole({ db: db as never, jwtSecret: SECRET }, ...rolesAtOrAbove(minRole));
  try {
    await handler(req, {} as FastifyReply);
    return { status: 200, audited };
  } catch (e) {
    if (e instanceof AppError) return { status: e.statusCode, audited };
    throw e;
  }
}

describe('role-based access', () => {
  // Feature: steps-rewards-app, Property 17: Role-based access is enforced per endpoint
  // **Validates: Requirements 7.12, 14.5, 22.5**
  it('succeeds only when caller Role meets or exceeds the endpoint minimum Role, else 403', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ROLES),
        fc.constantFrom<Role>('support', 'admin', 'super_admin'),
        async (callerRole, minRole) => {
          const { status, audited } = await call(callerRole, minRole);
          if (RANK[callerRole] >= RANK[minRole]) {
            expect(status).toBe(200);
            expect(audited).toBe(false);
          } else {
            expect(status).toBe(403);
            expect(audited).toBe(true);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
