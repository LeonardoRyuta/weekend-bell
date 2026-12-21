// Practice-round timing, read from the deployment file's "schedule".
//
// Two shapes are understood:
//  - a GitHub cron ("2,32 * * * *"): the keeper settles and opens rounds at those minutes;
//  - a slot grid (cycleSecs, optional roundSecs and runDelaySecs): the keeper runs runDelaySecs after
//    every slot boundary. Rounds may last longer than a cycle (roundSecs 3600, cycleSecs 1800), so
//    two generations overlap and something is nearly always trading.
// Pure; tested in schedule.test.ts.

import { cronMinutes, nextRun } from '../lib/rolling';
import type { MarketSnapshot, RollingSchedule } from '../lib/types';

export type Schedule = RollingSchedule & { roundSecs?: number; runDelaySecs?: number };

const DEFAULT_CYCLE_S = 1800;
/** Without a stated delay, assume the keeper lands within about a minute of the slot. */
const DEFAULT_DELAY_S = 60;

const cycleMs = (s: Schedule | undefined) => (s?.cycleSecs ?? DEFAULT_CYCLE_S) * 1000;

/** The first keeper run at or after `atMs`. */
export function keeperRun(atMs: number, s: Schedule | undefined): number {
  if (s?.cron && cronMinutes(s.cron) && s.runDelaySecs === undefined) return nextRun(atMs, s);
  const c = cycleMs(s);
  const delay = (s?.runDelaySecs ?? DEFAULT_DELAY_S) * 1000;
  const slot = Math.floor((atMs - delay) / c) * c + delay;
  return slot >= atMs ? slot : slot + c;
}

/** Minutes between new rounds, and how long a round lasts. */
export function cadence(s: Schedule | undefined): { everyMin: number; roundMin: number } {
  const everyMin = Math.round(cycleMs(s) / 60_000);
  return { everyMin, roundMin: Math.round((s?.roundSecs ?? s?.cycleSecs ?? DEFAULT_CYCLE_S) / 60) };
}

/** When the price is taken, and roughly when the payout is on-chain. */
export function roundTimes(snap: MarketSnapshot, s: Schedule | undefined): { closesAt: number; priceAt: number; paidBy: number } {
  const priceAt = Number(snap.market.open_ts_us / 1000n);
  return { closesAt: Number(snap.market.close_ts) * 1000, priceAt, paidBy: keeperRun(priceAt, s) };
}

/** When the next new round should appear (only meaningful when nothing is trading). */
export const nextRoundAt = (now: number, s: Schedule | undefined) => keeperRun(now, s);
