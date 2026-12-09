import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  AppLimitRequestSchema,
  BodyUpdateRequestSchema,
  CategoriesRequestSchema,
  ConsentRequestSchema,
  ConsentStateSchema,
  InviteCheckQuerySchema,
  DeviceMetricsRequestSchema,
  LocationBatchRequestSchema,
  MemberDetailsRequestSchema,
  NourvanaMeSchema,
  PartnerConsentRequestSchema,
  PartnerWebhookSchema,
  WaitlistRequestSchema,
  WeeklySummarySchema,
  type AppLimitRequest,
  type BodyUpdateRequest,
  type CategoriesRequest,
  type ConsentRequest,
  type DeviceMetricsRequest,
  type LocationBatchRequest,
  type MemberDetailsRequest,
} from '@fitbro/shared';
import { requireAuth } from '../auth/middleware.js';
import type { Db } from '../db.js';
import { AppError } from '../errors.js';
import { defineRoute, type RouteRegistry } from '../openapi.js';
import { rateLimit, type RateLimiter } from '../rate-limit.js';
import {
  completeSetup,
  exportData,
  getConsent,
  getMe,
  getWeekly,
  joinWaitlist,
  resolveInvite,
  saveAppLimit,
  saveBody,
  saveCategories,
  saveConsent,
  saveDetails,
  saveDeviceMetrics,
  saveLocations,
  setPartnerConsent,
} from './service.js';

export interface NourvanaRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  db: Pick<Db, 'query' | 'connect'>;
  jwtSecret: string;
  rateLimiter: RateLimiter;
}

const Ok = z.object({ ok: z.literal(true) });
const ok = { ok: true } as const;

