import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Db } from './db.js';
import { AppError, GENERIC_500_MESSAGE, errorBody } from './errors.js';
import { stdoutSink, type LogSink, type RequestLog } from './logging.js';
import { generateOpenApi, RouteRegistry } from './openapi.js';
import { AuthService } from './auth/service.js';
import { registerAuthRoutes } from './auth/routes.js';
import { AdminAuthService, registerAdminAuthRoutes } from './auth/admin.js';
import { registerAdminRoutes } from './admin/index.js';
import { registerAdminSecurity } from './admin/security.js';
import { registerLedgerRoutes } from './ledger/routes.js';
import { registerNotificationRoutes } from './notifications/routes.js';
import { registerRewardRoutes } from './rewards/routes.js';
import { registerProfileRoutes } from './profile/routes.js';
import { registerNourvanaRoutes } from './nourvana/routes.js';
import { registerStepRoutes } from './steps/routes.js';
import { noopNotifier, type Notifier } from './notifications/types.js';
import type { SocialVerifier } from './auth/social.js';
import { InMemoryRateLimiter, type RateLimiter, type RateLimitRule } from './rate-limit.js';

export interface AppDeps {
  db: Pick<Db, 'query'>;
  nodeEnv?: string;
  logSink?: LogSink;
  rateLimiter?: RateLimiter;
  /** Only origin allowed cross-origin access to /admin (Dashboard_Origin); defaults to DASHBOARD_ORIGIN. */
  dashboardOrigin?: string;
  /** Per-administrator Admin_API limit; defaults to 120 requests per minute. Tests may raise it. */
  adminRateLimit?: RateLimitRule;
  /** Notification_Service used after Coin awards; defaults to a no-op. Injectable for tests. */
  notifier?: Notifier;
  /** Enables the /auth endpoints when provided. */
  auth?: {
    db: Pick<Db, 'query' | 'connect'>;
    jwtSecret: string;
    social?: SocialVerifier;
  };
}

export interface BuiltApp {
  app: FastifyInstance;
  registry: RouteRegistry;
  rateLimiter: RateLimiter;
}

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;
const HTTPS_EXEMPT_PATHS = new Set(['/health']);

export function buildApp(deps: AppDeps): BuiltApp {
  const nodeEnv = deps.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const sink = deps.logSink ?? stdoutSink;
  const rateLimiter = deps.rateLimiter ?? new InMemoryRateLimiter();
  const registry = new RouteRegistry();

  const app = Fastify({
    logger: false,
    // Behind a TLS-terminating proxy in production; lets request.protocol reflect X-Forwarded-Proto.
    trustProxy: isProduction,
    requestIdHeader: false,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    },
  });

  app.addHook('onRequest', async (req, reply) => {
    void reply.header('x-request-id', req.id);
    if (isProduction && req.protocol !== 'https' && !HTTPS_EXEMPT_PATHS.has(req.url.split('?')[0]!)) {
      throw new AppError(426, 'HTTPS_REQUIRED', 'HTTPS is required.');
    }
  });

  registerAdminSecurity(app, {
    dashboardOrigin: deps.dashboardOrigin ?? process.env.DASHBOARD_ORIGIN,
    rateLimiter,
    jwtSecret: deps.auth?.jwtSecret,
    rule: deps.adminRateLimit,
  });

  app.addHook('onResponse', async (req, reply) => {
    const entry: RequestLog = {
      requestId: req.id,
      method: req.method,
      route: req.routeOptions?.url ?? 'unmatched',
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime * 100) / 100,
    };
    sink({ level: 'info', msg: 'request', ...entry });
  });

  app.setNotFoundHandler(async (_req, reply) => {
    return reply.status(404).send(errorBody('NOT_FOUND', 'Resource not found.'));
  });

  app.setErrorHandler(async (err: FastifyError | AppError, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send(errorBody(err.code, err.message, err.fields));
    }
    const status = (err as FastifyError).statusCode;
    if (status && status >= 400 && status < 500) {
      // Framework-level client errors (malformed JSON, unsupported media type, payload too large).
      const code = status === 400 ? 'VALIDATION_ERROR' : 'BAD_REQUEST';
      return reply.status(status).send(errorBody(code, 'The request could not be processed.'));
    }
    // Internal detail goes to the log only, never to the client (Requirement 12.4).
    sink({
      level: 'error',
      msg: 'unhandled_error',
      requestId: req.id,
      route: req.routeOptions?.url ?? 'unmatched',
      errorName: err.name,
      errorMessage: err.message,
      stack: err.stack,
    });
    return reply.status(500).send(errorBody('INTERNAL_ERROR', GENERIC_500_MESSAGE));
  });

  app.get('/health', async (_req, reply) => {
    try {
      await deps.db.query('SELECT 1');
      return reply.status(200).send({ status: 'ok' });
    } catch {
      return reply.status(503).send({ status: 'unavailable' });
    }
  });

  if (deps.auth) {
    registerAuthRoutes({ app, registry, rateLimiter, service: new AuthService(deps.auth) });
    registerAdminAuthRoutes({ app, registry, rateLimiter, service: new AdminAuthService(deps.auth) });
    registerLedgerRoutes({ app, registry, db: deps.auth.db, jwtSecret: deps.auth.jwtSecret });
    registerStepRoutes({
      app, registry, db: deps.auth.db, jwtSecret: deps.auth.jwtSecret, notifier: deps.notifier ?? noopNotifier,
    });
    registerNotificationRoutes({ app, registry, db: deps.auth.db, jwtSecret: deps.auth.jwtSecret });
    registerRewardRoutes({ app, registry, db: deps.auth.db, jwtSecret: deps.auth.jwtSecret });
    registerProfileRoutes({ app, registry, db: deps.auth.db, jwtSecret: deps.auth.jwtSecret });
    registerNourvanaRoutes({ app, registry, db: deps.auth.db, jwtSecret: deps.auth.jwtSecret, rateLimiter });
    registerAdminRoutes({
      app, registry, db: deps.auth.db, jwtSecret: deps.auth.jwtSecret, notifier: deps.notifier,
    });
  }
  app.get('/openapi.json', async () => generateOpenApi(registry));

  return { app, registry, rateLimiter };
}
