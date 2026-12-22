// Keeper-run trading bots. Every bot wallet is labelled in the deployments file ("bots") and in the docs,
// so their trades are never presented as outside traders.
import { parseArgs } from "node:util";
import { BOTS, BotLabel, keypair, readDeployments, writeDeployments } from "../config.ts";
import { errMsg } from "../soroban.ts";
import { expectedPayout, gauss, normalBuckets, perpBelief, rng, sharesToward } from "../strategy.ts";
import { Market, WeekendBell, bucketCount } from "../wb.ts";
import { contract, openMarketIds, probs, sleep, toBase, usdc } from "../util.ts";

// ------------------------------------------------------------------ random demo bots (replay / demo)
/** Random buys (weighted by the current odds) and occasional sells. Used by `demo` and `replay`. */
export async function botTrades(wb: WeekendBell, id: number, rounds: number, seed = Date.now(), wallets: readonly string[] = BOTS) {
  const r = rng(seed);
  const m = await wb.getMarket(id);
  const n = bucketCount(m);
  const hashes: string[] = [];
  for (let k = 0; k < rounds; k++) {
    for (const name of wallets) {
      const kp = keypair(name);
      const odds = probs(await wb.odds(id));
      // pick a bucket weighted by current odds, buy 5-40 shares there (sometimes a neighbour spread)
      let i = 0;
      for (let u = r(), acc = 0; i < n - 1; i++) { acc += odds[i]; if (u < acc) break; }
      const shares = Array<bigint>(n).fill(0n);
      shares[i] = toBase(5 + Math.floor(r() * 35));
      if (r() < 0.4 && i < n - 1) shares[i + 1] = toBase(5 + Math.floor(r() * 15));
      const pos = await wb.position(id, kp.publicKey());
      const held = pos.findIndex((p) => p > 0n);
      try {
        if (held >= 0 && r() < 0.25) {
          const sellShares = Array<bigint>(n).fill(0n);
          sellShares[held] = pos[held] / 2n;
          const q = await wb.quoteSell(id, sellShares);
          const t = await wb.sell(kp, id, sellShares, (q * 98n) / 100n);
          console.log(`  ${name} sold ${usdc(sellShares[held])} of bucket ${held} for ${usdc(t.value)} tx ${t.hash}`);
          hashes.push(t.hash);
        } else {
          const q = await wb.quoteBuy(id, shares);
          const t = await wb.buy(kp, id, shares, (q * 102n) / 100n + 1n);
          console.log(`  ${name} bought ${fmtShares(shares)} for ${usdc(t.value)} tx ${t.hash}`);
          hashes.push(t.hash);
        }
      } catch (e) { console.log(`  ${name}: ${errMsg(e)}`); }
    }
  }
  return hashes;
}

const fmtShares = (s: bigint[]) => s.map((x, j) => (x ? `${usdc(x)}@${j}` : "")).filter(Boolean).join(" ");

// ------------------------------------------------------------------ belief-driven bots (live weekends, sandbox)
export interface BotSpec {
  wallet: string;
  /** "perp": Sunday-perp signal; "noisy": noisy view around the prior's centre */
  strategy: "perp" | "noisy";
  /** fraction of the way toward its belief per trade (0..1) */
  alpha: number;
  /** extra noise on the signal (bps) */
  noiseBps: number;
  /** max USDC per trade */
  budget: number;
}

/** Weekend 2 crowd: two signal followers with different confidence, one noise trader. */
export const WEEKEND_BOTS: BotSpec[] = [
  { wallet: "wb-alice", strategy: "perp", alpha: 0.5, noiseBps: 0, budget: 40 },
  { wallet: "wb-bob", strategy: "perp", alpha: 0.3, noiseBps: 60, budget: 25 },
  { wallet: "wb-carol", strategy: "noisy", alpha: 0.2, noiseBps: 150, budget: 15 },
];

