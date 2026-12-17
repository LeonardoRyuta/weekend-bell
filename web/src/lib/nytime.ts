// New York wall-clock helpers (DST-aware through Intl, no tz library).
import { NY } from './format';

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

function addDays(p: Parts, n: number) {
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + n));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export interface WeekendWindow {
  fridayClose: Date;
  sundayCutoff: Date;
  mondayBell: Date;
  /** True while the stock market is shut for the weekend. */
  inWeekend: boolean;
}

/**
 * The current weekend if we are inside one (Fri 16:00 to Mon 09:30 ET), otherwise the
 * next. Holidays are not modelled here; real markets carry their own timestamps.
 */
export function weekendWindow(now: Date): WeekendWindow {
  const p = nyParts(now);
  // Days back to the most recent Friday.
  const back = (p.weekday + 2) % 7;
  const fri = addDays(p, -back);
  let fridayClose = nyWall(fri.year, fri.month, fri.day, 16, 0);
  let mon = addDays(p, -back + 3);
  let mondayBell = nyWall(mon.year, mon.month, mon.day, 9, 30);
  if (now >= mondayBell || now < fridayClose) {
    // Weekday: show the coming weekend.
    const ahead = (5 - p.weekday + 7) % 7;
    const f2 = addDays(p, ahead);
    fridayClose = nyWall(f2.year, f2.month, f2.day, 16, 0);
    mon = addDays(p, ahead + 3);
    mondayBell = nyWall(mon.year, mon.month, mon.day, 9, 30);
  }
  const sun = addDays(nyParts(fridayClose), 2);
  const sundayCutoff = nyWall(sun.year, sun.month, sun.day, 18, 0);
  return { fridayClose, sundayCutoff, mondayBell, inWeekend: now >= fridayClose && now < mondayBell };
}
