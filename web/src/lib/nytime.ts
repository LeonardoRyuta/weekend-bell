// New York wall-clock helpers (DST-aware through Intl, no tz library).
import { NY } from './format';
import { addDays, closeHour, gapSpansWeekend, isTradingDay, nextTradingDay, type DateStr } from './calendar';

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function nyParts(d: Date): Parts {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: NY,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hour12: false,
  });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return {
    year: +p.year,
    month: +p.month,
    day: +p.day,
    hour: +p.hour % 24,
    minute: +p.minute,
    weekday: WEEKDAYS.indexOf(p.weekday),
  };
}

/** The instant at which New York wall-clock reads y-m-d h:mi. */
export function nyWall(year: number, month: number, day: number, hour: number, minute: number): Date {
  let guess = Date.UTC(year, month - 1, day, hour + 5, minute);
  for (let i = 0; i < 2; i++) {
    const p = nyParts(new Date(guess));
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += Date.UTC(year, month - 1, day, hour, minute) - shown;
  }
  return new Date(guess);
}

export interface WeekendWindow {
  /** The last session close before the weekend: Fri 16:00 ET, or earlier around holidays. */
  fridayClose: Date;
  /** Trading cutoff: 18:00 ET on the day before the reopening (Sunday, or Monday before a Tuesday open). */
  sundayCutoff: Date;
  /** The reopening bell, 09:30 ET on the next trading day (Monday, or Tuesday after a Monday holiday). */
  mondayBell: Date;
  /** True while the stock market is shut for the weekend. */
  inWeekend: boolean;
}

const nyDateStr = (d: Date): DateStr => {
  const p = nyParts(d);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};
const wall = (date: DateStr, h: number, mi: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return nyWall(y, m, d, h, mi);
};

/**
 * The current weekend if we are inside one, otherwise the next. Holidays and early closes
 * follow the NYSE tables in calendar.ts (the same ones the keeper uses), so Christmas 2026
 * runs from Thu 24 Dec 13:00 to Mon 28 Dec 09:30 ET.
 */
export function weekendWindow(now: Date): WeekendWindow {
  // Walk trading days from a week back; the first weekend gap whose reopening is still ahead wins.
  let d = addDays(nyDateStr(now), -7);
  for (let i = 0; i < 40; i++, d = addDays(d, 1)) {
    if (!isTradingDay(d) || !gapSpansWeekend(d)) continue;
    const open = nextTradingDay(d);
    const mondayBell = wall(open, 9, 30);
    if (mondayBell <= now) continue;
    const fridayClose = wall(d, closeHour(d), 0);
    const sundayCutoff = wall(addDays(open, -1), 18, 0);
    return { fridayClose, sundayCutoff, mondayBell, inWeekend: now >= fridayClose && now < mondayBell };
  }
  throw new Error('no weekend found in the next five weeks');
}

/**
 * Where the US stock market is in its day: `open` in the regular session (09:30 to 16:00 ET, or
 * 13:00 on early closes), `shut` over a weekend or holiday closure (see weekendWindow) or on a
 * weekday holiday, `after-hours` on a trading day outside the session.
 */
export type Session = 'open' | 'after-hours' | 'shut';

export function marketSession(now: Date): Session {
  if (weekendWindow(now).inWeekend) return 'shut';
  const date = nyDateStr(now);
  if (!isTradingDay(date)) return 'shut';
  const p = nyParts(now);
  const min = p.hour * 60 + p.minute;
  return min >= 9 * 60 + 30 && min < closeHour(date) * 60 ? 'open' : 'after-hours';
}