export function botLabels(specs: BotSpec[], addressOf: (w: string) => string): BotLabel[] {
  return specs.map((s) => ({
    address: addressOf(s.wallet),
    label: `Weekend Bell bot (${s.wallet.replace(/^wb-/, "")})`,
    strategy: s.strategy === "perp"
      ? `Sunday-perp signal: trades toward the 24/7 perp's weekend move (Hyperliquid), ${Math.round(s.alpha * 100)}% of the way, max $${s.budget} per trade`
      : `noise trader: random view around the prior, max $${s.budget} per trade`,
  }));
}

/** Hyperliquid 24/7 perps used as the weekend signal (QQQ ~ Nasdaq-100, VOO ~ S&P 500). */
export const PERP_COINS: Record<string, string> = { TSLA: "xyz:TSLA", QQQ: "xyz:XYZ100", VOO: "xyz:SP500" };
const HL_URL = "https://api.hyperliquid.xyz/info";

async function perpClose(coin: string, atMs: number): Promise<number | undefined> {
  const r = await fetch(HL_URL, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "5m", startTime: atMs - 30 * 60_000, endTime: atMs } }),
  });
  if (!r.ok) return undefined;
  const c = (await r.json()) as { t: number; c: string }[];
  const last = c.filter((x) => x.t <= atMs).at(-1);
  return last ? Number(last.c) : undefined;
}

/** Perp move (bps, log) from the market's reference time to now; undefined if there is no perp for the symbol. */
export async function perpMoveBps(m: Market, nowMs = Date.now()): Promise<number | undefined> {
  const coin = PERP_COINS[m.symbol];
  if (!coin) return undefined;
  const [ref, now] = await Promise.all([perpClose(coin, Number(m.ref_ts_us / 1000n)), perpClose(coin, nowMs)]);
  return ref && now ? 1e4 * Math.log(now / ref) : undefined;
}

/** One belief-driven trade by `spec` on market `m`. Returns the tx hash or undefined if it chose not to trade. */
export async function beliefTrade(wb: WeekendBell, m: Market, spec: BotSpec, r: () => number, signalBps?: number) {
  const kp = keypair(spec.wallet);
  const p = probs(await wb.odds(m.id));
  const prior = m.prior_bps.map((x) => x / 1e4);
  // the prior's centre (bps) is the noise trader's anchor; the perp signal is the informed traders'
  const centre = prior.reduce((a, pi, i) => a + pi * bucketMid(m.edges_bps, i), 0);
  const view = (spec.strategy === "perp" && signalBps !== undefined ? signalBps : centre) + spec.noiseBps * gauss(r);
  const bel = spec.strategy === "perp" && signalBps !== undefined
    ? perpBelief(view, m.edges_bps)
    : normalBuckets(view, 200, m.edges_bps);
  let alpha = spec.alpha;
  const maxCost = toBase(spec.budget);
  for (let k = 0; k < 8; k++, alpha /= 2) {
    const shares = sharesToward(p, bel, Number(m.b), alpha);
    if (shares.every((s) => s === 0n)) return undefined;
    const q = await wb.quoteBuy(m.id, shares);
    if (q > maxCost) continue;
    // informed bots only trade with positive expected value after the fee; the noise trader trades anyway
    if (spec.strategy === "perp" && expectedPayout(shares, bel) < Number(q)) return undefined;
    const t = await wb.buy(kp, m.id, shares, (q * 102n) / 100n + 1n);
    console.log(`  ${spec.wallet} [${spec.strategy}${signalBps !== undefined ? ` signal ${signalBps.toFixed(0)}bps` : ""}] bought ${fmtShares(shares)} for ${usdc(t.value)} tx ${t.hash}`);
    return t.hash;
  }
  return undefined;
}

/** Midpoint (bps) of bucket i; the outer buckets use their edge ± 200 bps. */
export function bucketMid(edges: number[], i: number) {
  if (i === 0) return edges[0] - 200;
  if (i >= edges.length) return edges[edges.length - 1] + 200;
  return (edges[i - 1] + edges[i]) / 2;
}

