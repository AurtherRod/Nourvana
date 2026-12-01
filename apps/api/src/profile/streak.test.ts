/** Unit tests for computeStreak (Requirement 8.4). */
import { describe, expect, it } from 'vitest';
import { computeStreak } from './streak.js';

describe('computeStreak', () => {
  const today = '2024-03-10';

  it('counts consecutive days ending today when today has earned Coins', () => {
    expect(computeStreak(['2024-03-10', '2024-03-09', '2024-03-08'], today)).toBe(3);
  });

  it('keeps the streak alive when today is empty but yesterday earned', () => {
    expect(computeStreak(['2024-03-09', '2024-03-08'], today)).toBe(2);
  });

  it('stops at a gap', () => {
    expect(computeStreak(['2024-03-10', '2024-03-09', '2024-03-07', '2024-03-06'], today)).toBe(2);
  });

  it('is 0 when neither today nor yesterday earned', () => {
    expect(computeStreak(['2024-03-08', '2024-03-07'], today)).toBe(0);
  });

  it('is 0 for no earned days', () => {
    expect(computeStreak([], today)).toBe(0);
  });

  it('is 1 for a single day (today or yesterday)', () => {
    expect(computeStreak(['2024-03-10'], today)).toBe(1);
    expect(computeStreak(['2024-03-09'], today)).toBe(1);
  });

  it('ignores duplicates, order and future days, and crosses month boundaries', () => {
    expect(computeStreak(['2024-02-29', '2024-03-01', '2024-02-28', '2024-03-01', '2024-03-12'], '2024-03-01')).toBe(3);
  });
});
