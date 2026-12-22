// US equity sessions, used to pick a practice round's price ranges. A round's move depends a lot on
// whether the underlying market is trading: Hyperliquid's equity perps follow the stock closely in US
// regular hours, drift on thinner flow in pre-, post- and overnight hours, and are anchored to the last
// external price on weekends and exchange holidays.

export type Session = "regular" | "closed" | "weekend";
export const SESSIONS: Session[] = ["regular", "closed", "weekend"];
export const SESSION_LABEL: Record<Session, string> = {
  regular: "US market open (Mon–Fri 09:30–16:00 ET)",
  closed: "US market closed, weekday (pre-market, after hours, overnight)",
  weekend: "Weekend or US holiday (Fri 20:00 → Sun 20:00 ET; no US venue trades)",
};

/** NYSE full-day closures (ET dates) from the start of the fit sample through 2027. */
export const HOLIDAYS = new Set([
  "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05",
  "2027-09-06", "2027-11-25", "2027-12-24",
]);
/** NYSE 13:00 ET early closes. */
export const EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", weekday: "short",
});

/** New York wall clock at unix second `s`: ISO date, weekday (0 = Sun) and minutes after midnight. */
export function nyClock(s: number) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(s * 1000)).map((x) => [x.type, x.value]));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, wd, min: Number(p.hour) * 60 + Number(p.minute) };
}

/** The session at one instant. */
export function sessionAt(s: number): Session {
  const { date, wd, min } = nyClock(s);
  const weekendGap = wd === 6 || (wd === 5 && min >= 20 * 60) || (wd === 0 && min < 20 * 60);
  if (weekendGap || HOLIDAYS.has(date)) return "weekend";
  if (wd === 0) return "closed"; // Sunday from 20:00 ET (overnight session)
  const close = EARLY_CLOSES.has(date) ? 13 * 60 : 16 * 60;
  return min >= 9 * 60 + 30 && min < close ? "regular" : "closed";
}

/**
 * The session of an interval [startS, endS): the most active one it touches (regular > closed > weekend),
 * so a round that spans the 09:30 bell is sized as a regular-hours round. Sampled every minute.
 */
export function sessionOf(startS: number, endS: number): Session {
  let best: Session = "weekend";
  for (let t = startS; t < endS; t += 60) {
    const x = sessionAt(t);
    if (x === "regular") return x;
    if (x === "closed") best = x;
  }
  return best;
}
