/** Boundary unit tests for decideStepStatus (Requirements 4.3, 4.4, 4.5). */
import { describe, expect, it } from 'vitest';
import { decideStepStatus, ReasonCode, type ValidationContext } from './validator.js';

const NOW = Date.parse('2024-06-01T12:00:00.000Z');
const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({
  receivedAtMs: NOW,
  overlapsOtherDevice: false,
  acceptedStepsToday: 0,
  ...over,
});
const interval = (endMs: number, steps = 10, durationMs = 60_000) => ({
  startTime: new Date(endMs - durationMs).toISOString(),
  endTime: new Date(endMs).toISOString(),
  steps,
  manualEntry: false,
  tamperIndicator: false,
});

describe('decideStepStatus boundaries', () => {
  it('accepts an end time exactly 5 minutes in the future', () => {
    expect(decideStepStatus(interval(NOW + 300_000), ctx()).status).toBe('accepted');
  });

  it('rejects an end time 5 minutes + 1 ms in the future', () => {
    expect(decideStepStatus(interval(NOW + 300_001), ctx())).toEqual({
      status: 'rejected',
      reasonCode: ReasonCode.FutureEnd,
    });
  });

  it('accepts cadence of exactly 4 steps/second', () => {
    expect(decideStepStatus(interval(NOW, 240, 60_000), ctx()).status).toBe('accepted');
  });

  it('rejects cadence just over 4 steps/second', () => {
    expect(decideStepStatus(interval(NOW, 241, 60_000), ctx())).toEqual({
      status: 'rejected',
      reasonCode: ReasonCode.CadenceExceeded,
    });
  });

  it('accepts when prior accepted steps are exactly 50,000', () => {
    expect(decideStepStatus(interval(NOW), ctx({ acceptedStepsToday: 50_000 })).status).toBe('accepted');
  });

  it('flags when prior accepted steps exceed 50,000 (50,001)', () => {
    expect(decideStepStatus(interval(NOW), ctx({ acceptedStepsToday: 50_001 }))).toEqual({
      status: 'flagged',
      reasonCode: ReasonCode.DailyStepsExceeded,
    });
  });
});
