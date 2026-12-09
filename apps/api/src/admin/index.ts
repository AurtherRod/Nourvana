import type { FastifyInstance } from 'fastify';
import type { Role } from '@fitbro/shared';
import { requireRole, type AuthMiddlewareDeps } from '../auth/middleware.js';
import type { Db } from '../db.js';
import { defineRoute, type DocumentedRoute, type RouteRegistry } from '../openapi.js';
import type { Notifier } from '../notifications/types.js';
import { registerAdjustmentRoutes } from './adjustments.js';
import { registerClubRoutes } from './club.js';
import { registerAuditLogRoutes } from './audit-log.js';
import { registerOverviewRoutes } from './overview.js';
import { registerSystemConfigRoutes } from './config.js';
import { registerUserDeletionRoutes } from './deletion.js';
import { registerUserExportRoutes } from './export.js';
import { registerRedemptionRoutes } from './redemptions.js';
import { registerReviewRoutes } from './review.js';
import { registerAdminRewardRoutes } from './rewards.js';
import { registerUserManagementRoutes } from './user-management.js';
import { registerAdminUserReadRoutes } from './users.js';
export const ADMIN_PREFIX = '/admin';
const ROLE_ORDER: Role[] = ['user', 'support', 'admin', 'super_admin'];
/** Roles that meet or exceed `min`. */
export const rolesAtLeast = (min: Role): Role[] => ROLE_ORDER.slice(ROLE_ORDER.indexOf(min));
/** Shared context handed to every admin feature module. */
export interface AdminContext {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
  /** Notification_Service; admin modules use only the optional capabilities they need. */
  notifier?: Notifier;
  authDeps: AuthMiddlewareDeps;
  /** preHandler requiring authentication and at least `min` Role (read from the DB per request). */
  guard: (min: Role) => ReturnType<typeof requireRole>;
  /** Registers a route under `/admin`; `path` is relative to the prefix, e.g. `/users/:id`. */
  route: (doc: DocumentedRoute) => void;
}
export type AdminModule = (ctx: AdminContext) => void;
/**
 * Feature modules. A later task adds its module file and one line here;
 * the modules do not share handlers.
 */
const modules: AdminModule[] = [
  registerAdminUserReadRoutes,
  registerUserManagementRoutes,
  registerAdjustmentRoutes,
  registerReviewRoutes,
  registerRedemptionRoutes,
  registerAdminRewardRoutes,
  registerSystemConfigRoutes,
  registerOverviewRoutes,
  registerAuditLogRoutes,
  registerUserDeletionRoutes,
  registerUserExportRoutes,
  registerClubRoutes,
];
export interface AdminRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
  notifier?: Notifier;
}
export function registerAdminRoutes({ app, registry, db, jwtSecret, notifier }: AdminRouteDeps): void {
  const authDeps: AuthMiddlewareDeps = { db, jwtSecret };
  const ctx: AdminContext = {
    app,
    registry,
    db,
    jwtSecret,
    notifier,
    authDeps,
    guard: (min) => requireRole(authDeps, ...rolesAtLeast(min)),
    route: (doc) => defineRoute(app, registry, { ...doc, path: `${ADMIN_PREFIX}${doc.path}` }),
  };
  for (const register of modules) register(ctx);
}
