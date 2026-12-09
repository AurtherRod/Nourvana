import type { LocationBatchRequest } from '@fitbro/shared';

export type Fix = LocationBatchRequest['samples'][number];

/** Minimal key-value contract (AsyncStorage in the app, a Map in tests). */
export interface FixStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const FIX_QUEUE_KEY = 'nourvana.locationFixes.v1';
/** About 3 days of fixes at one per 25 m of walking; older fixes cannot be scored anyway. */
export const MAX_QUEUED = 6000;
export const BATCH = 1000;

/** Durable queue of fixes waiting to be uploaded. Survives the app being killed. */
export class FixQueue {
  constructor(private readonly store: FixStore, private readonly now: () => number = Date.now) {}

  async all(): Promise<Fix[]> {
    try {
      const raw = await this.store.getItem(FIX_QUEUE_KEY);
      return raw ? (JSON.parse(raw) as Fix[]) : [];
    } catch {
      return [];
    }
  }

  async add(fixes: Fix[]): Promise<void> {
    if (fixes.length === 0) return;
    const cutoff = this.now() - 3 * 86_400_000;
    const seen = new Set<string>();
    const merged = [...(await this.all()), ...fixes]
      .filter((f) => Date.parse(f.t) >= cutoff)
      .filter((f) => (seen.has(f.t) ? false : (seen.add(f.t), true)))
      .sort((a, b) => Date.parse(a.t) - Date.parse(b.t))
      .slice(-MAX_QUEUED);
    await this.store.setItem(FIX_QUEUE_KEY, JSON.stringify(merged));
  }

  /** Uploads in batches; fixes are removed only after the server accepted them. */
  async flush(send: (batch: Fix[]) => Promise<void>): Promise<number> {
    let sent = 0;
    for (;;) {
      const queued = await this.all();
      if (queued.length === 0) return sent;
      const batch = queued.slice(0, BATCH);
      await send(batch);
      const done = new Set(batch.map((f) => f.t));
      const rest = (await this.all()).filter((f) => !done.has(f.t));
      await this.store.setItem(FIX_QUEUE_KEY, JSON.stringify(rest));
      sent += batch.length;
    }
  }
}
