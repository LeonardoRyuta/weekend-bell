// `scoreboard`: how accurate was each settled market's crowd, compared with Friday's close?
// Writes web/public/scoreboard.json in the web app's schema (web/src/scoreboard/schema.ts, version 1).
// Pyth terms: only derived numbers are written (errors in bps of the open, odds, Brier scores, counts),
// never prices or signed messages.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Deployments, ROOT } from "../config.ts";
import { server } from "../soroban.ts";
import { nyDate } from "../time.ts";
import { Market, WeekendBell } from "../wb.ts";
import { probs } from "../util.ts";

export const SCOREBOARD_VERSION = 1;

/** One row; field names and meaning match web/src/scoreboard/schema.ts (ScoreboardMarket). */
export interface ScoreRow {
  contractId: string; marketId: number; symbol: string;
  weekend: string; openTime: string; oracle: "pyth" | "synthetic"; replay: boolean;
  crowdErrorBps: number; fridayErrorBps: number;
  bucketCount: number; winningBucket: number; winningRange: string;
  winnerFinalOdds: number; winnerPriorOdds: number;
  brier: number; priorBrier: number;
  trades: number; traders: number; settleTx: string | null;
}

export interface ScoreFile { version: number; generatedAt: string; network: string; markets: ScoreRow[] }

/** Multi-class Brier score: Σ (p_i − [i = winner])², same as the web's brierScore. */
export const brier = (p: number[], win: number) => p.reduce((a, pi, i) => a + (pi - (i === win ? 1 : 0)) ** 2, 0);
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const r1 = (x: number) => Math.round(x * 10) / 10;

/** "+0.5% to +1.5%" style label (the web's wording). */
export function rangeLabel(edges: number[], i: number) {
  const pct = (b: number) => `${b > 0 ? "+" : ""}${(b / 100).toFixed(1)}%`;
  if (i === 0) return `below ${pct(edges[0])}`;
  if (i >= edges.length) return `${pct(edges[edges.length - 1])} or more`;
  return `${pct(edges[i - 1])} to ${pct(edges[i])}`;
}

interface MarketEvents { trades: { user: string }[]; settleTx: string | null; claimed: bigint }

/** LMSR odds for outstanding `shares`, as the contract's `odds` computes them: p_i ∝ prior_i · e^(q_i / b). */
export function lmsrOdds(m: Pick<Market, "prior_bps" | "b">, shares: bigint[]): number[] {
  const x = shares.map((q, i) => Math.log(m.prior_bps[i] / 1e4) + Number(q) / Number(m.b));
  const top = Math.max(...x);
  const e = x.map((v) => Math.exp(v - top));
  const sum = e.reduce((a, v) => a + v, 0);
  return e.map((v) => v / sum);
}

/** Shares outstanding at the close: claims remove the winners' shares after the settle, so add them back. */
export const closingShares = (m: Pick<Market, "shares" | "winning">, claimed: bigint) =>
  m.shares.map((q, i) => (i === m.winning ? q + claimed : q));

/** buy/sell/settle events of a market. RPC keeps only ~7 days of events: null when out of range. */
async function marketEvents(contractId: string, id: number): Promise<MarketEvents | null> {
  const latest = (await server.getLatestLedger()).sequence;
  const topic = (name: string) => [nativeToScVal("wb", { type: "symbol" }), nativeToScVal(name, { type: "symbol" }), nativeToScVal(id, { type: "u32" })]
    .map((v) => v.toXDR("base64"));
  const filters = [{ type: "contract" as const, contractIds: [contractId], topics: [topic("buy"), topic("sell"), topic("settle"), topic("claim")] }];
  for (const back of [120_000, 100_000, 60_000, 17_000]) {
    try {
      const out: MarketEvents = { trades: [], settleTx: null, claimed: 0n };
      // RPC scans a bounded ledger range per request: follow the cursor until it stops moving
      let cursor: string | undefined;
      for (let page = 0; page < 500; page++) {
        const r = cursor ? await server.getEvents({ filters, cursor, limit: 200 })
          : await server.getEvents({ filters, startLedger: latest - back, limit: 200 });
        for (const e of r.events) {
          const name = String(scValToNative(e.topic[1] as xdr.ScVal));
          if (name === "settle") out.settleTx = e.txHash;
          else if (name === "claim") out.claimed += BigInt((scValToNative(e.value as xdr.ScVal) as { payout?: bigint | number })?.payout ?? 0);
          else out.trades.push({ user: String((scValToNative(e.value as xdr.ScVal) as { user?: string })?.user ?? "") });
        }
        if (!r.cursor || r.cursor === cursor) return out;
        cursor = r.cursor;
      }
      return out;
    } catch { /* start ledger outside the retention window: try a shorter one */ }
  }
  return null;
}

/** Score one settled market. `prev` keeps counts/tx found by an earlier run once RPC has dropped the events. */
/**
 * `finalP`: the odds at the close; `crowdPrice`: the closing forecast (7 decimals). Both must be read as of
 * the last trade: claims after the settle remove winning shares, which moves `odds` and `implied_open`.
 */
