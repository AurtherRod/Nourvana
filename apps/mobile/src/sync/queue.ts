import { StepIntervalSchema, type StepInterval } from '@fitbro/shared';
import type { KeyValueStorage } from './storage';

export const QUEUE_STORAGE_KEY = 'fitbro.stepSync.v1';

interface PersistedState {
  intervals: StepInterval[];
  /** ISO 8601 UTC time of the last successful submission, or null. */
  lastSuccessAt: string | null;
}

/** Identity of an interval; the server is idempotent on the same tuple (user is implicit). */
export function intervalKey(i: Pick<StepInterval, 'deviceId' | 'startTime' | 'endTime'>): string {
  return `${i.deviceId}|${i.startTime}|${i.endTime}`;
}

/**
 * Persistent queue of unsynced step intervals plus the last successful submission time.
 * Not safe for concurrent mutation; the sync service serializes access (single flight).
 */
export class StepSyncQueue {
  private state: PersistedState | null = null;

  constructor(private readonly storage: KeyValueStorage) {}

  private async load(): Promise<PersistedState> {
    if (this.state) return this.state;
    let state: PersistedState = { intervals: [], lastSuccessAt: null };
    try {
      const raw = await this.storage.getItem(QUEUE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        const seen = new Set<string>();
        const intervals: StepInterval[] = [];
        for (const candidate of Array.isArray(parsed.intervals) ? parsed.intervals : []) {
          const result = StepIntervalSchema.safeParse(candidate);
          if (result.success && !seen.has(intervalKey(result.data))) {
            seen.add(intervalKey(result.data));
            intervals.push(result.data);
          }
        }
        const last = typeof parsed.lastSuccessAt === 'string' ? parsed.lastSuccessAt : null;
        state = { intervals, lastSuccessAt: last && !Number.isNaN(Date.parse(last)) ? last : null };
      }
    } catch {
      // Corrupt storage: start fresh rather than blocking sync forever.
    }
    this.state = state;
    return state;
  }

  private async persist(state: PersistedState): Promise<void> {
    await this.storage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(state));
    this.state = state;
  }

  async getLastSuccessAt(): Promise<Date | null> {
    const { lastSuccessAt } = await this.load();
    return lastSuccessAt ? new Date(lastSuccessAt) : null;
  }

  async size(): Promise<number> {
    return (await this.load()).intervals.length;
  }

  /** Oldest-first copy of the queued intervals. */
  async peekAll(): Promise<StepInterval[]> {
    const { intervals } = await this.load();
    return [...intervals].sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  /** Adds intervals, skipping any already queued. Invalid intervals are dropped. Returns how many were added. */
  async enqueue(incoming: StepInterval[]): Promise<number> {
    const state = await this.load();
    const seen = new Set(state.intervals.map(intervalKey));
    const added: StepInterval[] = [];
    for (const candidate of incoming) {
      const result = StepIntervalSchema.safeParse(candidate);
      if (!result.success) continue;
      const key = intervalKey(result.data);
      if (seen.has(key)) continue;
      seen.add(key);
      added.push(result.data);
    }
    if (added.length > 0) await this.persist({ ...state, intervals: [...state.intervals, ...added] });
    return added.length;
  }

  /** Removes the given intervals (after a 2xx response). */
  async remove(sent: StepInterval[]): Promise<void> {
    const state = await this.load();
    const drop = new Set(sent.map(intervalKey));
    await this.persist({ ...state, intervals: state.intervals.filter((i) => !drop.has(intervalKey(i))) });
  }

  async setLastSuccessAt(at: Date): Promise<void> {
    const state = await this.load();
    await this.persist({ ...state, lastSuccessAt: at.toISOString() });
  }
}
