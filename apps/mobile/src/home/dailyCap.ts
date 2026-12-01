import type { DailyStatsResponse } from '@fitbro/shared';

/** UTC calendar day (YYYY-MM-DD), matching the backend's Daily_Cap day boundary. */
export const utcDateString = (d: Date): string => d.toISOString().slice(0, 10);

/** Coins earned on `date` from a daily stats response (0 when the day has no entry). */
export function coinsEarnedOn(stats: DailyStatsResponse | null | undefined, date: string): number {
  return stats?.days.find((d) => d.date === date)?.coinsEarned ?? 0;
}

/** Coins still earnable today under the Daily_Cap; never negative. */
export function remainingDailyCap(dailyCap: number, coinsEarnedToday: number): number {
  return Math.max(0, dailyCap - coinsEarnedToday);
}
