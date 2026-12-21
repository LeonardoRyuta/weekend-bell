// Live weekend lifecycle: open markets from Pyth signed references, settle at the 09:30:00.000 open, claim, withdraw.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { BOTS, DEFAULT_EDGES_BPS, V3_EDGES_BPS, keypair } from "../config.ts";
import {
  PythRecord, decodeSigned, describe, feedIdOf, fetchLatest, fetchPriceAt, fetchReference, findArchived,
  isRegularWithPrice, saveLive,
} from "../pyth.ts";
import { priorForSymbol } from "../prior.ts";
import { errMsg } from "../soroban.ts";
import { currentWeekend, fmtNy, fmtUs, liveTimeProblems, nyDate, parseTsArg, scheduleFromRefDate } from "../time.ts";
import { Market, WeekendBell, bucketLabels } from "../wb.ts";
import { allMarkets, contract, openMarketIds, toBase, usdc, waitForLedgerTime } from "../util.ts";

export async function cmdFetchPyth(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    "step-back": { type: "boolean" }, kind: { type: "string" },
  } });
  const [sym, ts] = positionals;
  if (!sym) throw new Error("usage: fetch-pyth <SYMBOL> [<µs|ISO|latest>] [--step-back]");
  let rec: PythRecord | null;
  if (!ts || ts === "latest") rec = await fetchLatest(sym);
  else if (values["step-back"]) rec = (await fetchReference(sym, parseTsArg(ts))).rec;
  else rec = await fetchPriceAt(sym, parseTsArg(ts), values.kind ?? "fetched");
  if (!rec) throw new Error("Pyth has no message at that timestamp");
  if (values.kind) rec.kind = values.kind;
  console.log(describe(rec));
  console.log(`time ${fmtUs(rec.timestamp_us)}`);
  console.log(`saved ${saveLive(rec)}`);
}

interface OpenOpts { b: number; fee: number; dryRun: boolean; edges: number[] }

async function openOne(sym: string, refTsUs: bigint, openTsUs: bigint, closeTs: bigint, o: OpenOpts) {
  sym = sym.toUpperCase();
  const { rec, steppedBackMs } = await fetchReference(sym, refTsUs);
  if (steppedBackMs) console.log(`  ${sym}: reference stepped back ${steppedBackMs}ms`);
  saveLive(rec);
  const { payload } = decodeSigned(Buffer.from(rec.payload_hex, "hex"));
  const prior = priorForSymbol(sym, o.edges);
  console.log(`${sym}: ref ${describe(rec)}\n  ref time ${fmtUs(payload.timestampUs)}\n  close ${fmtNy(Number(closeTs) * 1000)}  open ${fmtUs(openTsUs)}`);
  console.log(`  prior (n=${prior.n}, mu ${prior.mu.toFixed(1)} sd ${prior.sd.toFixed(1)} bps): ${prior.bps.join(",")}`);
  const params = {
    funder: keypair("wb-funder"), symbol: sym, feedId: feedIdOf(sym), refPayloadHex: rec.payload_hex,
    refTsUs: payload.timestampUs, openTsUs, closeTs, b: toBase(o.b), feeBps: o.fee, prior: prior.bps, edges: o.edges,
    admin: keypair("wb-admin"), replay: closeTs * 1_000_000n > openTsUs,
  };
  if (params.replay) console.log("  (replay=true: close is after the open, so this is a demo market that never feeds lastprice)");
  const wb = contract();
  if (o.dryRun) {
    const s = await wb.simulateCreate(params);
    console.log(`  DRY RUN ok: simulation passed (real Pyth verifier), resource fee ${s.minResourceFee} stroops`);
    return;
  }
  const r = await wb.createMarket(params);
  console.log(`  created market ${r.value} tx ${r.hash}`);
  return { id: Number(r.value), hash: r.hash };
}

