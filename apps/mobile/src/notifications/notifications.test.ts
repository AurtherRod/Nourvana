import { describe, expect, it, vi } from 'vitest';
import { MemoryKeyValueStorage } from '../sync/storage';
import { LAST_REGISTERED_KEY, PushTokenRegistrar } from './registration';
import { routeForNotification } from './routing';

function make(send: (req: { token: string; platform: 'ios' | 'android' }) => Promise<void>, maxAttempts = 3) {
  const storage = new MemoryKeyValueStorage();
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
  const sendMock = vi.fn(send);
  const registrar = new PushTokenRegistrar({ send: sendMock, storage, platform: 'ios', maxAttempts, sleep, baseDelayMs: 100 });
  return { registrar, sendMock, sleep, storage };
}

describe('PushTokenRegistrar (Requirement 9.1)', () => {
  it('registers once per (user, token) and skips afterwards', async () => {
    const m = make(async () => {});
    expect(await m.registrar.register('u1', 't1')).toBe(true);
    expect(await m.registrar.register('u1', 't1')).toBe(true);
    expect(m.sendMock).toHaveBeenCalledTimes(1);
    expect(m.sendMock).toHaveBeenCalledWith({ token: 't1', platform: 'ios' });
    expect(await m.registrar.register('u2', 't1')).toBe(true);
    expect(m.sendMock).toHaveBeenCalledTimes(2);
  });

  it('dedupes concurrent registrations', async () => {
    const m = make(async () => {});
    await Promise.all([m.registrar.register('u1', 't1'), m.registrar.register('u1', 't1')]);
    expect(m.sendMock).toHaveBeenCalledTimes(1);
  });

  it('retries with exponential backoff and succeeds', async () => {
    let n = 0;
    const m = make(async () => {
      n += 1;
      if (n < 3) throw new Error('net');
    });
    expect(await m.registrar.register('u1', 't1')).toBe(true);
    expect(m.sendMock).toHaveBeenCalledTimes(3);
    expect(m.sleep.mock.calls.map((c) => c[0])).toEqual([100, 200]);
  });

  it('returns false after exhausting attempts and does not persist the marker', async () => {
    const m = make(async () => {
      throw new Error('net');
    });
    expect(await m.registrar.register('u1', 't1')).toBe(false);
    expect(m.sendMock).toHaveBeenCalledTimes(3);
    expect(await m.storage.getItem(LAST_REGISTERED_KEY)).toBeNull();
  });

  it('registers again after reset', async () => {
    const m = make(async () => {});
    await m.registrar.register('u1', 't1');
    await m.registrar.reset();
    await m.registrar.register('u1', 't1');
    expect(m.sendMock).toHaveBeenCalledTimes(2);
  });
});

describe('routeForNotification', () => {
  it.each([
    ['coins_earned', '/wallet'],
    ['cap_reached', '/'],
    ['daily_reminder', '/'],
    ['redemption', '/marketplace'],
    ['account', '/profile'],
  ])('routes %s to %s', (type, route) => {
    expect(routeForNotification({ type })).toBe(route);
  });
  it('returns null for unknown or malformed payloads', () => {
    expect(routeForNotification({ type: 'nope' })).toBeNull();
    expect(routeForNotification({})).toBeNull();
    expect(routeForNotification(null)).toBeNull();
    expect(routeForNotification('coins_earned')).toBeNull();
  });
});
