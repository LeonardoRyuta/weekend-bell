// The ops runner's status file, web/public/live-status.json: { heartbeat, nextOpen, keyOk, phase, lastError }.
// Optional: when it is missing or unreadable the app falls back to the NYSE calendar. Pure parsing
// here (tested in liveStatus.test.ts); useLiveStatus fetches it.

export interface LiveStatus {
  /** ISO time the runner last wrote the file. */
  heartbeat: string | null;
  /** ISO time the next live weekend markets open, if the runner knows it. */
  nextOpen: string | null;
  /** True when a Pyth key covering settlement is in place. */
  keyOk: boolean | null;
  /** Free-form phase word from the runner ("open", "trading", "settling", "idle", "paused: holiday"…). */
  phase: string | null;
  lastError: string | null;
}

const str = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x.trim() : null);
const iso = (x: unknown): string | null => {
  const s = str(x);
  return s && !Number.isNaN(Date.parse(s)) ? s : null;
};

export function parseLiveStatus(raw: unknown): LiveStatus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    heartbeat: iso(r.heartbeat),
    nextOpen: iso(r.nextOpen),
    keyOk: typeof r.keyOk === 'boolean' ? r.keyOk : null,
    phase: str(r.phase),
    lastError: str(r.lastError),
  };
}

/** The runner wrote the file within the last `maxAgeMs` (default 2 h). */
export const isFresh = (s: LiveStatus | null, nowMs: number, maxAgeMs = 2 * 3600_000) =>
  !!s?.heartbeat && nowMs - Date.parse(s.heartbeat) < maxAgeMs;

/** A short, plain status line for a price tile ("Paused: holiday", "Open", "Settling") or null. */
export function statusWords(s: LiveStatus | null): string | null {
  const p = s?.phase;
  if (!p) return null;
  const t = p.replace(/[_-]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** When the next live markets open: the runner's word if it has one in the future, else the calendar's. */
export function nextOpenMs(s: LiveStatus | null, nowMs: number, calendarMs: number): { at: number; source: 'runner' | 'calendar' } {
  const r = s?.nextOpen ? Date.parse(s.nextOpen) : NaN;
  return Number.isFinite(r) && r > nowMs ? { at: r, source: 'runner' } : { at: calendarMs, source: 'calendar' };
}
