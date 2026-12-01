/**
 * Unit tests for Notification_Service, the Expo client and the reminder job
 * (Requirements 9.2, 9.3, 9.4, 9.6, 9.7, 9.8). Uses a fake Queryable and injected push/HTTP/sleep.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../db.js';
import { ExpoPushClient, type PushClient, type PushHttpClient, type PushMessage, type PushResult } from './expo.js';
import { runDailyReminders } from './reminders.js';
import { MAX_RETRIES, NotificationService } from './service.js';

interface FakeState {
  settings?: Record<string, boolean>; // undefined => no settings row
  tokens: { id: string; token: string; platform: string }[];
  deleted: string[];
  failures: unknown[][];
}

function fakeDb(state: FakeState): Queryable {
  return {
    async query(text: string, values: unknown[] = []) {
      let rows: unknown[] = [];
      if (text.includes('FROM notification_settings')) {
        const col = /SELECT (\w+) AS enabled/.exec(text)![1]!;
        rows = state.settings ? [{ enabled: state.settings[col] }] : [];
      } else if (text.startsWith('DELETE FROM device_tokens')) {
        state.deleted.push(values[0] as string);
      } else if (text.includes('FROM device_tokens')) {
        rows = state.tokens;
      } else if (text.includes('INSERT INTO notification_failures')) {
        state.failures.push(values);
      }
      return { rows: rows as never[], rowCount: rows.length };
    },
  };
}

function setup(
  results: PushResult[] | ((m: PushMessage, call: number) => PushResult),
  opts: Partial<FakeState> = {},
) {
  const state: FakeState = { tokens: [{ id: 't1', token: 'ExpoToken[1]', platform: 'ios' }], deleted: [], failures: [], ...opts };
  const sent: PushMessage[] = [];
  const push: PushClient = {
    async send(m) {
      sent.push(m);
      const n = sent.length;
      return typeof results === 'function' ? results(m, n) : (results[Math.min(n - 1, results.length - 1)] ?? { status: 'ok' });
    },
  };
  const sleeps: number[] = [];
  const logs: unknown[] = [];
  const service = new NotificationService({
    db: fakeDb(state),
    push,
    sleep: async (ms) => void sleeps.push(ms),
    logSink: (e) => void logs.push(e),
  });
  return { service, state, sent, sleeps, logs };
}

const OK: PushResult = { status: 'ok' };
const ERR: PushResult = { status: 'error', message: 'boom' };

describe('NotificationService payloads', () => {
  it('coins earned (9.2)', async () => {
    const { service, sent } = setup([OK]);
    await service.coinsEarned('u1', 25);
    await service.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'ExpoToken[1]', data: { type: 'coins_earned', coins: 25 } });
    expect(sent[0]!.body).toContain('25 Coins');
  });

  it('cap reached (9.3)', async () => {
    const { service, sent } = setup([OK]);
    await service.dailyCapReached('u1');
    await service.flush();
    expect(sent[0]).toMatchObject({ data: { type: 'cap_reached' } });
    expect(sent[0]!.body.toLowerCase()).toContain('cap');
  });

  it('redemption status change (9.4)', async () => {
    const { service, sent } = setup([OK]);
    await service.redemptionStatusChanged('u1', 'fulfilled', 'Coffee');
    await service.flush();
    expect(sent[0]).toMatchObject({ data: { type: 'redemption', status: 'fulfilled' } });
    expect(sent[0]!.body).toContain('Coffee');
    expect(sent[0]!.body).toContain('fulfilled');
  });

  it('user status change', async () => {
    const { service, sent } = setup([OK]);
    await service.userStatusChanged('u1', 'suspended');
    await service.flush();
    expect(sent[0]).toMatchObject({ data: { type: 'account', status: 'suspended' } });
    expect(sent[0]!.body).toContain('suspended');
  });

  it('daily reminder (when opted in)', async () => {
    const { service, sent } = setup([OK], { settings: { daily_reminder: true } });
    await service.dailyReminder('u1');
    await service.flush();
    expect(sent[0]).toMatchObject({ data: { type: 'daily_reminder' } });
  });

  it('sends to every registered device', async () => {
    const { service, sent } = setup([OK], {
      tokens: [
        { id: 'a', token: 'A', platform: 'ios' },
        { id: 'b', token: 'B', platform: 'android' },
      ],
    });
    await service.dailyCapReached('u1');
    await service.flush();
    expect(sent.map((m) => m.to).sort()).toEqual(['A', 'B']);
  });
});

describe('category gating (9.6)', () => {
  it('sends nothing when the category is disabled', async () => {
    const { service, sent } = setup([OK], { settings: { coins_earned: false } });
    await service.coinsEarned('u1', 5);
    await service.flush();
    expect(sent).toHaveLength(0);
  });

  it('only the disabled category is suppressed', async () => {
    const { service, sent } = setup([OK], { settings: { coins_earned: false, cap_reached: true } });
    await service.coinsEarned('u1', 5);
    await service.dailyCapReached('u1');
    await service.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ type: 'cap_reached' });
  });

  it('without a settings row, defaults on except daily reminder', async () => {
    const { service, sent } = setup([OK]);
    await service.coinsEarned('u1', 5);
    await service.dailyReminder('u1');
    await service.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ type: 'coins_earned' });
  });
});

describe('retry and failure handling (9.7, 9.8)', () => {
  it('retries up to 3 times (4 attempts) then records the failure', async () => {
    const { service, sent, sleeps, state, logs } = setup([ERR]);
    await service.coinsEarned('u1', 1);
    await service.flush();
    expect(MAX_RETRIES).toBe(3);
    expect(sent).toHaveLength(4);
    expect(sleeps).toHaveLength(3);
    expect(state.failures).toEqual([['u1', 'coins_earned', 'ios', 4, 'boom']]);
    expect(logs.length).toBeGreaterThan(0);
  });

  it('stops retrying once an attempt succeeds and records nothing', async () => {
    const { service, sent, state } = setup([ERR, ERR, OK]);
    await service.coinsEarned('u1', 1);
    await service.flush();
    expect(sent).toHaveLength(3);
    expect(state.failures).toHaveLength(0);
  });

  it('deletes an invalid token without retrying', async () => {
    const { service, sent, sleeps, state } = setup([{ status: 'invalid_token' }]);
    await service.coinsEarned('u1', 1);
    await service.flush();
    expect(sent).toHaveLength(1);
    expect(sleeps).toHaveLength(0);
    expect(state.deleted).toEqual(['t1']);
    expect(state.failures).toHaveLength(0);
  });

  it('does not block the caller while retries are pending', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const state: FakeState = { tokens: [{ id: 't1', token: 'T', platform: 'ios' }], deleted: [], failures: [] };
    const push: PushClient = { send: vi.fn(async () => ERR) };
    const service = new NotificationService({ db: fakeDb(state), push, sleep: () => gate, logSink: () => undefined });
    await service.coinsEarned('u1', 1); // resolves without waiting for retries
    let flushed = false;
    const flushing = service.flush().then(() => (flushed = true));
    await new Promise((r) => setImmediate(r));
    expect(flushed).toBe(false);
    release();
    await flushing;
    expect(state.failures).toHaveLength(1);
  });

  it('swallows DB errors instead of throwing to the caller', async () => {
    const logs: unknown[] = [];
    const db: Queryable = { query: async () => Promise.reject(new Error('db down')) };
    const service = new NotificationService({ db, push: { send: async () => OK }, logSink: (e) => void logs.push(e) });
    await expect(service.coinsEarned('u1', 1)).resolves.toBeUndefined();
    await service.flush();
    expect(logs).toHaveLength(1);
  });
});

describe('ExpoPushClient', () => {
  const msg: PushMessage = { to: 'T', title: 't', body: 'b' };
  const http = (status: number, body: unknown): PushHttpClient => async () => ({ status, json: async () => body });

  it('returns ok for an ok ticket and sends auth header', async () => {
    const spy = vi.fn(http(200, { data: [{ status: 'ok' }] }));
    const r = await new ExpoPushClient(spy, 'secret').send(msg);
    expect(r).toEqual({ status: 'ok' });
    const init = spy.mock.calls[0]![1];
    expect(init.headers.authorization).toBe('Bearer secret');
    expect(JSON.parse(init.body)).toEqual([msg]);
  });

  it('maps DeviceNotRegistered to invalid_token', async () => {
    const r = await new ExpoPushClient(
      http(200, { data: [{ status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] }),
    ).send(msg);
    expect(r).toEqual({ status: 'invalid_token' });
  });

  it('maps other ticket errors, bad responses and thrown errors to error', async () => {
    const e1 = await new ExpoPushClient(http(200, { data: [{ status: 'error', message: 'nope' }] })).send(msg);
    expect(e1).toEqual({ status: 'error', message: 'nope' });
    const e2 = await new ExpoPushClient(http(500, 'x')).send(msg);
    expect(e2.status).toBe('error');
    const e3 = await new ExpoPushClient(async () => Promise.reject(new Error('net'))).send(msg);
    expect(e3).toEqual({ status: 'error', message: 'net' });
    const e4 = await new ExpoPushClient(async () => ({ status: 502, json: async () => Promise.reject(new Error('bad json')) })).send(msg);
    expect(e4.status).toBe('error');
  });
});

describe('runDailyReminders', () => {
  it('sends a reminder to each claimed user and passes now/window to the query', async () => {
    const query = vi.fn(async () => ({ rows: [{ user_id: 'u1' }, { user_id: 'u2' }], rowCount: 2 }));
    const dailyReminder = vi.fn(async () => undefined);
    const now = new Date('2024-05-01T12:00:00Z');
    const ids = await runDailyReminders({ query } as unknown as Queryable, { dailyReminder }, now, 30);
    expect(ids).toEqual(['u1', 'u2']);
    expect(dailyReminder.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['u1', 'u2']);
    expect(query.mock.calls[0]).toEqual([expect.stringContaining('last_reminder_date'), [now.toISOString(), 30]]);
  });

  it('sends nothing when no user is claimed', async () => {
    const dailyReminder = vi.fn(async () => undefined);
    const db = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Queryable;
    expect(await runDailyReminders(db, { dailyReminder })).toEqual([]);
    expect(dailyReminder).not.toHaveBeenCalled();
  });
});
