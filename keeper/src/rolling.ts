// Rolling sandbox (SYNTHETIC ORACLE: not Pyth data): schedule and price walk. Pure functions, unit-tested.
//
// Every CYCLE_S seconds (cron */30) the keeper settles markets whose open time has passed and creates new ones.
// A market created at time T opens (and settles) at slot S, the first cycle boundary at least
// MIN_TRADING_S + CLOSE_BEFORE_OPEN_S after T; trading closes CLOSE_BEFORE_OPEN_S before S.
// So a market created by the :00 run trades ~25 min, closes at :25 and is settled by the :30 run.
//
// Prices follow a seeded, mean-reverting random walk on the cycle grid. The seed is derived from the sandbox
// signer key (a repo secret, never committed), so outcomes are unpredictable to traders but reproducible by
// the operator: price(symbol, slot) depends only on the key, the symbol and the slot.
import { createHmac } from "node:crypto";

export const CYCLE_S = 1800;
export const CLOSE_BEFORE_OPEN_S = 300;
export const MIN_TRADING_S = 900;
/** Walk slot 0 (Mon 21 Dec 2026 00:00 UTC). */
export const GENESIS_S = Date.UTC(2026, 11, 21) / 1000;
/** GitHub cron (off the :00/:30 peak, when scheduled runs are most delayed). */
export const CRON = "2,32 * * * *";

export const ROLLING_SYMBOLS = [
  { symbol: "SYNTH_A", feedId: 990101, start: 100 },
  { symbol: "SYNTH_B", feedId: 990102, start: 200 },
  { symbol: "SYNTH_C", feedId: 990103, start: 50 },
] as const;

/** Per-slot log-return sd, jump probability and size, and the pull back to the start price. */
export const STEP_SD = 0.018;
export const JUMP_P = 0.12;
export const JUMP_MULT = 2.5;
export const PHI = 0.97;
/** sd (bps) of a one-slot gap, for the prior: sqrt((1-p)·sd² + p·(m·sd)²). */
export const GAP_SD_BPS = Math.round(1e4 * STEP_SD * Math.sqrt(1 - JUMP_P + JUMP_P * JUMP_MULT ** 2));

export interface SlotPlan {
  /** reference timestamp (µs, on the 200 ms grid): creation time */
  refTsUs: bigint;
  /** trading closes (unix s) */
  closeTs: bigint;
  /** open = settlement timestamp (µs): slot boundary */
  openTsUs: bigint;
  /** walk slots of the reference and the open */
  refSlot: number;
  openSlot: number;
}

export const slotOf = (s: number) => Math.floor((s - GENESIS_S) / CYCLE_S);

/** The market a run at `nowS` should create. */
export function planAt(nowS: number): SlotPlan {
  const openS = Math.ceil((nowS + MIN_TRADING_S + CLOSE_BEFORE_OPEN_S) / CYCLE_S) * CYCLE_S;
  return {
    refTsUs: BigInt(Math.floor(nowS)) * 1_000_000n,
    closeTs: BigInt(openS - CLOSE_BEFORE_OPEN_S),
    openTsUs: BigInt(openS) * 1_000_000n,
    refSlot: slotOf(nowS),
    openSlot: slotOf(openS),
  };
}

/** Deterministic uniforms in (0,1) for (symbol, slot). */
function uniforms(key: Uint8Array, symbol: string, slot: number): [number, number, number] {
  const h = createHmac("sha256", key).update(`wb-rolling-v1|${symbol}|${slot}`).digest();
  const u = (o: number) => (h.readUInt32BE(o) + 0.5) / 2 ** 32;
  return [u(0), u(4), u(8)];
}

/** Walk prices for slots 0..toSlot (dollars, rounded to cents). */
export function walkPrices(key: Uint8Array, symbol: string, start: number, toSlot: number): number[] {
  const out: number[] = [];
  let x = 0;
  for (let k = 0; k <= toSlot; k++) {
    if (k > 0) {
      const [u1, u2, u3] = uniforms(key, symbol, k);
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      x = PHI * x + STEP_SD * (u3 < JUMP_P ? JUMP_MULT : 1) * z;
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
