// Refit the practice ranges from Hyperliquid's newest ~104 days of 30-minute candles and write edges.json.
//   npx tsx keeper/src/practice/fit-edges.ts [--check]
// --check prints the fit without writing. Raw candles are never written to disk.
import { writeFileSync } from "node:fs";
import { candleSnapshot } from "./hl.ts";
import { CANDLE_S, FIT_QUANTILES, HORIZON_S, type EdgesFile, fitSession, sessionMoves } from "./edges.ts";
import { PRACTICE_SYMBOLS } from "./rounds.ts";
import { SESSIONS, SESSION_LABEL, type Session } from "./sessions.ts";

const now = Date.now();
const start = now - 5000 * CANDLE_S * 1000; // HL serves the newest 5,000 candles per interval
const out: EdgesFile = {
  method: `30-min close-to-close moves scaled by sqrt(${HORIZON_S}/${CANDLE_S}) to the 35-min ref→result horizon; ` +
    `split by session (${SESSIONS.map((s) => `${s}: ${SESSION_LABEL[s]}`).join("; ")}); ` +
    `edges at the ${FIT_QUANTILES.map((q) => `${Math.round(q * 6)}/6`).join(", ")} quantiles of |move| on each side of 0, rounded; ` +
    "prior = mirrored historical win rate per range, floored at 1%",
  source: "Hyperliquid info API candleSnapshot, interval 30m, dex xyz",
  fittedAt: new Date(now).toISOString(),
  sample: { from: "", to: "", candles: "" },
  horizonSecs: HORIZON_S,
  symbols: {},
};
const counts: string[] = [];
for (const s of PRACTICE_SYMBOLS) {
  const c = await candleSnapshot(s.coin, "30m", start, now);
  const done = c.filter((k) => k.T < now);
  if (!out.sample.from || done[0].t > Date.parse(out.sample.from)) out.sample.from = new Date(done[0].t).toISOString();
  out.sample.to = new Date(done.at(-1)!.T + 1).toISOString();
  counts.push(`${s.coin} ${done.length}`);
  const moves = sessionMoves(done);
  out.symbols[s.symbol] = Object.fromEntries(SESSIONS.map((x) => [x, fitSession(moves[x])])) as Record<Session, ReturnType<typeof fitSession>>;
  for (const x of SESSIONS) {
    const f = out.symbols[s.symbol][x];
    console.log(`${s.symbol.padEnd(5)} ${x.padEnd(8)} n=${String(f.n).padStart(4)} sd=${f.sdBps.toFixed(1).padStart(6)} bps  edges ${f.edgesBps.join(",")}`);
    console.log(`${"".padEnd(15)} hits % ${f.hitsPct.join(" ")}  prior ${f.priorBps.join(",")}`);
  }
}
out.sample.candles = counts.join(", ");
if (!process.argv.includes("--check")) {
  writeFileSync(new URL("./edges.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
  console.log("wrote keeper/src/practice/edges.json");
}
