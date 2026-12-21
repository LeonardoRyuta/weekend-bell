// Rolling sandbox (SYNTHETIC ORACLE: not Pyth data): schedule and price walk. Pure functions, unit-tested.
//
// Schedule. Slots are every :00 and :30 UTC. Each round lasts ROUND_S (60 min): it is created at a slot,
// trading closes CLOSE_BEFORE_OPEN_S (5 min) before the slot ROUND_S later, and it opens and settles at
// that slot. A new generation starts at every slot, so two generations always overlap and at least one
// round per symbol is open for trading at any moment. The keeper (sandbox-runner.yml) runs a cycle
// RUN_DELAY_S after every slot: settle the rounds that open at that slot, withdraw, create the next.
//
// Prices follow a seeded, mean-reverting random walk on the 30-minute grid. The seed is derived from the
// sandbox signer key (a repo secret, never committed), so outcomes are unpredictable to traders but
// reproducible by the operator: price(symbol, slot) depends only on the key, the symbol and the slot.
// Walk v1 (until CUTOVER_SLOT) was too volatile for hour-long rounds; v2 continues from v1's level there.
import { createHmac } from "node:crypto";

export const CYCLE_S = 1800;
export const ROUND_S = 3600;
export const CLOSE_BEFORE_OPEN_S = 300;
/** A round is only created if at least this much trading time is left. */
export const MIN_TRADING_S = 900;
/** The runner's cycle starts this long after each slot (settles within ~1 min of the open). */
export const RUN_DELAY_S = 20;
/** Walk slot 0 (Mon 21 Dec 2026 00:00 UTC). */
export const GENESIS_S = Date.UTC(2026, 11, 21) / 1000;

export const ROLLING_SYMBOLS = [
  { symbol: "SYNTH_A", feedId: 990101, start: 100 },
  { symbol: "SYNTH_B", feedId: 990102, start: 200 },
  { symbol: "SYNTH_C", feedId: 990103, start: 50 },
] as const;

/** v1 walk parameters (slots up to CUTOVER_SLOT). */
const V1 = { stepSd: 0.018, jumpP: 0.12, jumpMult: 2.5, phi: 0.97 };
/** First slot of walk v2: Tue 22 Dec 2026 02:00 UTC (slots up to it keep their v1 prices). */
export const CUTOVER_SLOT = 52;
/** v2: per-slot sd 0.57% (≈0.8% per hour-long round), rare jumps of 2–4% either way, gentle pull to start. */
export const STEP_SD = 0.0057;
export const JUMP_P = 0.04;
export const JUMP_MIN = 0.02;
export const JUMP_MAX = 0.04;
export const PHI = 0.985;
/** sd (bps) of one round's gap, for the prior: sqrt(steps · (sd² + p·E[J²])), J ~ U(min, max). */
export const GAP_SD_BPS = Math.round(1e4 * Math.sqrt((ROUND_S / CYCLE_S) *
  (STEP_SD ** 2 + JUMP_P * (JUMP_MIN ** 2 + JUMP_MIN * JUMP_MAX + JUMP_MAX ** 2) / 3)));

export interface SlotPlan {
  /** reference timestamp (µs, on the 200 ms grid): creation time */
  refTsUs: bigint;
  /** trading closes (unix s) */
  closeTs: bigint;
  /** open = settlement timestamp (µs): a slot boundary */
  openTsUs: bigint;
  /** walk slots of the reference and the open */
  refSlot: number;
  openSlot: number;
}

export const slotOf = (s: number) => Math.floor((s - GENESIS_S) / CYCLE_S);

/**
 * Rounds a run at `nowS` should make sure exist: one opening ROUND_S after the current slot (the new
 * generation) and, after downtime, one opening at the next slot if it still has MIN_TRADING_S of trading.
 */
export function plansAt(nowS: number): SlotPlan[] {
  const slotStart = Math.floor(nowS / CYCLE_S) * CYCLE_S;
  const out: SlotPlan[] = [];
  for (let openS = slotStart + CYCLE_S; openS <= slotStart + ROUND_S; openS += CYCLE_S) {
    if (openS - CLOSE_BEFORE_OPEN_S - nowS < MIN_TRADING_S) continue;
    out.push({
      refTsUs: BigInt(Math.floor(nowS)) * 1_000_000n,
      closeTs: BigInt(openS - CLOSE_BEFORE_OPEN_S),
      openTsUs: BigInt(openS) * 1_000_000n,
      refSlot: slotOf(nowS),
      openSlot: slotOf(openS),
    });
  }
  return out;
}

/** Deterministic uniforms in (0,1) for (symbol, slot). */
function uniforms(key: Uint8Array, symbol: string, slot: number): number[] {
  const h = createHmac("sha256", key).update(`wb-rolling-v1|${symbol}|${slot}`).digest();
  return [0, 4, 8, 12, 16].map((o) => (h.readUInt32BE(o) + 0.5) / 2 ** 32);
}

/** Walk prices for slots 0..toSlot (dollars, rounded to cents). */
export function walkPrices(key: Uint8Array, symbol: string, start: number, toSlot: number): number[] {
  const out: number[] = [];
  let x = 0;
  for (let k = 0; k <= toSlot; k++) {
    if (k > 0) {
      const [u1, u2, u3, u4, u5] = uniforms(key, symbol, k);
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      if (k <= CUTOVER_SLOT) {
        x = V1.phi * x + V1.stepSd * (u3 < V1.jumpP ? V1.jumpMult : 1) * z;
      } else {
        const jump = u3 < JUMP_P ? (u5 < 0.5 ? -1 : 1) * (JUMP_MIN + (JUMP_MAX - JUMP_MIN) * u4) : 0;
        x = PHI * x + STEP_SD * z + jump;
      }
    }
    out.push(Math.round(start * Math.exp(x) * 100) / 100);
  }
  return out;
}

export function priceAt(key: Uint8Array, symbol: string, start: number, slot: number): number {
  return walkPrices(key, symbol, start, Math.max(0, slot))[Math.max(0, slot)];
}

/** Sandbox noise-bot keys, derived from the sandbox admin secret (no extra repo secrets needed). */
export function derivedSeed(adminRawSecret: Uint8Array, label: string): Buffer {
  return createHmac("sha256", adminRawSecret).update(`wb-sbx-derived|${label}`).digest();
}
