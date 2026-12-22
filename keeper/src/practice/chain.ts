// Practice sandbox: the on-chain side (signed test messages, settle, void sweep, practice bots).
// The prices are real (Hyperliquid); the signature is our sandbox TEST key, checked by the mock verifier.
import type { Keypair } from "@stellar/stellar-sdk";
import { TestSigner, encodePayload } from "../synthetic.ts";
import { type Market, WeekendBell } from "../wb.ts";
import { normalBuckets, sharesToward } from "../strategy.ts";
import { toBase, usdc } from "../util.ts";
import { keypair } from "../config.ts";
import { EXPONENT, type FixedPrice, SOURCE_CODE } from "./rounds.ts";

/**
 * A message in the Pyth Lazer layout at `tsUs` for `feedId`: regular session, fixed_rate@200ms,
 * feedUpdateTimestamp = tsUs (the contract's freshness rule), confidence = the price source code
 * (0 last trade, 1 mark price, 2 last trade on a quiet market settled late), bid = ask = price.
 */
export function practiceMessage(signer: TestSigner, tsUs: bigint, feedId: number, p: Pick<FixedPrice, "mantissa" | "source">): string {
  const payload = encodePayload(tsUs, {
    feedId, price: p.mantissa, bestBidPrice: p.mantissa, bestAskPrice: p.mantissa, exponent: EXPONENT,
    publisherCount: 10, marketSession: 0, feedUpdateTimestamp: tsUs, confidence: SOURCE_CODE[p.source],
  });
  return signer.sign(payload).toString("hex");
}

export const VOID_AFTER_S = 259_200;
/** Unsettled markets whose void time passed less than this long ago are swept each cycle. */
export const VOID_SWEEP_S = 3 * 3600;

/** First market id with open_ts_us >= tsUs (ids are created in open-time order), by bisection. */
export async function firstIdOpeningAfter(wb: WeekendBell, count: number, tsUs: bigint, read = (i: number) => wb.getMarket(i)) {
  let lo = 0, hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((await read(mid)).open_ts_us < tsUs) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * Voids markets that never got a price: Open, and past max(open, close) + 72 h. Scans only those whose void
 * time passed in the last VOID_SWEEP_S, below `belowId` (newer ones are handled by the main scan).
 */
export async function voidSweep(wb: WeekendBell, admin: Keypair, nowS: number, count: number, belowId: number, dryRun: boolean, log: (s: string) => void) {
  const lo = await firstIdOpeningAfter(wb, count, BigInt(nowS - VOID_AFTER_S - VOID_SWEEP_S) * 1_000_000n);
  const out: string[] = [];
  for (let i = lo; i < Math.min(belowId, count); i++) {
    const m = await wb.getMarket(i);
    if (Number(m.open_ts_us / 1_000_000n) > nowS - VOID_AFTER_S) break;
    if (m.status !== "Open" || !voidDue(m, nowS)) continue;
    if (dryRun) { log(`  would void #${m.id} ${m.symbol} (never priced)`); continue; }
    const r = await wb.voidMarket(admin, m.id);
    log(`  voided #${m.id} ${m.symbol} (never priced in 72 h; refunds open) tx ${r.hash}`);
    out.push(`#${m.id} ${m.symbol} ${r.hash}`);
  }
  return out;
}

export const voidDue = (m: Pick<Market, "open_ts_us" | "close_ts">, nowS: number) =>
  nowS >= Math.max(Number(m.open_ts_us / 1_000_000n), Number(m.close_ts)) + VOID_AFTER_S + 30;

/** Noise bot for practice rounds: a belief between the fitted prior and a random lean, scaled to the round's ranges. */
export function practiceBelief(m: Pick<Market, "edges_bps" | "prior_bps">, r: () => number): number[] {
  const e = m.edges_bps;
  const medianAbs = e[Math.floor(e.length / 2) + Math.ceil(e.length / 4)] ?? e[e.length - 1];
  const sd = Math.max(1, medianAbs / 0.6745);
  const lean = sd * 0.7 * (r() * 2 - 1);
  const nb = normalBuckets(lean, sd, e);
  return m.prior_bps.map((p, i) => 0.5 * (p / 1e4) + 0.5 * nb[i]);
}

export async function practiceBotTrade(wb: WeekendBell, m: Market, wallet: string, budget: number, r: () => number) {
  const kp = keypair(wallet);
  const p = (await wb.odds(m.id)).map((x) => Number(x) / 1e7);
  const bel = practiceBelief(m, r);
  const maxCost = toBase(budget);
  let alpha = 0.3;
  for (let k = 0; k < 6; k++, alpha /= 2) {
    const shares = sharesToward(p, bel, Number(m.b), alpha);
    if (shares.every((s) => s === 0n)) return undefined;
    const q = await wb.quoteBuy(m.id, shares);
    if (q > maxCost) continue;
    const t = await wb.buy(kp, m.id, shares, (q * 102n) / 100n + 1n);
    console.log(`  ${wallet} [practice noise] bought for ${usdc(t.value)} tx ${t.hash}`);
    return t.hash;
  }
  return undefined;
}
