import { MAX_INTERVALS_PER_SUBMISSION, StepSubmissionSchema, type StepInterval } from '@fitbro/shared';
import type { HealthSourceAdapter } from '../health/types';
import type { StepSyncQueue } from './queue';

/** The slice of ApiClient the sync needs. A 2xx resolves; anything else rejects. */
export interface StepSyncApi {
  post(path: string, options: { body: unknown }): Promise<unknown>;
}

export interface StepSyncResult {
  /** True when a run was started; false when another run was already in flight. */
  ran: boolean;
  /** Intervals newly read from the health source and queued. */
  enqueued: number;
  /** Intervals accepted by the server (2xx) and removed from the queue. */
  submitted: number;
  /** Intervals still queued after the run. */
  remaining: number;
  /** Set when reading or submitting failed; queued data is retained for the next sync. */
  error?: unknown;
}

export interface StepSyncServiceOptions {
  adapter: Pick<HealthSourceAdapter, 'getIntervalsSince'>;
  api: StepSyncApi;
  queue: StepSyncQueue;
  clock?: () => Date;
  /** How far back to read when nothing has been submitted yet. Default 24h. */
  initialLookbackMs?: number;
  /** Intervals per request; capped at the shared schema maximum (500). */
  batchSize?: number;
}

export const STEPS_PATH = '/steps';
const DEFAULT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

/**
 * Reads new intervals from the health source, persists them in the queue, and submits them
 * in batches. Entries leave the queue only after a 2xx response (Requirement 3.7).
 * Runs are single flight: concurrent callers share the in-progress run.
 */
export class StepSyncService {
  private inFlight: Promise<StepSyncResult> | null = null;
  private readonly clock: () => Date;
  private readonly batchSize: number;
  private readonly lookbackMs: number;

  constructor(private readonly opts: StepSyncServiceOptions) {
    this.clock = opts.clock ?? (() => new Date());
    this.batchSize = Math.max(1, Math.min(opts.batchSize ?? MAX_INTERVALS_PER_SUBMISSION, MAX_INTERVALS_PER_SUBMISSION));
    this.lookbackMs = opts.initialLookbackMs ?? DEFAULT_LOOKBACK_MS;
  }

  sync(): Promise<StepSyncResult> {
    if (this.inFlight) return this.inFlight;
    const run = this.run().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async run(): Promise<StepSyncResult> {
    const { adapter, api, queue } = this.opts;
    const result: StepSyncResult = { ran: true, enqueued: 0, submitted: 0, remaining: 0 };
    // Captured before reading so intervals recorded during the read are covered by the next sync.
    const readStartedAt = this.clock();

    try {
      const last = await queue.getLastSuccessAt();
      const since = last ?? new Date(readStartedAt.getTime() - this.lookbackMs);
      // Persist before submitting: some sources (pedometer) hand each interval out only once.
      result.enqueued = await queue.enqueue(await adapter.getIntervalsSince(since));
    } catch (error) {
      // Still try to flush what is already queued.
      result.error = error;
    }

    try {
      for (;;) {
        const batch = (await queue.peekAll()).slice(0, this.batchSize);
        if (batch.length === 0) break;
        await api.post(STEPS_PATH, { body: serializeBatch(batch) });
        await queue.remove(batch);
        await queue.setLastSuccessAt(readStartedAt);
        result.submitted += batch.length;
      }
    } catch (error) {
      result.error = error;
    }

    result.remaining = await queue.size();
    return result;
  }
}

/** Serializes through the shared schema so the payload always matches the server contract. */
export function serializeBatch(intervals: StepInterval[]): { intervals: StepInterval[] } {
  return StepSubmissionSchema.parse({ intervals });
}