export async function cmdOpenWeekend(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    symbols: { type: "string", default: "TSLA,QQQ,VOO" }, "ref-ts": { type: "string" }, "open-ts": { type: "string" },
    "close-ts": { type: "string" }, "close-in": { type: "string" }, b: { type: "string", default: "100" },
    fee: { type: "string", default: "100" }, "dry-run": { type: "boolean" }, edges: { type: "string", default: "v3" },
  } });
  const edges = values.edges === "v3" ? V3_EDGES_BPS : DEFAULT_EDGES_BPS;
  // the schedule: by default the gap after the most recent session close
  let sched = currentWeekend();
  if (values["ref-ts"]) {
    const v = values["ref-ts"];
    sched = /^\d{4}-\d{2}-\d{2}$/.test(v) ? scheduleFromRefDate(v) : { ...scheduleFromRefDate(nyDate(Number(parseTsArg(v) / 1000n))), refTsUs: parseTsArg(v) };
  }
  const openTsUs = values["open-ts"] ? parseTsArg(values["open-ts"]) : sched.openTsUs;
  let closeTs = values["close-ts"] ? parseTsArg(values["close-ts"]) / 1_000_000n : sched.closeTs;
  if (values["close-in"]) closeTs = BigInt(Math.floor(Date.now() / 1000) + Number(values["close-in"]) * 60);
  console.log(`weekend: ref ${sched.refDate} ${fmtUs(sched.refTsUs)} -> open ${fmtUs(openTsUs)}; close ${fmtNy(Number(closeTs) * 1000)}`);
  // live-market time rules (mirror of the contract's check_times with replay = false)
  const problems = liveTimeProblems(sched.refTsUs, openTsUs, closeTs);
  console.log(`  live time rules for this schedule: ${problems.length ? "FAIL: " + problems.join("; ") : "OK"}`);
  if (!values["dry-run"] && !values["close-in"] && problems.length) throw new Error("refusing to open a live market that breaks the live time rules");
  if (BigInt(Math.floor(Date.now() / 1000)) >= closeTs) {
    if (!values["dry-run"]) throw new Error("close_ts is in the past; use --close-in <minutes> or --dry-run");
    closeTs = BigInt(Math.floor(Date.now() / 1000) + 600); // contract needs close_ts > ledger time
    console.log(`  (dry run: close_ts in the past, simulating with close = now + 10 min)`);
  }
  const out = [];
  for (const s of values.symbols!.split(",")) {
    try { out.push(await openOne(s, sched.refTsUs, openTsUs, closeTs, { b: Number(values.b), fee: Number(values.fee), dryRun: !!values["dry-run"], edges })); }
    catch (e) { console.error(`  ${s}: FAILED ${errMsg(e)}`); process.exitCode = 1; }
  }
  return out;
}

// ------------------------------------------------------------------ settle (v2 settle, v3 stale-primary fallback)
/**
 * v3 freshness rule (contracts/weekend-bell/src/oracle.rs): a message is fresh if its feedUpdateTimestamp is
 * present and at most FRESH_TOL_US before the message timestamp. A stale 09:30:00.000 message is settled with
 * `settle_late` and the one fixed fallback message at open + FALLBACK_DELAY_US, which must itself be fresh.
 */
export const STALE_US = 1_000_000n;          // FRESH_TOL_US
export const FALLBACK_DELAY_US = 300_000_000n; // FALLBACK_DELAY_US (5 minutes)

/** Age of the price relative to the message timestamp (µs), or null if the message has no feedUpdateTimestamp. */
export function priceAgeUs(rec: PythRecord): bigint | null {
  const { payload } = decodeSigned(Buffer.from(rec.payload_hex, "hex"));
  const fut = payload.feeds[0]?.feedUpdateTimestamp;
  return fut === undefined || fut === null ? null : payload.timestampUs - fut;
}
export const isFresh = (rec: PythRecord) => { const a = priceAgeUs(rec); return a !== null && a <= STALE_US; };

async function openPayloadFor(m: Market): Promise<PythRecord> {
  const archived = findArchived(m.symbol, m.open_ts_us);
  if (archived) { console.log(`  using archived open message (${archived.kind})`); return archived; }
  const rec = await fetchPriceAt(m.symbol, m.open_ts_us, "open");
  if (!rec) throw new Error(`Pyth has no message at ${m.open_ts_us} yet`);
  saveLive(rec);
  return rec;
}

/** The fixed fallback message at open + 5 minutes (v3 settle_late). */
async function fallbackPayloadFor(m: Market): Promise<PythRecord> {
  const t = m.open_ts_us + FALLBACK_DELAY_US;
  const rec = findArchived(m.symbol, t) ?? (await fetchPriceAt(m.symbol, t, "open-fallback"));
  if (!rec) throw new Error(`Pyth has no message at open + 5 min (${t}) yet`);
  saveLive(rec);
  if (!isFresh(rec)) throw new Error("the fallback message is stale too: the market can only be voided (after 72 h)");
  return rec;
}