export function registerNourvanaRoutes({ app, registry, db, jwtSecret, rateLimiter }: NourvanaRouteDeps): void {
  const auth = requireAuth({ db, jwtSecret });
  const uid = (req: { auth?: { userId: string } }) => req.auth!.userId;

  defineRoute(app, registry, {
    method: 'post',
    path: '/waitlist',
    summary: 'Join the Nourvana Club waitlist with an email',
    body: WaitlistRequestSchema,
    responses: { 200: Ok },
    preHandler: [rateLimit({ limiter: rateLimiter, rule: { limit: 10, windowMs: 60_000 }, name: 'waitlist' })],
    handler: async (req) => {
      await joinWaitlist(db, (req.body as { email: string }).email);
      return ok;
    },
  });
  defineRoute(app, registry, {
    method: 'get',
    path: '/invites/check',
    summary: 'Check whether an invite code is valid',
    query: InviteCheckQuerySchema,
    responses: { 200: z.object({ valid: z.boolean() }) },
    preHandler: [rateLimit({ limiter: rateLimiter, rule: { limit: 20, windowMs: 60_000 }, name: 'invite-check' })],
    handler: async (req) => ({ valid: (await resolveInvite(db, (req.query as { code: string }).code)).valid }),
  });

  defineRoute(app, registry, {
    method: 'get', path: '/me', summary: 'Member dashboard: profile, BMI, tier, streak and today',
    responses: { 200: NourvanaMeSchema }, preHandler: [auth],
    handler: async (req) => getMe(db, uid(req)),
  });
  defineRoute(app, registry, {
    method: 'get', path: '/me/consent', summary: 'Current consent state',
    responses: { 200: ConsentStateSchema }, preHandler: [auth],
    handler: async (req) => getConsent(db, uid(req)),
  });
  defineRoute(app, registry, {
    method: 'post', path: '/me/consent', summary: 'Record required consent and the optional partner-sharing choice',
    body: ConsentRequestSchema, responses: { 200: ConsentStateSchema }, preHandler: [auth],
    handler: async (req) => saveConsent(db, uid(req), req.body as ConsentRequest),
  });
  defineRoute(app, registry, {
    method: 'put', path: '/me/consent/partner', summary: 'Grant or withdraw partner-sharing consent',
    body: PartnerConsentRequestSchema, responses: { 200: ConsentStateSchema }, preHandler: [auth],
    handler: async (req) => setPartnerConsent(db, uid(req), (req.body as { granted: boolean }).granted),
  });
  defineRoute(app, registry, {
    method: 'put', path: '/me/details', summary: 'Save name, date of birth, sex, height, weight and location',
    body: MemberDetailsRequestSchema, responses: { 200: NourvanaMeSchema }, preHandler: [auth],
    handler: async (req) => {
      await saveDetails(db, uid(req), req.body as MemberDetailsRequest);
      return getMe(db, uid(req));
    },
  });
  defineRoute(app, registry, {
    method: 'put', path: '/me/body', summary: 'Edit height or weight; BMI recalculates',
    body: BodyUpdateRequestSchema, responses: { 200: NourvanaMeSchema }, preHandler: [auth],
    handler: async (req) => {
      await saveBody(db, uid(req), req.body as BodyUpdateRequest);
      return getMe(db, uid(req));
    },
  });
  defineRoute(app, registry, {
    method: 'put', path: '/me/categories', summary: 'Choose reward categories (at least one)',
    body: CategoriesRequestSchema, responses: { 200: NourvanaMeSchema }, preHandler: [auth],
    handler: async (req) => {
      await saveCategories(db, uid(req), (req.body as CategoriesRequest).categories);
      return getMe(db, uid(req));
    },
  });
  defineRoute(app, registry, {
    method: 'put', path: '/me/app-limit', summary: 'Set the daily screen-time limit',
    body: AppLimitRequestSchema, responses: { 200: NourvanaMeSchema }, preHandler: [auth],
    handler: async (req) => {
      await saveAppLimit(db, uid(req), req.body as AppLimitRequest);
      return getMe(db, uid(req));
    },
  });
  defineRoute(app, registry, {
    method: 'post', path: '/me/setup/complete', summary: 'Finish first-run setup',
    responses: { 200: NourvanaMeSchema }, preHandler: [auth],
    handler: async (req) => {
      await completeSetup(db, uid(req));
      return getMe(db, uid(req));
    },
  });
  defineRoute(app, registry, {
    method: 'post', path: '/me/device-metrics', summary: 'Device-measured screen time and sleep for the last 3 days',
    body: DeviceMetricsRequestSchema, responses: { 200: NourvanaMeSchema }, preHandler: [auth],
    handler: async (req) => {
      await saveDeviceMetrics(db, uid(req), req.body as DeviceMetricsRequest);
      return getMe(db, uid(req));
    },
  });
  defineRoute(app, registry, {
    method: 'post', path: '/me/locations', summary: 'Location fixes used only to verify steps were walked (kept 30 days)',
    body: LocationBatchRequestSchema, responses: { 200: z.object({ stored: z.number().int() }) }, preHandler: [auth],
    handler: async (req) => saveLocations(db, uid(req), req.body as LocationBatchRequest),
  });
  defineRoute(app, registry, {
    method: 'get', path: '/me/weekly', summary: 'Weekly summary and growth percentage',
    responses: { 200: WeeklySummarySchema }, preHandler: [auth],
    handler: async (req) => getWeekly(db, uid(req)),
  });
  defineRoute(app, registry, {
    method: 'get', path: '/me/export', summary: 'Download all personal data held about the member',
    responses: { 200: z.record(z.unknown()) }, preHandler: [auth],
    handler: async (req) => exportData(db, uid(req)),
  });

  // Partner confirms a redemption. Authenticated by a shared key, not a member session.
  defineRoute(app, registry, {
    method: 'post',
    path: '/partner/webhook',
    summary: 'Partner confirms a redemption by its one-time token',
    body: PartnerWebhookSchema,
    responses: { 200: Ok },
    preHandler: [rateLimit({ limiter: rateLimiter, rule: { limit: 120, windowMs: 60_000 }, name: 'partner-webhook' })],
    handler: async (req) => {
      const secret = process.env.PARTNER_WEBHOOK_SECRET;
      const given = String(req.headers['x-partner-key'] ?? '');
      const a = Buffer.from(given);
      const b = Buffer.from(secret ?? '');
      if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid partner key.');
      }
      const { token } = req.body as { token: string };
      const res = await db.query(
        `UPDATE redemptions SET status = 'fulfilled', redemption_token = NULL
          WHERE redemption_token = $1 AND status = 'pending'`,
        [token],
      );
      if (!res.rowCount) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Redemption token not found or already used.');
      return ok;
    },
  });
}