export function scoreRow(m: Market, finalP: number[], crowdPrice: bigint, contractId: string, oracle: "pyth" | "synthetic",
  ev: MarketEvents | null, prev?: ScoreRow): ScoreRow {
  const scale = 10 ** m.exponent;
  const open = Number(m.open_price) * scale;
  const ref = Number(m.ref_price) * scale;
  const crowd = Number(crowdPrice) / 1e7;
  const priorP = m.prior_bps.map((x) => x / 1e4);
  const traders = ev ? new Set(ev.trades.map((t) => t.user).filter((u) => u && u !== m.funder)).size : prev?.traders ?? 0;
  return {
    contractId, marketId: m.id, symbol: m.symbol,
    weekend: nyDate(Number(m.ref_ts_us / 1000n)), openTime: new Date(Number(m.open_ts_us / 1000n)).toISOString(),
    oracle, replay: m.replay,
    crowdErrorBps: r1(((crowd - open) / open) * 1e4),
    fridayErrorBps: r1(((ref - open) / open) * 1e4),
    bucketCount: m.edges_bps.length + 1, winningBucket: m.winning, winningRange: rangeLabel(m.edges_bps, m.winning),
    winnerFinalOdds: r4(finalP[m.winning]), winnerPriorOdds: r4(priorP[m.winning]),
    brier: r4(brier(finalP, m.winning)), priorBrier: r4(brier(priorP, m.winning)),
    trades: ev ? ev.trades.length : prev?.trades ?? 0,
    traders,
    settleTx: ev?.settleTx ?? prev?.settleTx ?? null,
  };
}

interface Source { contractId: string; oracle: "pyth" | "synthetic"; window?: number }

function readJson(f: string): Partial<Deployments> | undefined {
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) as Partial<Deployments> : undefined;
}

export async function cmdScoreboard(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    out: { type: "string" }, contract: { type: "string", multiple: true }, "sandbox-keep": { type: "string", default: "48" },
  } });
  const out = values.out ?? join(ROOT, "web", "public", "scoreboard.json");
  const prevFile = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) as Partial<ScoreFile> : {};
  const prevRows = (prevFile.version === SCOREBOARD_VERSION ? prevFile.markets ?? [] : []);
  const key = (c: string, id: number) => `${c}#${id}`;
  const rows = new Map(prevRows.map((r) => [key(r.contractId, r.marketId), r]));

  // official deployment (live Pyth), rolling sandbox (synthetic), extra --contract C...[:synthetic], and every
  // contract already in the file (e.g. v2 after the v3 redeploy, so weekend 1 stays on the board)
  const sources = new Map<string, Source>();
  const add = (s: Source) => { if (!sources.has(s.contractId)) sources.set(s.contractId, s); };
  const official = readJson(join(ROOT, "deployments", "testnet.json"));
  const sandbox = readJson(join(ROOT, "deployments", "sandbox.json"));
  if (official?.contractId) add({ contractId: official.contractId, oracle: official.oracle === "synthetic" ? "synthetic" : "pyth" });
  if (sandbox?.contractId) add({ contractId: sandbox.contractId, oracle: "synthetic", window: 120 });
  for (const c of values.contract ?? []) { const [id, o] = c.split(":"); add({ contractId: id, oracle: o === "synthetic" ? "synthetic" : "pyth" }); }
  for (const r of prevRows) add({ contractId: r.contractId, oracle: r.oracle, window: r.oracle === "synthetic" ? 120 : undefined });

  for (const src of sources.values()) {
    const wb = new WeekendBell(src.contractId);
    let n: number;
    try { n = await wb.marketCount(); } catch (e) { console.log(`${src.contractId}: unreachable (${String(e)})`); continue; }
    for (let i = src.window ? Math.max(0, n - src.window) : 0; i < n; i++) {
      const m = await wb.getMarket(i);
      if (m.status !== "Settled") continue;
      // live boards hold real weekends only; the sandbox's practice markets are replay-flagged synthetic ones
      if (src.oracle === "pyth" && m.replay) continue;
      const k = key(src.contractId, m.id);
      const prev = rows.get(k);
      if (prev && prev.settleTx && src.oracle === "synthetic") continue; // settled sandbox rows never change
      const ev = await marketEvents(src.contractId, m.id).catch(() => null);
      // claims are only visible as events (RPC keeps ~7 days): without them, keep the row already written
      if (!ev && prev) continue;
      const claimed = ev?.claimed ?? 0n;
      const finalP = claimed > 0n ? lmsrOdds(m, closingShares(m, claimed)) : probs(await wb.odds(m.id));
      // the closing forecast: the mark at the last trade (what wb_grader grades), else implied_open (no trades, no claims)
      const mark = m.last_trade_ts > 0n ? await wb.priceAt(m.symbol, m.last_trade_ts).catch(() => undefined) : undefined; // older code: no history
      const row = scoreRow(m, finalP, mark?.price ?? await wb.impliedOpen(m.id), src.contractId, src.oracle, ev, prev);
      rows.set(k, row);
      console.log(`${src.oracle} ${src.contractId.slice(0, 6)} #${m.id} ${m.symbol} ${row.weekend}: crowd ${row.crowdErrorBps} bps vs Friday ${row.fridayErrorBps} bps; Brier ${row.brier} (prior ${row.priorBrier}); trades ${row.trades}`);
    }
  }
  // keep the newest sandbox rows only (one market per symbol every 30 minutes adds up)
  const all = [...rows.values()].sort((a, b) => a.openTime.localeCompare(b.openTime) || a.marketId - b.marketId);
  const synth = all.filter((r) => r.oracle === "synthetic");
  const drop = new Set(synth.slice(0, Math.max(0, synth.length - Number(values["sandbox-keep"]))));
  const markets = all.filter((r) => !drop.has(r));
  const file: ScoreFile = { version: SCOREBOARD_VERSION, generatedAt: new Date().toISOString(), network: "testnet", markets };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(file, null, 2) + "\n");
  console.log(`wrote ${out}: ${markets.filter((r) => r.oracle === "pyth").length} live, ${markets.length - markets.filter((r) => r.oracle === "pyth").length} sandbox markets`);
}
