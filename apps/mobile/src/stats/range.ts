import type { DailyStatsResponse } from '@fitbro/shared';
import { utcDateString } from '../home/dailyCap';

const DAY_MS = 86_400_000;

export interface DateRange {
  from: string;
  to: string;
}

/** Inclusive range of the last `days` UTC days ending on the UTC day of `now`. */
export function lastNDaysRange(now: Date, days: number): DateRange {
  const to = utcDateString(now);
  const from = utcDateString(new Date(Date.parse(to) - (days - 1) * DAY_MS));
  return { from, to };
}

export interface ChartDay {
  date: string;
  acceptedSteps: number;
  coinsEarned: number;
}

/** One entry per day in `range` (missing days filled with zeros), oldest first. */
export function fillDays(range: DateRange, stats: DailyStatsResponse | null | undefined): ChartDay[] {
  const byDate = new Map((stats?.days ?? []).map((d) => [d.date, d]));
  const out: ChartDay[] = [];
  for (let t = Date.parse(range.from); t <= Date.parse(range.to); t += DAY_MS) {
    const date = utcDateString(new Date(t));
    out.push(byDate.get(date) ?? { date, acceptedSteps: 0, coinsEarned: 0 });
  }
  return out;
}

/** Bar heights in [0, maxHeight]; the largest value fills the chart, zero values have no bar. */
export function barHeights(values: number[], maxHeight: number): number[] {
  const max = Math.max(0, ...values);
  if (max === 0) return values.map(() => 0);
  return values.map((v) => Math.round((Math.max(0, v) / max) * maxHeight));
}
