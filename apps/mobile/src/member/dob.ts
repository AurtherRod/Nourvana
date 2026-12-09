const pad = (n: number) => String(n).padStart(2, '0');
/** YYYY-MM-DD for a real calendar date in the past, or null. */
export function toIsoDob(day: string, month: string, year: string, now = new Date()): string | null {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y) || year.length !== 4) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  if (y < 1900 || date.getTime() > now.getTime()) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
