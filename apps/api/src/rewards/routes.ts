import type { FastifyInstance } from 'fastify';
import {
  RedeemRequestSchema,
  RedemptionSchema,
  RedemptionsQuerySchema,
  RedemptionsResponseSchema,
  RewardsQuerySchema,
  RewardsResponseSchema,
  type PaginationQuery,
  type RedeemRequest,
} from '@fitbro/shared';
import { requireAuth } from '../auth/middleware.js';
import type { Db } from '../db.js';
import { defineRoute, type RouteRegistry } from '../openapi.js';
import { listActiveRewards, listRedemptions, redeemReward } from './service.js';

export interface RewardRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
}

export function registerRewardRoutes({ app, registry, db, jwtSecret }: RewardRouteDeps): void {
  const auth = requireAuth({ db, jwtSecret });

  defineRoute(app, registry, {
    method: 'get',
    path: '/rewards',
    summary: 'Active Rewards (page size up to 50)',
    query: RewardsQuerySchema,
    responses: { 200: RewardsResponseSchema },
    preHandler: [auth],
    handler: async (req) => {
      const { page, pageSize, all } = req.query as PaginationQuery & { all?: string };
      return listActiveRewards(db, page, pageSize, req.auth!.userId, all === 'true');
    },
  });

  defineRoute(app, registry, {
    method: 'post',
    path: '/redemptions',
    summary: 'Redeem a Reward (201 new, 200 if the idempotency key was already used)',
    body: RedeemRequestSchema,
    responses: { 200: RedemptionSchema, 201: RedemptionSchema },
    preHandler: [auth],
    handler: async (req, reply) => {
      const { rewardId, idempotencyKey } = req.body as RedeemRequest;
      const { redemption, duplicate } = await redeemReward(db, req.auth!.userId, rewardId, idempotencyKey);
      return reply.status(duplicate ? 200 : 201).send(redemption);
    },
  });

  defineRoute(app, registry, {
    method: 'get',
    path: '/redemptions',
    summary: 'Redemption history, newest first (page size up to 50)',
    query: RedemptionsQuerySchema,
    responses: { 200: RedemptionsResponseSchema },
    preHandler: [auth],
    handler: async (req) => {
      const { page, pageSize } = req.query as PaginationQuery;
      return listRedemptions(db, req.auth!.userId, page, Math.min(pageSize, 50));
    },
  });
}
