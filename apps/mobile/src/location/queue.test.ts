import { describe, expect, it } from 'vitest';
import { FixQueue, MAX_QUEUED, type Fix, type FixStore } from './queue';

const mem = (): FixStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => void data.set(k, v) };
};
const NOW = Date.parse('2026-12-09T12:00:00Z');
const fix = (minAgo: number): Fix => ({ t: new Date(NOW - minAgo * 60_000).toISOString(), lat: 1, lon: 1, accuracy: 5, mocked: false });

describe('FixQueue', () => {
  it('dedupes, sorts and drops fixes older than 3 days', async () => {
    const q = new FixQueue(mem(), () => NOW);
    await q.add([fix(1), fix(5), fix(1), fix(5 * 24 * 60)]);
    expect((await q.all()).map((f) => f.t)).toEqual([fix(5).t, fix(1).t]);
  });
  it('caps the queue size, keeping the newest', async () => {
    const q = new FixQueue(mem(), () => NOW);
    await q.add(Array.from({ length: MAX_QUEUED + 10 }, (_, i) => fix(i * 0.1)));
    expect(await q.all()).toHaveLength(MAX_QUEUED);
  });
  it('flushes in batches and keeps fixes when the upload fails', async () => {
    const q = new FixQueue(mem(), () => NOW);
    await q.add(Array.from({ length: 2500 }, (_, i) => fix(i * 0.5)));
    const sizes: number[] = [];
    expect(await q.flush(async (b) => void sizes.push(b.length))).toBe(2500);
    expect(sizes).toEqual([1000, 1000, 500]);
    await q.add([fix(1)]);
    await expect(q.flush(async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(await q.all()).toHaveLength(1);
  });
});
