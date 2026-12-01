const DAY_MS = 86_400_000;

const dayNumber = (d: string): number => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY_MS);

/**
 * Current consecutive-day streak of UTC days with at least one earned Coin (Requirement 8.4).
 * `earnedDays` are YYYY-MM-DD strings (duplicates and any order allowed). The streak ends at
 * `today` when today has an earned Coin, otherwise at yesterday (today is still in progress,
 * so it does not break the streak). Returns 0 when neither day has an earned Coin.
 */
export function computeStreak(earnedDays: Iterable<string>, today: string): number {
  const days = new Set<number>();
  for (const d of earnedDays) days.add(dayNumber(d));
  const t = dayNumber(today);
  let cursor = days.has(t) ? t : t - 1;
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor -= 1;
  }
  return streak;
}
