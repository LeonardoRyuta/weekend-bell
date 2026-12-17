// New York market-time helpers. No dependencies: offsets come from Intl.

export const NY_TZ = "America/New_York";
const DAY_MS = 86_400_000;

/** A calendar date (no time) as "YYYY-MM-DD". */
export type DateStr = string;

/** NYSE full-day closures. */
export const HOLIDAYS = new Set<DateStr>([
  // 2025
  "2025-12-25",
  // 2026
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19",
  "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  // 2027
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
  "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);

/** NYSE early closes at 13:00 ET. */
export const EARLY_CLOSES = new Set<DateStr>([
  "2025-12-24", "2026-11-27", "2026-12-24", "2027-11-26",
]);

function tzOffsetMs(utcMs: number, tz = NY_TZ): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return asUtc - Math.floor(utcMs / 1000) * 1000; // local - utc
}

/** Wall-clock time in New York -> UTC epoch ms. */
export function nyToUtcMs(date: DateStr, h: number, m = 0, s = 0, ms = 0): number {
  const [y, mo, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, m, s, ms);
  let utc = guess - tzOffsetMs(guess);
  utc = guess - tzOffsetMs(utc); // re-evaluate across DST boundaries
  return utc;
}

/** UTC epoch ms -> New York calendar date. */
export function nyDate(utcMs: number): DateStr {
  return new Intl.DateTimeFormat("en-CA", { timeZone: NY_TZ, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(utcMs));
}

export function fmtNy(utcMs: number): string {
  const s = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ, weekday: "short", year: "numeric", month: "short", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", fractionalSecondDigits: 3,
  } as Intl.DateTimeFormatOptions).format(new Date(utcMs));
  return `${s} ET`;
}

export function fmtUs(us: bigint | number): string {
  const ms = Number(BigInt(us) / 1000n);
  return `${fmtNy(ms)} (${new Date(ms).toISOString()})`;
}

export function addDays(date: DateStr, n: number): DateStr {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

export function weekday(date: DateStr): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sun
}

export function isTradingDay(date: DateStr): boolean {
  const wd = weekday(date);
  return wd !== 0 && wd !== 6 && !HOLIDAYS.has(date);
}

export function nextTradingDay(date: DateStr): DateStr {
  let d = addDays(date, 1);
  while (!isTradingDay(d)) d = addDays(d, 1);
  return d;
}

export function prevTradingDay(date: DateStr): DateStr {
  let d = addDays(date, -1);
  while (!isTradingDay(d)) d = addDays(d, -1);
  return d;
}

/** Session close (UTC ms) of a trading day: 16:00 ET or 13:00 ET on early-close days. */
export function sessionCloseMs(date: DateStr): number {
  return EARLY_CLOSES.has(date) ? nyToUtcMs(date, 13) : nyToUtcMs(date, 16);
}

/** Reference: the last regular-session 200 ms mark before the close (15:59:59.800 or 12:59:59.800). */
export function referenceUs(date: DateStr): bigint {
  return BigInt(sessionCloseMs(date) - 200) * 1000n;
}

/** Opening bell 09:30:00.000 ET in µs. */
export function openUs(date: DateStr): bigint {
  return BigInt(nyToUtcMs(date, 9, 30)) * 1000n;
}

export interface WeekendSchedule {
  refDate: DateStr;   // last trading day before the gap
  openDate: DateStr;  // first trading day after the gap
  refTsUs: bigint;
  openTsUs: bigint;
  closeTs: bigint;    // unix seconds: 18:00 ET on the calendar day before the open
}

/** Schedule for the gap that starts after trading day `refDate`. */
export function scheduleFromRefDate(refDate: DateStr): WeekendSchedule {
  if (!isTradingDay(refDate)) throw new Error(`${refDate} is not a trading day`);
  const openDate = nextTradingDay(refDate);
  return {
    refDate,
    openDate,
    refTsUs: referenceUs(refDate),
    openTsUs: openUs(openDate),
    closeTs: BigInt(nyToUtcMs(addDays(openDate, -1), 18) / 1000),
  };
}

/**
 * The weekend to open at time `nowMs`: the gap after the most recent session close
 * that is at or before now, as long as that gap spans a weekend/holiday (>= 3 calendar days)
 * or we are past the close. Falls back to the most recent close.
 */
export function currentWeekend(nowMs = Date.now()): WeekendSchedule {
  let d = nyDate(nowMs);
  while (!isTradingDay(d) || sessionCloseMs(d) > nowMs) d = addDays(d, -1);
  return scheduleFromRefDate(d);
}

/** Parse a timestamp argument: µs integer, ms/seconds integer, ISO string, or YYYY-MM-DD. */
export function parseTsArg(s: string): bigint {
  if (/^\d+$/.test(s)) {
    const n = BigInt(s);
    if (n > 10n ** 15n) return n;          // µs
    if (n > 10n ** 12n) return n * 1000n;  // ms
    return n * 1_000_000n;                 // s
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) throw new Error(`Bad timestamp: ${s}`);
  return BigInt(ms) * 1000n;
}

/** v2 live-market time rules (mirror of the contract's check_times with replay = false). Empty = OK. */
export function liveTimeProblems(refTsUs: bigint, openTsUs: bigint, closeTs: bigint, nowS = BigInt(Math.floor(Date.now() / 1000))) {
  const p: string[] = [];
  if (refTsUs % 200_000n || openTsUs % 200_000n) p.push("timestamps not on the 200 ms grid");
  if (refTsUs >= openTsUs) p.push("ref >= open");
  if (openTsUs - refTsUs > 4n * 86_400_000_000n) p.push("open - ref > 4 days");
  if (closeTs * 1_000_000n > openTsUs) p.push("close after open");
  if (openTsUs > (closeTs + 7n * 86_400n) * 1_000_000n) p.push("open > close + 7 days");
  if (closeTs > nowS + 30n * 86_400n) p.push("close more than 30 days ahead");
  return p;
}

/** The most recent gap of >= 3 calendar days (a weekend or holiday weekend) whose Monday open is in the past. */
export function lastCompletedWeekend(nowMs = Date.now()): WeekendSchedule {
  let d = nyDate(nowMs);
  for (let i = 0; i < 30; i++, d = addDays(d, -1)) {
    if (!isTradingDay(d)) continue;
    const s = scheduleFromRefDate(d);
    const gapDays = (Date.parse(s.openDate) - Date.parse(d)) / 86_400_000;
    if (gapDays >= 3 && Number(s.openTsUs / 1000n) + 60_000 <= nowMs) return s;
  }
  throw new Error("no completed weekend in the last 30 days");
}
