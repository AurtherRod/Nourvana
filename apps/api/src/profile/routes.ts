import type { FastifyInstance } from 'fastify';
import {
  DailyStatsQuerySchema,
  DailyStatsResponseSchema,
  ProfileSchema,
  SummaryStatsResponseSchema,
  UpdateProfileRequestSchema,
  type DailyStatsQuery,
  type UpdateProfileRequest,
} from '@fitbro/shared';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Db } from '../db.js';
import { defineRoute, type RouteRegistry } from '../openapi.js';
import { deleteAccount, getDailyStats, getProfile, getSummaryStats, updateDisplayName } from './service.js';

export interface ProfileRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
}

export function registerProfileRoutes({ app, registry, db, jwtSecret }: ProfileRouteDeps): void {
  const auth = requireAuth({ db, jwtSecret });

  defineRoute(app, registry, {
    method: 'get',
    path: '/profile',
    summary: 'Get the caller Profile',
    responses: { 200: ProfileSchema },
    preHandler: [auth],
    handler: async (req) => getProfile(db, req.auth!.userId),
  });

  defineRoute(app, registry, {
    method: 'patch',
    path: '/profile',
    summary: 'Update the display name (1 to 50 characters)',
    body: UpdateProfileRequestSchema,
    responses: { 200: ProfileSchema },
    preHandler: [auth],
    handler: async (req) =>
      updateDisplayName(db, req.auth!.userId, (req.body as UpdateProfileRequest).displayName),
  });

  defineRoute(app, registry, {
    method: 'delete',
    path: '/profile',
    summary: 'Delete the caller account and its personal data',
    responses: { 204: z.null() },
    preHandler: [auth],
    handler: async (req, reply) => {
      await deleteAccount(db, req.auth!.userId);
      return reply.status(204).send();
    },
  });

  defineRoute(app, registry, {
    method: 'get',
    path: '/stats/daily',
    summary: 'Daily accepted steps and Coins earned (UTC days, range up to 90 days)',
    query: DailyStatsQuerySchema,
    responses: { 200: DailyStatsResponseSchema },
    preHandler: [auth],
    handler: async (req) => {
      const { from, to } = req.query as DailyStatsQuery;
      return getDailyStats(db, req.auth!.userId, from, to);
    },
  });

  defineRoute(app, registry, {
    method: 'get',
    path: '/stats/summary',
    summary: 'Lifetime steps, Coins earned and redeemed, and current streak',
    responses: { 200: SummaryStatsResponseSchema },
    preHandler: [auth],
    handler: async (req) => getSummaryStats(db, req.auth!.userId),
  });
}
