import { describe, expect, it } from 'vitest';
import { ApiError } from './api/errors';
import { remainingDailyCap } from './home/dailyCap';
import { describeRedeemError } from './marketplace/errors';
import { RedeemAttempts } from './marketplace/idempotency';
import { fillDays, lastNDaysRange } from './stats/range';

describe('remainingDailyCap', () => {
  it('subtracts earned coins and never goes negative', () => {
    expect(remainingDailyCap(100, 30)).toBe(70);
    expect(remainingDailyCap(100, 100)).toBe(0);
    expect(remainingDailyCap(100, 150)).toBe(0);
  });
});

describe('fillDays', () => {
  it('returns one entry per day with zeros for missing days, oldest first', () => {
    const range = lastNDaysRange(new Date('2024-03-03T10:00:00Z'), 3);
    expect(range).toEqual({ from: '2024-03-01', to: '2024-03-03' });
    const days = fillDays(range, { days: [{ date: '2024-03-02', acceptedSteps: 500, coinsEarned: 5 }] } as never);
    expect(days).toEqual([
      { date: '2024-03-01', acceptedSteps: 0, coinsEarned: 0 },
      { date: '2024-03-02', acceptedSteps: 500, coinsEarned: 5 },
      { date: '2024-03-03', acceptedSteps: 0, coinsEarned: 0 },
    ]);
  });
  it('handles null stats', () => {
    expect(fillDays({ from: '2024-03-01', to: '2024-03-01' }, null)).toHaveLength(1);
  });
});

describe('RedeemAttempts (Requirement 7.8)', () => {
  it('reuses the key until resolved, then generates a new one', () => {
    let n = 0;
    const a = new RedeemAttempts(() => `k${(n += 1)}`);
    expect(a.keyFor('r1')).toBe('k1');
    expect(a.keyFor('r1')).toBe('k1');
    expect(a.keyFor('r2')).toBe('k2');
    a.resolve('r1');
    expect(a.keyFor('r1')).toBe('k3');
  });
});

describe('describeRedeemError', () => {
  it('marks network and 5xx errors retryable', () => {
    expect(describeRedeemError(new ApiError(0, 'network', 'x'))).toMatchObject({ retryable: true });
    expect(describeRedeemError(new ApiError(503, 'x', 'y'))).toMatchObject({ retryable: true });
    expect(describeRedeemError(new Error('x'))).toMatchObject({ retryable: true });
  });
  it('maps known business codes to non-retryable messages', () => {
    expect(describeRedeemError(new ApiError(409, 'INSUFFICIENT_BALANCE', 'x'))).toEqual({
      message: "You don't have enough points for this reward.",
      retryable: false,
    });
    expect(describeRedeemError(new ApiError(409, 'OUT_OF_STOCK', 'x')).message).toBe('This reward is out of stock.');
    expect(describeRedeemError(new ApiError(404, 'REWARD_NOT_FOUND', 'x')).message).toBe('This reward is no longer available.');
  });
  it('passes through other 4xx messages', () => {
    expect(describeRedeemError(new ApiError(400, 'validation', 'bad input'))).toEqual({ message: 'bad input', retryable: false });
  });
});
