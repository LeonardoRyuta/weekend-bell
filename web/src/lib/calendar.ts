// NYSE calendar for the web app. The tables mirror keeper/src/time.ts (a test checks they
// match), so the site and the keeper agree on when a weekend opens and closes.

/** A calendar date (no time) as "YYYY-MM-DD". */
export type DateStr = string;

/** NYSE full-day closures. */
export const HOLIDAYS: ReadonlySet<DateStr> = new Set<DateStr>([
  // 2025
  '2025-12-25',
  // 2026
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19',
  '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  // 2027
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18',
  '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
]);

/** NYSE early closes at 13:00 ET. */
export const EARLY_CLOSES: ReadonlySet<DateStr> = new Set<DateStr>([
  '2025-12-24', '2026-11-27', '2026-12-24', '2027-11-26',
]);

const DAY_MS = 86_400_000;

export function addDays(date: DateStr, n: number): DateStr {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday. */
export function weekdayOf(date: DateStr): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isTradingDay(date: DateStr): boolean {
  const wd = weekdayOf(date);
  return wd !== 0 && wd !== 6 && !HOLIDAYS.has(date);
}

export function nextTradingDay(date: DateStr): DateStr {
  let d = addDays(date, 1);
  while (!isTradingDay(d)) d = addDays(d, 1);
  return d;
}

/** Session close hour in New York: 16, or 13 on early-close days. */
export function closeHour(date: DateStr): number {
  return EARLY_CLOSES.has(date) ? 13 : 16;
}

/** True when the market is shut over a Saturday between trading day `date` and the next one. */
export function gapSpansWeekend(date: DateStr): boolean {
  const open = nextTradingDay(date);
  for (let d = addDays(date, 1); d < open; d = addDays(d, 1)) if (weekdayOf(d) === 6) return true;
  return false;
}
