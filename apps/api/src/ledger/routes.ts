import type { FastifyInstance } from 'fastify';
import {
  TransactionsQuerySchema,
  TransactionsResponseSchema,
  WalletSchema,
  type PaginationQuery,
} from '@fitbro/shared';
import { requireAuth, type AuthMiddlewareDeps } from '../auth/middleware.js';
import type { Db } from '../db.js';
import { defineRoute, type RouteRegistry } from '../openapi.js';
import { getDailyCap, getWallet, listTransactions } from './service.js';

export interface LedgerRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query'>;
  jwtSecret: string;
}

export function registerLedgerRoutes({ app, registry, db, jwtSecret }: LedgerRouteDeps): void {
  const authDeps: AuthMiddlewareDeps = { db, jwtSecret };
  const auth = requireAuth(authDeps);

  defineRoute(app, registry, {
    method: 'get',
    path: '/wallet',
    summary: 'Current Coin balance, lifetime Coins earned, and the configured Daily_Cap',
    responses: { 200: WalletSchema },
    preHandler: [auth],
    handler: async (req) => {
      const [wallet, dailyCap] = await Promise.all([getWallet(db, req.auth!.userId), getDailyCap(db)]);
      return { ...wallet, dailyCap };
    },
  });

  defineRoute(app, registry, {
    method: 'get',
    path: '/wallet/transactions',
    summary: 'Transaction history, newest first (page size up to 50)',
    query: TransactionsQuerySchema,
    responses: { 200: TransactionsResponseSchema },
    preHandler: [auth],
    handler: async (req) => {
      const { page, pageSize } = req.query as PaginationQuery;
      return listTransactions(db, req.auth!.userId, page, pageSize);
    },
  });
}
