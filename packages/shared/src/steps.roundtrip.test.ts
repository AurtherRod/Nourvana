import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  StepSubmissionSchema,
  MAX_STEPS_PER_INTERVAL,
  type StepInterval,
  type StepSubmission,
} from './steps.js';

const isoTimestamp = fc
  .date({ min: new Date('2000-01-01T00:00:00.000Z'), max: new Date('2100-01-01T00:00:00.000Z'), noInvalidDate: true })
  .map((d) => d.toISOString());

const stepInterval: fc.Arbitrary<StepInterval> = fc.record({
  startTime: isoTimestamp,
  endTime: isoTimestamp,
  steps: fc.integer({ min: 0, max: MAX_STEPS_PER_INTERVAL }),
  dataSource: fc.constantFrom('healthkit', 'health_connect', 'pedometer'),
  deviceId: fc.string({ minLength: 1, maxLength: 128 }),
  manualEntry: fc.boolean(),
  tamperIndicator: fc.boolean(),
});

const stepSubmission: fc.Arbitrary<StepSubmission> = fc.record({
  intervals: fc.array(stepInterval, { minLength: 1, maxLength: 20 }),
});

const cycle = (value: StepSubmission): StepSubmission =>
  StepSubmissionSchema.parse(JSON.parse(JSON.stringify(value)));

describe('step submission JSON round trip', () => {
  // Feature: steps-rewards-app, Property 15: Step submission JSON round-trips through the shared schema
  // **Validates: Requirements 13.3, 13.4**
  it('serialize/parse yields an equivalent object, and stays equivalent after a second cycle', () => {
    fc.assert(
      fc.property(stepSubmission, (original) => {
        expect(StepSubmissionSchema.safeParse(original).success).toBe(true);
        const once = cycle(original);
        expect(once).toEqual(original);
        const twice = cycle(once);
        expect(twice).toEqual(once);
        expect(twice).toEqual(original);
      }),
      { numRuns: 100 },
    );
  });
});
