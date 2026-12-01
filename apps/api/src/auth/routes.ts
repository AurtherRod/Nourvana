import type { FastifyInstance } from 'fastify';
import {
  AuthResponseSchema,
  LoginRequestSchema,
  LogoutRequestSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  SocialSignInRequestSchema,
  type LoginRequest,
  type LogoutRequest,
  type RefreshRequest,
  type RegisterRequest,
  type SocialSignInRequest,
} from '@fitbro/shared';
import { defineRoute, type RouteRegistry } from '../openapi.js';
import { rateLimit, type RateLimiter } from '../rate-limit.js';
import type { AuthService } from './service.js';

/** Login attempts allowed per IP per minute (Requirement 1.9). */
export const LOGIN_RATE_LIMIT = { limit: 10, windowMs: 60_000 };

export interface AuthRouteDeps {
  app: FastifyInstance;
  registry: RouteRegistry;
  service: AuthService;
  rateLimiter: RateLimiter;
}

export function registerAuthRoutes({ app, registry, service, rateLimiter }: AuthRouteDeps): void {
  defineRoute(app, registry, {
    method: 'post',
    path: '/auth/register',
    summary: 'Register a user and create a Wallet',
    body: RegisterRequestSchema,
    responses: { 201: AuthResponseSchema },
    handler: async (req, reply) => reply.status(201).send(await service.register(req.body as RegisterRequest)),
  });

  defineRoute(app, registry, {
    method: 'post',
    path: '/auth/login',
    summary: 'Log in with email and password',
    body: LoginRequestSchema,
    responses: { 200: AuthResponseSchema },
    preHandler: [rateLimit({ limiter: rateLimiter, rule: LOGIN_RATE_LIMIT, name: 'login' })],
    handler: async (req) => service.login(req.body as LoginRequest),
  });

  defineRoute(app, registry, {
    method: 'post',
    path: '/auth/refresh',
    summary: 'Exchange a refresh token for new tokens (rotation)',
    body: RefreshRequestSchema,
    responses: { 200: AuthResponseSchema },
    handler: async (req) => service.refresh((req.body as RefreshRequest).refreshToken),
  });

  defineRoute(app, registry, {
    method: 'post',
    path: '/auth/logout',
    summary: 'Revoke a refresh token',
    body: LogoutRequestSchema,
    handler: async (req, reply) => {
      await service.logout((req.body as LogoutRequest).refreshToken);
      return reply.status(204).send();
    },
  });

  for (const provider of ['apple', 'google'] as const) {
    defineRoute(app, registry, {
      method: 'post',
      path: `/auth/social/${provider}`,
      summary: `Sign in with ${provider === 'apple' ? 'Apple' : 'Google'}`,
      body: SocialSignInRequestSchema,
      responses: { 200: AuthResponseSchema },
      // Shares the login limiter so social endpoints cannot be used to bypass it.
      preHandler: [rateLimit({ limiter: rateLimiter, rule: LOGIN_RATE_LIMIT, name: 'login' })],
      handler: async (req) => service.socialSignIn(provider, req.body as SocialSignInRequest),
    });
  }
}
