import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DAILY_ACCEPTED_STEPS_THRESHOLD,
  FUTURE_TOLERANCE_MS,
  MAX_CADENCE_STEPS_PER_SECOND,
  ReasonCode,
  decideStepStatus,
  type ValidatableInterval,
  type ValidationContext,
} from './validator.js';

// Feature: steps-rewards-app, Property 1: Step interval validation is deterministic and total
// **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.9, 4.11**

const BASE = Date.UTC(2024, 5, 15, 12, 0, 0);

interface Scenario {
  interval: ValidatableInterval;
  ctx: ValidationContext;
}

const scenario: fc.Arbitrary<Scenario> = fc
  .record({
    receivedAtMs: fc.integer({ min: BASE, max: BASE + 86_400_000 }),
    startOffsetMs: fc.integer({ min: -2 * 86_400_000, max: 2 * 86_400_000 }),
    // Negative and zero durations are included to exercise malformed intervals.
    durationMs: fc.oneof(
      fc.integer({ min: -60_000, max: 0 }),
      fc.integer({ min: 1, max: 3_600_000 }),
      fc.integer({ min: 1000, max: 1000 }),
    ),
    steps: fc.oneof(fc.integer({ min: 0, max: 20_000 }), fc.integer({ min: 0, max: 8 })),
    manualEntry: fc.boolean(),
    tamperIndicator: fc.boolean(),
    overlapsOtherDevice: fc.boolean(),
    acceptedStepsToday: fc.oneof(
      fc.integer({ min: 0, max: 100_000 }),
      fc.integer({
        min: DAILY_ACCEPTED_STEPS_THRESHOLD - 1,
        max: DAILY_ACCEPTED_STEPS_THRESHOLD + 1,
      }),
    ),
    endNearFutureLimit: fc.boolean(),
    futureDeltaMs: fc.integer({ min: -2, max: 2 }),
  })
  .map((r) => {
    const startMs = r.receivedAtMs + r.startOffsetMs;
    const endMs = r.endNearFutureLimit
      ? r.receivedAtMs + FUTURE_TOLERANCE_MS + r.futureDeltaMs
      : startMs + r.durationMs;
    return {
      interval: {
        startTime: new Date(startMs).toISOString(),
        endTime: new Date(endMs).toISOString(),
        steps: r.steps,
        manualEntry: r.manualEntry,
        tamperIndicator: r.tamperIndicator,
      },
      ctx: {
        receivedAtMs: r.receivedAtMs,
        overlapsOtherDevice: r.overlapsOtherDevice,
        acceptedStepsToday: r.acceptedStepsToday,
      },
    };
  });

/** Independent reference model: the ordered rule set from the spec. */
function reference({ interval, ctx }: Scenario): { status: string; reasonCode: string | null } {
  const start = Date.parse(interval.startTime);
  const end = Date.parse(interval.endTime);
  if (end <= start) return { status: 'rejected', reasonCode: ReasonCode.EndNotAfterStart };
  if (end > ctx.receivedAtMs + FUTURE_TOLERANCE_MS) {
    return { status: 'rejected', reasonCode: ReasonCode.FutureEnd };
  }
  if (interval.manualEntry) return { status: 'rejected', reasonCode: ReasonCode.ManualEntry };
  if (interval.steps > MAX_CADENCE_STEPS_PER_SECOND * ((end - start) / 1000)) {
    return { status: 'rejected', reasonCode: ReasonCode.CadenceExceeded };
  }
  if (interval.tamperIndicator) return { status: 'flagged', reasonCode: ReasonCode.Tamper };
  if (ctx.overlapsOtherDevice) return { status: 'flagged', reasonCode: ReasonCode.DeviceOverlap };
  if (ctx.acceptedStepsToday > DAILY_ACCEPTED_STEPS_THRESHOLD) {
    return { status: 'flagged', reasonCode: ReasonCode.DailyStepsExceeded };
  }
  return { status: 'accepted', reasonCode: null };
}

describe('Property 1: step interval validation is deterministic and total', () => {
  it('assigns exactly one status matching the ordered rule set, with reasonCode null iff accepted', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const d = decideStepStatus(s.interval, s.ctx);
        expect(['accepted', 'rejected', 'flagged']).toContain(d.status);
        expect(d).toEqual(reference(s));
        expect(d.reasonCode === null).toBe(d.status === 'accepted');
      }),
      { numRuns: 200 },
    );
  });

  it('returns the same output for the same input', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const a = decideStepStatus(s.interval, s.ctx);
        const b = decideStepStatus({ ...s.interval }, { ...s.ctx });
        expect(b).toEqual(a);
      }),
      { numRuns: 200 },
    );
  });
});