/** Settle one market. A stale open (any source: archive, Pyth, replay fixture) goes to settle_late with the 09:35 fallback. */
export async function settleOne(wb: WeekendBell, id: number, opts: { payloadFile?: string; wait?: boolean; openRec?: PythRecord; fallbackRec?: PythRecord } = {}) {
  const m = await wb.getMarket(id);
  if (m.status !== "Open") { console.log(`market ${id}: already ${m.status}`); return; }
  if (opts.wait) await waitForLedgerTime(m.close_ts);
  const rec: PythRecord = opts.openRec ?? (opts.payloadFile ? JSON.parse(readFileSync(opts.payloadFile, "utf8")) as PythRecord : await openPayloadFor(m));
  console.log(`market ${id} ${m.symbol}: open msg ${describe(rec)}`);
  if (!isRegularWithPrice(rec)) console.warn("  WARNING: open message is not regular-session with a price; contract will reject (or void after 72h)");
  const age = priceAgeUs(rec);
  let r;
  if (age === null) console.warn("  WARNING: open message has no feedUpdateTimestamp; v3 rejects it (StaleOpen) and settle_late cannot use it");
  if (age !== null && age > STALE_US) {
    console.log(`  open price is stale (feed updated ${Number(age) / 1000} ms before 09:30:00.000): settle_late with the message at 09:35:00.000`);
    const fb = opts.fallbackRec ?? await fallbackPayloadFor(m);
    console.log(`  fallback msg ${describe(fb)}`);
    try {
      r = await wb.settleLate(keypair("wb-admin"), id, rec.payload_hex, fb.payload_hex);
    } catch (e) {
      // v2 contracts have no settle_late (and no freshness rule): settle with the 09:30:00.000 message as before
      if (!/non-?existent|MissingValue|function/i.test(errMsg(e))) throw e;
      console.log("  this contract has no settle_late (v2): settling with the 09:30:00.000 message");
      r = await wb.settle(keypair("wb-admin"), id, rec.payload_hex);
    }
  } else {
    r = await wb.settle(keypair("wb-admin"), id, rec.payload_hex);
  }
  const after = await wb.getMarket(id);
  console.log(`  settled: winning bucket ${r.value} (${bucketLabels(after.edges_bps)[Number(r.value)]}), open_price ${after.open_price} tx ${r.hash}`);
  return r;
}

export async function cmdSettle(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    "payload-file": { type: "string" }, wait: { type: "boolean" },
  } });
  const wb = contract();
  const ids = positionals.length ? positionals.map(Number) : await openMarketIds(wb);
  for (const id of ids) await settleOne(wb, id, { payloadFile: values["payload-file"], wait: !!values.wait });
}

// ------------------------------------------------------------------ claim / withdraw
export async function claimAll(wb: WeekendBell, id: number, wallets: readonly string[] = BOTS, funder = "wb-funder") {
  const m = await wb.getMarket(id);
  for (const name of wallets) {
    const kp = keypair(name);
    const pos = await wb.position(id, kp.publicKey());
    if (m.status === "Settled" && pos[m.winning] > 0n) {
      const r = await wb.claim(kp, id);
      console.log(`  ${name} claimed ${usdc(r.value)} tx ${r.hash}`);
    } else if (m.status === "Voided" && pos.some((p) => p > 0n)) {
      const r = await wb.refund(kp, id);
      console.log(`  ${name} refunded ${usdc(r.value)} tx ${r.hash}`);
    } else console.log(`  ${name}: nothing to claim`);
  }
  try {
    const r = await wb.withdrawFunder(keypair(funder), id);
    console.log(`  funder withdrew ${usdc(r.value)} tx ${r.hash}`);
  } catch (e) { console.log(`  funder withdraw: ${errMsg(e)}`); }
}

export async function cmdClaim(argv: string[]) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { all: { type: "boolean" } } });
  const wb = contract();
  // --all: every settled or voided live market where the bots hold shares or the funder has something to withdraw
  const ids = values.all
    ? (await allMarkets(wb)).filter((m) => m.status !== "Open" && !m.replay).map((m) => m.id)
    : positionals.map(Number);
  if (!ids.length) throw new Error("usage: claim <market_id>... | claim --all");
  for (const id of ids) {
    if (values.all) {
      const m = await wb.getMarket(id);
      const funderOwes = await wb.withdrawable(m.funder, id);
      const held = await Promise.all(BOTS.map((b) => wb.position(id, keypair(b).publicKey()).catch(() => [] as bigint[])));
      if (funderOwes === 0n && held.every((p) => p.every((x) => x === 0n))) continue;
    }
    console.log(`market ${id}:`);
    await claimAll(wb, id);
  }
}

export async function cmdWithdraw(argv: string[]) {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  if (!positionals.length) throw new Error("usage: withdraw <market_id>...");
  const wb = contract();
  for (const p of positionals) {
    const r = await wb.withdrawFunder(keypair("wb-funder"), Number(p));
    console.log(`market ${p}: funder withdrew ${usdc(r.value)} tx ${r.hash}`);
  }
}
