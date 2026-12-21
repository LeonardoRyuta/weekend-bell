// Rolling practice sandbox: when rounds settle and when new ones open.
//
// The keeper runs on a GitHub Actions cron (deployments.sandbox.json "schedule"). Each run settles
// every market whose open time has passed and opens a new round per symbol. So a round's price is
// fixed at its open time (a half-hour boundary) and lands on-chain at the first run after that.
// Rounds carry the contract's replay flag (it keeps them out of lastprice) but are practice rounds,
// not replays of a past weekend. Pure functions: tested in rolling.test.ts.
import type { Deployments, Market, RollingSchedule } from './types';

const MIN = 60_000;
/** Settled practice rounds listed before a "show all" button. */
export const ROLLING_SETTLED_SHOWN = 9;
const DEFAULT_CYCLE_S = 1800;

export const isRolling = (d: Partial<Deployments> | null | undefined): boolean => d?.rolling === true;

/**
 * Minutes of the hour a cron line runs at, for the simple form "M1,M2 * * * *" (or "*\/N * * * *").
 * Null for anything else.
 */
export function cronMinutes(cron: string | undefined): number[] | null {
  const f = (cron ?? '').trim().split(/\s+/);
  if (f.length !== 5 || f.slice(1).some((x) => x !== '*')) return null;
  const step = /^\*\/(\d+)$/.exec(f[0]);
  if (step) {
    const n = Number(step[1]);
    if (!(n > 0 && n <= 60)) return null;
    return Array.from({ length: Math.ceil(60 / n) }, (_, i) => i * n);
  }
  const mins = f[0].split(',').map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
  if (mins.some((x) => !(x >= 0 && x < 60))) return null;
  return [...new Set(mins)].sort((a, b) => a - b);
}

/** Minutes of the hour (UTC) the keeper runs at. Falls back to 2 minutes after each cycle boundary. */
export function runMinutes(s: RollingSchedule | undefined): number[] {
  const fromCron = cronMinutes(s?.cron);
  if (fromCron && fromCron.length) return fromCron;
  const cycleMin = Math.max(1, Math.round((s?.cycleSecs ?? DEFAULT_CYCLE_S) / 60));
  return Array.from({ length: Math.max(1, Math.floor(60 / cycleMin)) }, (_, i) => (i * cycleMin + 2) % 60).sort((a, b) => a - b);
}

/** The first scheduled keeper run at or after `atMs` (whole minutes, UTC). */
export function nextRun(atMs: number, s: RollingSchedule | undefined): number {
  const mins = runMinutes(s);
  const start = Math.ceil(atMs / MIN) * MIN;
  const hour = Math.floor(start / (60 * MIN)) * 60 * MIN;
  for (let h = 0; h < 3; h++) {
    for (const m of mins) {
      const t = hour + h * 60 * MIN + m * MIN;
      if (t >= start) return t;
    }
  }
  return start;
}

/** When a round's price is fixed (its open time) and the keeper run expected to settle it. */
export function settleTimes(m: Market, s: RollingSchedule | undefined): { priceAt: number; settleRun: number } {
  const priceAt = Number(m.open_ts_us / 1000n);
  return { priceAt, settleRun: nextRun(priceAt, s) };
}

export type PracticeStage = 'trading' | 'closed' | 'settling' | 'settled' | 'voided';

/** trading → closed (waiting for its settle time) → settling (time passed, keeper run due) → settled. */
export function practiceStage(m: Market, nowMs: number): PracticeStage {
  if (m.status === 'Settled') return 'settled';
  if (m.status === 'Voided') return 'voided';
  if (nowMs < Number(m.close_ts) * 1000) return 'trading';
  return nowMs < Number(m.open_ts_us / 1000n) ? 'closed' : 'settling';
}

/** "14:30" in the viewer's own time zone (or the one given, for tests). */
export function localTime(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, ...(timeZone ? { timeZone } : {}) }).format(new Date(ms));
}

/** "every 30 min, at :02 and :32 past the hour (your time)": minutes shown in the viewer's zone. */
export function scheduleText(s: RollingSchedule | undefined, nowMs: number, timeZone?: string): string {
  const mins = runMinutes(s);
  const runs: number[] = [];
  let t = nextRun(nowMs, s);
  for (let i = 0; i < mins.length; i++) {
    runs.push(t);
    t = nextRun(t + MIN, s);
  }
  const local = [...new Set(runs.map((r) => `:${localTime(r, timeZone).slice(3)}`))].sort();
  const cycle = Math.round((s?.cycleSecs ?? DEFAULT_CYCLE_S) / 60);
  const list = local.length > 1 ? `${local.slice(0, -1).join(', ')} and ${local[local.length - 1]}` : local[0];
  return `every ${cycle} min, at ${list} past the hour`;
}

/** Rewords weekend copy ("Monday opens", "Friday's close") for a practice round. */
export function practiceText(s: string): string {
  return s
    .replace(/Higher than Friday/g, 'Higher than start')
    .replace(/Lower than Friday/g, 'Lower than start')
    .replace(/if Monday opens/g, 'if it settles')
    .replace(/Monday opens/g, 'it settles')
    .replace(/Friday[’']s close/g, 'the start price')
    .replace(/^Opens at or above$/, 'Settles at or above');
}
