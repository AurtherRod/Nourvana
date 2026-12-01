import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

export interface RateLimitRule {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

/** Swappable limiter (in-memory now, distributed store such as Redis later). */
export interface RateLimiter {
  consume(key: string, rule: RateLimitRule): Promise<RateLimitResult>;
}

/** Single-instance sliding-window-log limiter. */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  async consume(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
    const now = this.now();
    const cutoff = now - rule.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= rule.limit) {
      this.hits.set(key, recent);
      return { allowed: false, remaining: 0, retryAfterMs: recent[0]! + rule.windowMs - now };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, remaining: rule.limit - recent.length, retryAfterMs: 0 };
  }
}

export interface RateLimitOptions {
  limiter: RateLimiter;
  rule: RateLimitRule;
  /** Namespace so different rules do not share counters. */
  name: string;
  /** Defaults to the client IP. */
  keyFn?: (req: FastifyRequest) => string;
}

/** preHandler factory returning 429 RATE_LIMITED when the rule is exceeded. */
export function rateLimit(opts: RateLimitOptions) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const id = opts.keyFn ? opts.keyFn(req) : req.ip;
    const res = await opts.limiter.consume(`${opts.name}:${id}`, opts.rule);
    if (!res.allowed) {
      void reply.header('Retry-After', String(Math.max(1, Math.ceil(res.retryAfterMs / 1000))));
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
    }
  };
}
