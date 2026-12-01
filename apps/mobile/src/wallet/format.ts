/** Signed Coin amount for display, e.g. +5 / -20. */
export const formatCoins = (amount: number): string => `${amount > 0 ? '+' : ''}${amount}`;

/** Merges a newly fetched page into the list, skipping items already present (by id). */
export function appendPage<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const seen = new Set(existing.map((i) => i.id));
  return [...existing, ...incoming.filter((i) => !seen.has(i.id))];
}

/** True when more pages remain, given the pagination metadata of the last page fetched. */
export const hasMorePages = (page: number, pageSize: number, total: number): boolean => page * pageSize < total;
