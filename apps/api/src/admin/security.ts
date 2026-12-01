import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { verifyAccessToken } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import type { RateLimiter, RateLimitRule } from '../rate-limit.js';

/** Administrator request budget on the Admin_API (Requirement 27.3). */
export const ADMIN_API_RATE_LIMIT: RateLimitRule = { limit: 120, windowMs: 60_000 };

export const ADMIN_REFRESH_COOKIE = 'admin_refresh';
export const ADMIN_REFRESH_COOKIE_PATH = '/admin/auth';

const CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const HSTS = 'max-age=31536000; includeSubDomains';
const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Authorization, Content-Type, Idempotency-Key, X-Request-Id';

const pathOf = (req: FastifyRequest): string => req.url.split('?')[0]!;

/** True for `/admin` and everything beneath it. */
export const isAdminPath = (path: string): boolean => path === '/admin' || path.startsWith('/admin/');

const isAdminAuthPath = (path: string): boolean =>
  path === ADMIN_REFRESH_COOKIE_PATH || path.startsWith(`${ADMIN_REFRESH_COOKIE_PATH}/`);

/** Reads one cookie value from the Cookie header, or undefined. */
export function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const cookieAttrs = `Path=${ADMIN_REFRESH_COOKIE_PATH}; HttpOnly; Secure; SameSite=Strict`;

/** Sets the refresh token cookie (27.4): HttpOnly, Secure, SameSite=Strict, scoped to /admin/auth. */
export function setRefreshCookie(reply: FastifyReply, token: string, maxAgeSeconds: number): void {
  void reply.header(
    'Set-Cookie',
    `${ADMIN_REFRESH_COOKIE}=${encodeURIComponent(token)}; ${cookieAttrs}; Max-Age=${Math.floor(maxAgeSeconds)}`,
  );
}

export function clearRefreshCookie(reply: FastifyReply): void {
  void reply.header('Set-Cookie', `${ADMIN_REFRESH_COOKIE}=; ${cookieAttrs}; Max-Age=0`);
}

export interface AdminSecurityOptions {
  /** The single origin allowed to call the Admin_API cross-origin (Dashboard_Origin). */
  dashboardOrigin?: string;
  /** Enables the per-administrator rate limit when provided together with `jwtSecret`. */
  rateLimiter?: RateLimiter;
  jwtSecret?: string;
  rule?: RateLimitRule;
}

/**
 * Network and session hardening for the Admin_API. Must be registered before the admin routes so
 * the hooks apply to them (Requirements 27.1, 27.2, 27.3, 27.5).
 */
export function registerAdminSecurity(app: FastifyInstance, opts: AdminSecurityOptions): void {
  const origin = opts.dashboardOrigin?.trim() || undefined;
  const rule = opts.rule ?? ADMIN_API_RATE_LIMIT;

  app.addHook('onRequest', async (req, reply) => {
    const path = pathOf(req);
    if (!isAdminPath(path)) return;

    void reply.header('Content-Security-Policy', CSP);
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('Strict-Transport-Security', HSTS);
    void reply.header('Cache-Control', 'no-store');

    // CORS permission headers only for the Dashboard_Origin; nothing for anyone else (27.1, 27.2).
    const requestOrigin = req.headers.origin;
    const allowed = origin !== undefined && requestOrigin === origin;
    if (requestOrigin !== undefined) void reply.header('Vary', 'Origin');
    if (allowed) {
      void reply.header('Access-Control-Allow-Origin', origin);
      void reply.header('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS' && requestOrigin !== undefined) {
      if (allowed) {
        void reply.header('Access-Control-Allow-Methods', ALLOWED_METHODS);
        void reply.header('Access-Control-Allow-Headers', ALLOWED_HEADERS);
        void reply.header('Access-Control-Max-Age', '600');
      }
      return reply.status(204).send();
    }

    // Per-administrator limit, keyed by the authenticated admin id. Unauthenticated requests are
    // rejected by the route guard; login has its own per-IP limit.
    if (!opts.rateLimiter || !opts.jwtSecret || isAdminAuthPath(path)) return;
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer (\S+)$/i.exec(header) : null;
    const claims = match ? await verifyAccessToken(opts.jwtSecret, match[1]!) : null;
    if (!claims || claims.scope !== 'admin') return;
    const res = await opts.rateLimiter.consume(`admin-api:${claims.userId}`, rule);
    if (!res.allowed) {
      void reply.header('Retry-After', String(Math.max(1, Math.ceil(res.retryAfterMs / 1000))));
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
    }
  });
}
