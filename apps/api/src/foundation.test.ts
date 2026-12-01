import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from './app.js';
import { withTransaction, type PoolClientLike } from './db.js';
import { GENERIC_500_MESSAGE } from './errors.js';
import type { LogEntry } from './logging.js';
import { InMemoryRateLimiter } from './rate-limit.js';
import { validate } from './validation.js';

function setup(opts: { query?: () => Promise<unknown>; nodeEnv?: string } = {}) {
  const logs: LogEntry[] = [];
  const db = {
    query: (opts.query ?? (async () => ({ rows: [], rowCount: 0 }))) as never,
  };
  const built = buildApp({
    db,
    logSink: (e) => logs.push(e),
    rateLimiter: new InMemoryRateLimiter(),
    nodeEnv: opts.nodeEnv ?? 'test',
  });
  return { ...built, logs };
}

describe('validation middleware (Req 10.11)', () => {
  it('returns 400 with per-field errors and does not run the handler', async () => {
    const { app } = setup();
    let ran = false;
    app.post(
      '/v',
      { preHandler: validate({ body: z.object({ steps: z.number().int(), name: z.string() }) }) },
      async () => {
        ran = true;
        return { ok: true };
      },
    );
    const res = await app.inject({ method: 'POST', url: '/v', payload: { steps: 'x' } });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    const paths = body.error.fields.map((f: { path: string }) => f.path).sort();
    expect(paths).toEqual(['name', 'steps']);
    expect(ran).toBe(false);
  });

  it('passes valid input through', async () => {
    const { app } = setup();
    app.post('/v', { preHandler: validate({ body: z.object({ n: z.number() }) }) }, async (req) => req.body);
    const res = await app.inject({ method: 'POST', url: '/v', payload: { n: 3 } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ n: 3 });
  });
});

describe('global error handler (Req 12.4)', () => {
  it('returns a generic 500 body without internal details', async () => {
    const { app, logs } = setup();
    app.get('/boom', async () => {
      throw new Error('secret db password=hunter2 at /srv/internal.ts');
    });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL_ERROR', message: GENERIC_500_MESSAGE } });
    expect(res.body).not.toMatch(/hunter2|internal\.ts|stack/);
    // Detail is logged server-side only.
    expect(logs.some((l) => l.msg === 'unhandled_error')).toBe(true);
  });

  it('returns the JSON 404 body for unknown routes', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});

describe('/health (Req 12.5)', () => {
  it('returns 200 when the database responds', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('returns 503 when the database fails', async () => {
    const { app } = setup({
      query: async () => {
        throw new Error('connection refused');
      },
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unavailable' });
    expect(res.body).not.toContain('refused');
  });

  it('is exempt from HTTPS enforcement in production while other routes are not', async () => {
    const { app } = setup({ nodeEnv: 'production' });
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/openapi.json' })).statusCode).toBe(426);
  });
});

describe('request logging redaction (Req 12.3)', () => {
  it('logs only whitelisted fields, never bodies, queries, or headers', async () => {
    const { app, logs } = setup();
    app.post('/steps', async () => ({ ok: true }));
    await app.inject({
      method: 'POST',
      url: '/steps?token=querysecret',
      headers: { authorization: 'Bearer supersecrettoken', 'x-request-id': 'req-1' },
      payload: { steps: 98765, password: 'pw-secret' },
    });
    const entry = logs.find((l) => l.msg === 'request');
    expect(entry).toBeDefined();
    expect(Object.keys(entry!).sort()).toEqual(
      ['durationMs', 'level', 'method', 'msg', 'requestId', 'route', 'status'].sort(),
    );
    expect(entry).toMatchObject({ requestId: 'req-1', method: 'POST', route: '/steps', status: 200 });
    const serialized = JSON.stringify(logs);
    for (const s of ['supersecrettoken', 'pw-secret', 'querysecret', '98765']) {
      expect(serialized).not.toContain(s);
    }
  });
});

describe('withTransaction (Req 11.6)', () => {
  function fakeDb() {
    const calls: string[] = [];
    const released: unknown[] = [];
    const client: PoolClientLike = {
      query: (async (text: string) => {
        calls.push(text);
        return { rows: [], rowCount: 0 };
      }) as never,
      release: (e) => released.push(e),
    };
    return { db: { connect: async () => client }, calls, released };
  }

  it('commits on success', async () => {
    const { db, calls, released } = fakeDb();
    const out = await withTransaction(db, async (tx) => {
      await tx.query('INSERT 1');
      return 42;
    });
    expect(out).toBe(42);
    expect(calls).toEqual(['BEGIN', 'INSERT 1', 'COMMIT']);
    expect(released).toHaveLength(1);
  });

  it('rolls back and rethrows on failure', async () => {
    const { db, calls, released } = fakeDb();
    await expect(
      withTransaction(db, async () => {
        throw new Error('fail');
      }),
    ).rejects.toThrow('fail');
    expect(calls).toEqual(['BEGIN', 'ROLLBACK']);
    expect(released).toHaveLength(1);
  });
});