/**
 * Spaced-out trading for live weekends. Every trade adds a point to the market's mark history (32 points),
 * so the bots together trade each market at most once per `cadenceMin` (30 min = 16 h of history).
 * The bot whose turn it is goes first; if an informed bot sees no edge, the next one tries, and the
 * noise trader (carol) always trades, so `lastprice` never goes stale. Returns the tx hash or undefined.
 */
export async function cadenceTrade(wb: WeekendBell, m: Market, r: () => number, o: { cadenceMin?: number; nowS?: number; signalBps?: number } = {}) {
  const nowS = o.nowS ?? Math.floor(Date.now() / 1000);
  const cadenceS = (o.cadenceMin ?? 30) * 60;
  if (m.status !== "Open" || nowS >= Number(m.close_ts)) return undefined;
  if (nowS - Number(m.last_trade_ts) < cadenceS) return undefined;
  const turn = botTurn(nowS, cadenceS);
  for (let k = 0; k < WEEKEND_BOTS.length; k++) {
    const spec = WEEKEND_BOTS[(turn + k) % WEEKEND_BOTS.length];
    try {
      const h = await beliefTrade(wb, m, spec, r, o.signalBps);
      if (h) return h;
    } catch (e) { console.log(`  ${spec.wallet}: ${errMsg(e)}`); }
  }
  return undefined;
}

/** Which bot starts this cadence slot (rotates alice, bob, carol). */
export const botTurn = (nowS: number, cadenceS: number) => Math.floor(nowS / cadenceS) % WEEKEND_BOTS.length;

export async function cmdBots(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    market: { type: "string" }, rounds: { type: "string", default: "1" }, seed: { type: "string" },
    strategy: { type: "string", default: "random" }, loop: { type: "string" }, "write-labels": { type: "boolean" },
    cadence: { type: "string" },
  } });
  // --cadence <min> (weekend strategy): at most one bot trade per market per <min> minutes (see cadenceTrade)
  const cadenceMin = values.cadence ? Number(values.cadence) : undefined;
  if (values["write-labels"]) {
    const d = readDeployments();
    writeDeployments({ ...d, bots: botLabels(WEEKEND_BOTS, (w) => keypair(w).publicKey()) });
    console.log(`labelled ${WEEKEND_BOTS.length} bot wallets in the deployments file`);
  }
  const wb = contract();
  const seed = values.seed ? Number(values.seed) : Date.now();
  const r = rng(seed);
  const everyMs = values.loop ? Number(values.loop) * 60_000 : 0;
  for (;;) {
    const ids = values.market ? values.market.split(",").map(Number) : await openMarketIds(wb);
    const now = Math.floor(Date.now() / 1000);
    let trading = 0;
    for (const id of ids) {
      const m = await wb.getMarket(id);
      if (m.status !== "Open" || now >= Number(m.close_ts)) { console.log(`market ${id}: not trading`); continue; }
      trading++;
      console.log(`bots on market ${id} ${m.symbol} (${values.strategy})`);
      if (values.strategy === "random") { await botTrades(wb, id, Number(values.rounds), seed); continue; }
      const signal = values.strategy === "weekend" ? await perpMoveBps(m).catch(() => undefined) : undefined;
      if (values.strategy === "weekend" && signal === undefined) console.log("  no perp signal for this symbol: informed bots fall back to the noisy view");
      if (cadenceMin !== undefined) {
        const h = await cadenceTrade(wb, m, r, { cadenceMin, signalBps: signal });
        if (!h) console.log(`  no trade (last trade ${Math.round((now - Number(m.last_trade_ts)) / 60)} min ago, cadence ${cadenceMin} min)`);
        continue;
      }
      for (let k = 0; k < Number(values.rounds); k++) {
        for (const spec of WEEKEND_BOTS) {
          try { await beliefTrade(wb, m, spec, r, signal); } catch (e) { console.log(`  ${spec.wallet}: ${errMsg(e)}`); }
        }
      }
    }
    if (!everyMs || !trading) break;
    console.log(`next round in ${values.loop} min`);
    await sleep(everyMs);
  }
}
