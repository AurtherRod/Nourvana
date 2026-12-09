import { describe, expect, it } from 'vitest';
import { bmiCategory, computeBmi, computeScore, streakMultiplier, tierForPoints } from './nourvana.js';

describe('Nourvana score', () => {
  it('gives 10 points per 100 steps, capped at 12,000 steps', () => {
    expect(computeScore({ steps: 5_050, screenMinutes: null, screenLimitMinutes: null, streakDays: 0 }).stepPoints).toBe(500);
    expect(computeScore({ steps: 30_000, screenMinutes: null, screenLimitMinutes: null, streakDays: 0 }).stepPoints).toBe(1_200);
  });
  it('gives 2 points per minute under 5 hours, up to 600', () => {
    expect(computeScore({ steps: 0, screenMinutes: 240, screenLimitMinutes: null, streakDays: 0 }).screenPoints).toBe(120);
    expect(computeScore({ steps: 0, screenMinutes: 0, screenLimitMinutes: null, streakDays: 0 }).screenPoints).toBe(600);
    expect(computeScore({ steps: 0, screenMinutes: 400, screenLimitMinutes: null, streakDays: 0 }).screenPoints).toBe(0);
  });
  it('adds 150 when the self-set limit is honoured', () => {
    expect(computeScore({ steps: 0, screenMinutes: 120, screenLimitMinutes: 120, streakDays: 0 }).disciplinePoints).toBe(150);
    expect(computeScore({ steps: 0, screenMinutes: 121, screenLimitMinutes: 120, streakDays: 0 }).disciplinePoints).toBe(0);
  });
  it('streak adds 5% per day, capped at 2.5x at 30 days', () => {
    expect(streakMultiplier(1)).toBe(1.05);
    expect(streakMultiplier(30)).toBe(2.5);
    expect(streakMultiplier(90)).toBe(2.5);
    expect(computeScore({ steps: 10_000, screenMinutes: null, screenLimitMinutes: null, streakDays: 10 }).total).toBe(1_500);
  });
});

describe('tiers and BMI', () => {
  it('maps lifetime points to tiers', () => {
    expect([0, 999, 1_000, 4_999, 5_000, 14_999, 15_000].map(tierForPoints)).toEqual(
      ['nour', 'nour', 'rise', 'rise', 'flow', 'flow', 'nirvana'],
    );
  });
  it('uses Indian BMI cut-offs at 23 and 25', () => {
    expect(computeBmi(170, 65)).toBe(22.5);
    expect(bmiCategory(18.4)).toBe('underweight');
    expect(bmiCategory(22.9)).toBe('healthy');
    expect(bmiCategory(23)).toBe('overweight');
    expect(bmiCategory(25)).toBe('obese');
  });
});
