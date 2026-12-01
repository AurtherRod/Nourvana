import type { StepInterval } from '@fitbro/shared';
import { describe, expect, it, vi } from 'vitest';
import { StepSyncQueue, intervalKey } from './queue';
import { StepSyncService, STEPS_PATH } from './StepSyncService';
import { MemoryKeyValueStorage } from './storage';

function interval(n: number, overrides: Partial<StepInterval> = {}): StepInterval {
  const start = new Date(Date.UTC(2024, 0, 1) + n * 60_000);
  return {
    startTime: start.toISOString(),
    endTime: new Date(start.getTime() + 30_000).toISOString(),
    steps: 10,
    dataSource: 'healthkit',
    deviceId: 'dev',
    manualEntry: false,
    tamperIndicator: false,
    ...overrides,
  };
}

const CLOCK = new Date('2024-06-01T00:00:00.000Z');

function setup(opts: { read?: StepInterval[] | (() => Promise<StepInterval[]>); post?: (body: { intervals: StepInterval[] }) => Promise<unknown>; batchSize?: number } = {}) {
  const storage = new MemoryKeyValueStorage();
  const queue = new StepSyncQueue(storage);
  const getIntervalsSince = vi.fn<(since: Date) => Promise<StepInterval[]>>(async () => {
    const r = opts.read ?? [];
    return typeof r === 'function' ? r() : r;
  });
  const post = vi.fn(async (_path: string, o: { body: unknown }) =>
    opts.post ? opts.post(o.body as { intervals: StepInterval[] }) : undefined,
  );
  const service = new StepSyncService({
    adapter: { getIntervalsSince },
    api: { post },
    queue,
    clock: () => CLOCK,
    batchSize: opts.batchSize,
  });
  return { storage, queue, service, getIntervalsSince, post };
}

describe('StepSyncQueue', () => {
  it('dedupes by device/start/end, drops invalid intervals, and persists', async () => {
    const storage = new MemoryKeyValueStorage();
    const q = new StepSyncQueue(storage);
    expect(await q.enqueue([interval(1), interval(1), interval(2), interval(3, { steps: -1 })])).toBe(2);
    expect(await q.enqueue([interval(2)])).toBe(0);
    const reloaded = new StepSyncQueue(storage);
    expect((await reloaded.peekAll()).map(intervalKey)).toEqual([interval(1), interval(2)].map(intervalKey));
  });

  it('recovers from corrupt storage', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem('fitbro.stepSync.v1', '{not json');
    const q = new StepSyncQueue(storage);
    expect(await q.size()).toBe(0);
    expect(await q.getLastSuccessAt()).toBeNull();
  });

  it('tracks last success time and removes only given intervals', async () => {
    const q = new StepSyncQueue(new MemoryKeyValueStorage());
    await q.enqueue([interval(1), interval(2)]);
    await q.remove([interval(1)]);
    expect(await q.size()).toBe(1);
    await q.setLastSuccessAt(CLOCK);
    expect((await q.getLastSuccessAt())?.toISOString()).toBe(CLOCK.toISOString());
  });
});

describe('StepSyncService (Requirement 3.7)', () => {
  it('submits and removes on 2xx, records last success', async () => {
    const s = setup({ read: [interval(1), interval(2)] });
    const r = await s.service.sync();
    expect(r).toMatchObject({ ran: true, enqueued: 2, submitted: 2, remaining: 0 });
    expect(r.error).toBeUndefined();
    expect(s.post).toHaveBeenCalledWith(STEPS_PATH, { body: { intervals: [interval(1), interval(2)] } });
    expect((await s.queue.getLastSuccessAt())?.toISOString()).toBe(CLOCK.toISOString());
  });

  it('retains intervals when the request fails (non-2xx or network) and retries next sync', async () => {
    let fail = true;
    const s = setup({
      read: [interval(1)],
      post: async () => {
        if (fail) throw new Error('500');
      },
    });
    const first = await s.service.sync();
    expect(first.submitted).toBe(0);
    expect(first.remaining).toBe(1);
    expect(first.error).toBeInstanceOf(Error);
    expect(await s.queue.getLastSuccessAt()).toBeNull();

    fail = false;
    const second = await s.service.sync();
    expect(second).toMatchObject({ submitted: 1, remaining: 0 });
    expect(s.post).toHaveBeenCalledTimes(2);
    // The same interval re-read from the source is not duplicated.
    expect(await s.queue.size()).toBe(0);
  });

  it('still flushes queued data when reading from the health source fails', async () => {
    const s = setup({
      read: async () => {
        throw new Error('health read failed');
      },
    });
    await s.queue.enqueue([interval(1)]);
    const r = await s.service.sync();
    expect(r.submitted).toBe(1);
    expect(r.error).toBeInstanceOf(Error);
  });

  it('batches at 500 intervals per request', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => interval(i));
    const s = setup({ read: many });
    const r = await s.service.sync();
    expect(s.post.mock.calls.map((c) => (c[1].body as { intervals: unknown[] }).intervals.length)).toEqual([500, 500, 1]);
    expect(r).toMatchObject({ submitted: 1001, remaining: 0 });
  });

  it('keeps unsent batches after a mid-run failure', async () => {
    let calls = 0;
    const s = setup({
      read: Array.from({ length: 600 }, (_, i) => interval(i)),
      post: async () => {
        calls += 1;
        if (calls === 2) throw new Error('boom');
      },
    });
    const r = await s.service.sync();
    expect(r).toMatchObject({ submitted: 500, remaining: 100 });
  });

  it('is single flight: concurrent callers share one run', async () => {
    const s = setup({ read: [interval(1)] });
    const [a, b] = await Promise.all([s.service.sync(), s.service.sync()]);
    expect(a).toBe(b);
    expect(s.getIntervalsSince).toHaveBeenCalledTimes(1);
    expect(s.post).toHaveBeenCalledTimes(1);
    await s.service.sync();
    expect(s.getIntervalsSince).toHaveBeenCalledTimes(2);
  });

  it('reads from the last success time, else 24h back', async () => {
    const s = setup();
    await s.service.sync();
    expect(s.getIntervalsSince.mock.calls[0]![0].toISOString()).toBe('2024-05-31T00:00:00.000Z');
    await s.queue.setLastSuccessAt(new Date('2024-05-31T12:00:00.000Z'));
    await s.service.sync();
    expect(s.getIntervalsSince.mock.calls[1]![0].toISOString()).toBe('2024-05-31T12:00:00.000Z');
  });
});
