import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MAX_INTERVALS_PER_SUBMISSION,
  MAX_STEPS_PER_INTERVAL,
  StepSubmissionSchema,
} from './steps.js';

const validInterval = fc.record({
  startTime: fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01'), noInvalidDate: true }).map((d) => d.toISOString()),
  endTime: fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01'), noInvalidDate: true }).map((d) => d.toISOString()),
  steps: fc.integer({ min: 0, max: MAX_STEPS_PER_INTERVAL }),
  dataSource: fc.constantFrom('healthkit', 'health_connect', 'pedometer'),
  deviceId: fc.string({ minLength: 1, maxLength: 128 }),
  manualEntry: fc.boolean(),
  tamperIndicator: fc.boolean(),
});

const fields = ['startTime', 'endTime', 'steps', 'dataSource', 'deviceId', 'manualEntry', 'tamperIndicator'] as const;
type Field = (typeof fields)[number];

/** Invalid values per field: wrong types and out-of-range values. */
const invalidValue = (field: Field): fc.Arbitrary<unknown> => {
  const wrongType = fc.oneof(fc.constant(null), fc.array(fc.integer(), { maxLength: 2 }), fc.dictionary(fc.string(), fc.integer(), { maxKeys: 2 }));
  switch (field) {
    case 'startTime':
    case 'endTime':
      return fc.oneof(
        wrongType,
        fc.integer(),
        fc.boolean(),
        fc.string().filter((s) => !z_isIso(s)),
      );
    case 'steps':
      return fc.oneof(
        wrongType,
        fc.string(),
        fc.boolean(),
        fc.integer({ min: -1_000_000, max: -1 }),
        fc.integer({ min: MAX_STEPS_PER_INTERVAL + 1, max: MAX_STEPS_PER_INTERVAL * 10 }),
        fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Number.isInteger(n)),
        fc.constantFrom(NaN, Infinity, -Infinity),
      );
    case 'dataSource':
      return fc.oneof(wrongType, fc.integer(), fc.string().filter((s) => !['healthkit', 'health_connect', 'pedometer'].includes(s)));
    case 'deviceId':
      return fc.oneof(wrongType, fc.integer(), fc.boolean(), fc.constant(''), fc.string({ minLength: 129, maxLength: 200 }));
    case 'manualEntry':
    case 'tamperIndicator':
      return fc.oneof(wrongType, fc.integer(), fc.string());
  }
};

function z_isIso(s: string): boolean {
  return StepSubmissionSchema.shape.intervals.element.shape.startTime.safeParse(s).success;
}

const issuePaths = (result: { success: boolean; error?: { issues: { path: (string | number)[] }[] } }) =>
  result.error?.issues.map((i) => i.path) ?? [];

// Feature: steps-rewards-app, Property 16: Malformed step submissions are always rejected with a descriptive error
// **Validates: Requirements 13.2, 10.11**
describe('Property 16: malformed step submissions are rejected with descriptive errors', () => {
  it('rejects an invalid or missing field and identifies it in the issue path', () => {
    fc.assert(
      fc.property(
        fc.array(validInterval, { minLength: 1, maxLength: 5 }),
        fc.nat(),
        fc.constantFrom(...fields).chain((field) =>
          fc.tuple(fc.constant(field), fc.option(invalidValue(field), { nil: undefined, freq: 4 })),
        ),
        (intervals, idx, [field, bad]) => {
          const i = idx % intervals.length;
          const payload = {
            intervals: intervals.map((iv, n) => {
              if (n !== i) return iv;
              const copy: Record<string, unknown> = { ...iv };
              if (bad === undefined) delete copy[field];
              else copy[field] = bad;
              return copy;
            }),
          };
          const result = StepSubmissionSchema.safeParse(payload);
          expect(result.success).toBe(false);
          const paths = issuePaths(result as never);
          expect(paths.length).toBeGreaterThan(0);
          expect(paths.some((p) => p[0] === 'intervals' && p[1] === i && p[2] === field)).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('rejects structurally malformed bodies and identifies the intervals field', () => {
    const badBodies = fc.oneof(
      fc.constant({}),
      fc.record({ intervals: fc.oneof(fc.constant(null), fc.string(), fc.integer(), fc.dictionary(fc.string(), fc.integer())) }),
      fc.constant({ intervals: [] }),
      fc.array(fc.constant(0), { minLength: MAX_INTERVALS_PER_SUBMISSION + 1, maxLength: MAX_INTERVALS_PER_SUBMISSION + 1 }).map((a) => ({
        intervals: a,
      })),
    );
    fc.assert(
      fc.property(badBodies, (payload) => {
        const result = StepSubmissionSchema.safeParse(payload);
        expect(result.success).toBe(false);
        const paths = issuePaths(result as never);
        expect(paths.length).toBeGreaterThan(0);
        expect(paths.every((p) => p[0] === 'intervals')).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('rejects non-object payloads with a descriptive issue', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(null), fc.integer(), fc.string(), fc.boolean(), fc.array(fc.integer())), (payload) => {
        const result = StepSubmissionSchema.safeParse(payload);
        expect(result.success).toBe(false);
        if (!result.success) expect(result.error.issues[0]?.message).toBeTruthy();
      }),
      { numRuns: 100 },
    );
  });
});
