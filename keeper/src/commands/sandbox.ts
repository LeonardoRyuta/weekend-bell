// Rolling practice sandbox on real prices. Not Pyth data: Hyperliquid prices signed by our sandbox TEST key.
//
// Its own weekend_bell (admin = funder = the sandbox identity wb-sbx-admin) on the mock verifier, trading the
// official test USDC. `sandbox:cycle` runs a few seconds after :00, :25, :30 and :55 UTC (GitHub Actions,
// .github/workflows/sandbox-runner.yml): it settles the practice rounds that ended (TSLA, US100, US500 at the
// Hyperliquid 1-minute close, see docs/PRACTICE.md), voids rounds that were never priced in 72 h, withdraws the
// funder's leftover and opens the next 30-minute rounds. The old SYNTH_A/B/C rounds are no longer created;
// those still open are settled on the old synthetic walk.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Keypair, Operation } from "@stellar/stellar-sdk";
import {
  CONTRACT_DIR, Deployments, RollingSchedule, ROOT, TOKEN_CODE, address, identityExists, generateIdentity,
  keypair, readDeployments, registerKeypair, setDeploymentsFiles, writeDeployments,
} from "../config.ts";
import { recordForecast } from "../forecast.ts";
import { PythRecord } from "../pyth.ts";
import {
  accountExists, classicBalance, classicTx, ensureTrustline, errMsg, friendbot, invoke, latestLedgerCloseTime, sv, txLog, view, xlmBalance,
} from "../soroban.ts";
import { TestSigner, syntheticMessage } from "../synthetic.ts";
import { ROLLING_SYMBOLS, derivedSeed, priceAt, slotOf } from "../rolling.ts";
import { Market, WeekendBell, bucketLabels } from "../wb.ts";
import { candleSnapshot, markPrices, type HlAssetCtx } from "../practice/hl.ts";
import {
  CLOSE_BEFORE_S, MIN_TRADING_S as PRACTICE_MIN_TRADING_S, PRACTICE_SYMBOLS, REF_BEFORE_END_S, ROUND_S as PRACTICE_ROUND_S, SETTLE_AFTER_S,
  type FixedPrice, candleWindow, fixPrice, planAt, practiceSymbol,
} from "../practice/rounds.ts";
import { loadEdges, rangesFor } from "../practice/edges.ts";
import { SESSION_LABEL } from "../practice/sessions.ts";
import { practiceBotTrade, practiceMessage, voidDue, voidSweep } from "../practice/chain.ts";
import { checkedWasm, deployWasm, tokenAsset, toBase, usdc } from "../util.ts";
import { BotSpec } from "./bots.ts";
import { extendContracts } from "./ttl.ts";
import { rng } from "../strategy.ts";

export const SBX_ADMIN = "wb-sbx-admin";

export const PRACTICE_BANNER = "PRACTICE: Hyperliquid prices signed by a sandbox test key (not Pyth)";
/** Runner wake-ups: the second after each round end (:00, :30) and each close (:25, :55), plus RUN_DELAY_S. */
export const RUN_DELAY_S = 20;

/** Written to deployments.sandbox.json for the web app (times in seconds; rounds end at :00 and :30 UTC). */
export const ROLLING_SCHEDULE: RollingSchedule & Record<string, unknown> = {
  cron: "0,25,30,55 * * * *",
  driver: "GitHub Actions: .github/workflows/sandbox-runner.yml (self-relaying, no PC)",
  cycleSecs: PRACTICE_ROUND_S, roundSecs: PRACTICE_ROUND_S, closeBeforeOpenSecs: CLOSE_BEFORE_S,
  minTradingSecs: PRACTICE_MIN_TRADING_S, runDelaySecs: RUN_DELAY_S,
  tradingSecs: PRACTICE_ROUND_S, refBeforeOpenSecs: REF_BEFORE_END_S,
  note: "One 30-minute round per symbol, back to back. Each round ends at :00 or :30 UTC; trading closes 5 minutes before the end, and the next round opens at that moment with the reference price taken then. The result is the Hyperliquid 1-minute candle close at the round's end (the last trade before it).",
};
const SANDBOX_FILE = join(ROOT, "deployments", "sandbox.json");
const SANDBOX_WEB_FILE = join(ROOT, "web", "public", "deployments.sandbox.json");
const SECRETS_DIR = process.env.WB_SECRETS_DIR ?? join(homedir(), ".wbsecrets");
const SANDBOX_SIGNER_FILE = join(SECRETS_DIR, "sandbox-signer.key");

/**
 * Rounds are live markets (replay = false): trading closes before the open, the open is in the future and
 * ref → open is under 4 days, so they pass the contract's live-time rules and feed the SEP-40 `lastprice`
 * (the weekend mark while trading, then the settled open) like a real weekend.
 */
const ROUND_IS_REPLAY = false;
/** Market parameters of the rolling sandbox. */
const B_TOKENS = 100;
const FEE_BPS = 100;
/** Only the newest markets are scanned each run (older ones were settled and withdrawn long ago). */
const SCAN_WINDOW = 60;
/** Funder float: below LOW the faucet is dripped (1,000 per 24 h); below 2 × LOW the run creates no markets. */
const LOW_USDC = 3000;
const MIN_XLM = 50;

/** Noise bots: keys derived from the sandbox admin secret, labelled in the deployment and the UI. */
const SANDBOX_BOTS: BotSpec[] = [
  { wallet: "wb-sbx-bot-1", strategy: "noisy", alpha: 0.25, noiseBps: 200, budget: 8 },
  { wallet: "wb-sbx-bot-2", strategy: "noisy", alpha: 0.15, noiseBps: 250, budget: 5 },
];

/** The synthetic signer: env WB_SANDBOX_SIGNER_KEY (hex, CI) or ~/.wbsecrets/sandbox-signer.key. Never printed. */
function sandboxSigner(): TestSigner {
  const hex = process.env.WB_SANDBOX_SIGNER_KEY?.trim()
    ?? (existsSync(SANDBOX_SIGNER_FILE) ? readFileSync(SANDBOX_SIGNER_FILE, "utf8").trim() : undefined);
  if (!hex) throw new Error(`no sandbox signer: set WB_SANDBOX_SIGNER_KEY or create ${SANDBOX_SIGNER_FILE}`);
  return new TestSigner(Buffer.from(hex, "hex"));
}

function registerSandboxBots() {
  const raw = keypair(SBX_ADMIN).rawSecretKey();
  for (const b of SANDBOX_BOTS) registerKeypair(b.wallet, Keypair.fromRawEd25519Seed(derivedSeed(raw, b.wallet)));
}

function useSandboxFiles() { setDeploymentsFiles(SANDBOX_FILE, SANDBOX_WEB_FILE); }

const signed = (signer: TestSigner, symbol: string, feedId: number, kind: string, tsUs: bigint, dollars: number): PythRecord => ({
  symbol, feed_id: feedId, kind, timestamp_us: Number(tsUs), channel: "fixed_rate@200ms", properties: [],
  parsed: { synthetic: true }, payload_hex: syntheticMessage(signer, tsUs, dollars, "regular", feedId),
});

// ------------------------------------------------------------------ sandbox:deploy
export async function cmdSandboxDeploy(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    fund: { type: "string", default: "20000" }, verifier: { type: "string" },
    "wasm-dir": { type: "string" },
  } });
  console.log(`*** ${PRACTICE_BANNER}: rolling sandbox deploy ***`);
  const official = readDeployments(); // testnet.json: token, faucet
  const prev = existsSync(SANDBOX_FILE) ? JSON.parse(readFileSync(SANDBOX_FILE, "utf8")) as Partial<Deployments> : {};
  if (!identityExists(SBX_ADMIN)) { console.log(`generating ${SBX_ADMIN}`); generateIdentity(SBX_ADMIN); }
  const admin = keypair(SBX_ADMIN);
  if (!(await accountExists(admin.publicKey()))) await friendbot(admin.publicKey());
  registerSandboxBots();
  // test USDC float for the funder: one payment from the issuer (wb-admin), the faucet tops it up later
  const asset = tokenAsset(official);
  await ensureTrustline(admin, asset);
  const bal = Number((await classicBalance(admin.publicKey(), asset)) ?? 0);
  const want = Number(values.fund);
  if (bal < want / 2) {
    const h = await classicTx(keypair("wb-admin"), [Operation.payment({ destination: admin.publicKey(), asset, amount: (want - bal).toFixed(7) })], "fund sandbox");
    console.log(`  funded ${SBX_ADMIN} with ${want - bal} ${TOKEN_CODE} tx ${h}`);
  }
  // the existing mock verifier trusts the sandbox signer key; a different one can be given with --verifier
  const verifier = values.verifier ?? prev.pythVerifier;
  if (!verifier) throw new Error("no mock verifier: pass --verifier <C...>");
  const w = checkedWasm(values["wasm-dir"] ?? join(CONTRACT_DIR, "dist"));
  const { contractId, hash } = await deployWasm(admin, w.wasm, w.hash, "weekend_bell (rolling sandbox)",
    [sv.addr(admin.publicKey()), sv.addr(official.token.contractId), sv.addr(verifier)]);
  console.log(`  weekend_bell (rolling sandbox) ${contractId} tx ${hash}`);
  const wb = new WeekendBell(contractId);
  for (const s of PRACTICE_SYMBOLS) {
    const r = await wb.setFeed(admin, s.symbol, s.feedId);
    console.log(`  set_feed ${s.symbol} -> ${s.feedId} tx ${r.hash}`);
  }
  const d: Deployments = {
    network: official.network, rpcUrl: official.rpcUrl, horizonUrl: official.horizonUrl, networkPassphrase: official.networkPassphrase,
    token: official.token, faucet: official.faucet,
    contractId, wasmHash: w.hash.toString("hex"), deployTx: hash, pythVerifier: verifier,
    admin: admin.publicKey(), funder: admin.publicKey(), deployedAt: new Date().toISOString(),
    ...practiceMetadata(),
    bots: SANDBOX_BOTS.map((b) => ({
      address: address(b.wallet), label: `Sandbox bot (${b.wallet.replace(/^wb-sbx-/, "")})`,
      strategy: `noise trader: small random trades on new practice rounds, max $${b.budget}`,
    })),
  };
  useSandboxFiles();
  writeDeployments(d);
  console.log("wrote deployments/sandbox.json + web/public/deployments.sandbox.json");
}

/** The practice part of deployments.sandbox.json (the web reads it; spec in docs/PRACTICE.md). */
export function practiceMetadata() {
  const edges = loadEdges();
  return {
    oracle: "synthetic",
    priceSource: "hyperliquid",
    oracleNote: `${PRACTICE_BANNER}. Rolling practice sandbox: one 30-minute round per symbol, back to back, priced by Hyperliquid's 24/7 equity perps (trade.xyz) and settled on the 1-minute candle close at the round's end. The keeper signs that price with a sandbox test key, checked by a mock verifier.`,
    rolling: true,
    schedule: ROLLING_SCHEDULE,
    symbols: PRACTICE_SYMBOLS.map((s) => ({
      symbol: s.symbol, feedId: s.feedId, name: s.name, label: s.label, tracks: s.tracks,
      source: "Hyperliquid", sourceUrl: `https://app.hyperliquid.xyz/trade/${s.coin}`, hlCoin: s.coin, hlDex: "xyz",
    })),
    practice: {
      source: "Hyperliquid",
      sourceDetail: "Hyperliquid HIP-3 equity perps on the xyz dex (trade.xyz), public info API, 24/7",
      infoUrl: "https://api.hyperliquid.xyz/info",
      wsUrl: "wss://api.hyperliquid.xyz/ws",
      priceRule: "close of the 1-minute candle ending at the instant (last trade before it); markPx if nothing traded in the 15 minutes before or the last trade is more than 0.5% from markPx (flagged)",
      sourceCodes: { 0: "last trade (1-minute candle close)", 1: "Hyperliquid mark price (quiet market or trade far from mark)", 2: "last trade; quiet market, settled late so no mark from that moment" },
      roundSecs: PRACTICE_ROUND_S, closeBeforeSecs: CLOSE_BEFORE_S, refBeforeEndSecs: REF_BEFORE_END_S, settleAfterSecs: SETTLE_AFTER_S,
      voidAfterSecs: 259_200,
      sessions: SESSION_LABEL,
      edgesFittedAt: edges.fittedAt,
      edgesSample: edges.sample,
      retiredSymbols: ROLLING_SYMBOLS.map((s) => s.symbol),
    },
  };
}

// ------------------------------------------------------------------ sandbox:cycle
interface CycleReport {
  settled: string[]; withdrawn: string[]; created: string[]; claimed: string[]; trades: string[];
  voided: string[]; flags: string[]; paused: string[]; errors: string[];
}

export async function cmdSandboxCycle(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    "no-create": { type: "boolean" }, "no-bots": { type: "boolean" }, bots: { type: "boolean" }, "dry-run": { type: "boolean" },
    contract: { type: "string" }, "write-deployments": { type: "boolean" },
  } });
  useSandboxFiles();
  if (values["write-deployments"]) {
    // refresh the practice metadata in deployments.sandbox.json (no chain calls, no keys)
    const { edgesBps: _old, ...rest } = readDeployments();
    writeDeployments({ ...rest, ...practiceMetadata() });
    console.log("wrote deployments/sandbox.json + web/public/deployments.sandbox.json (practice metadata)");
    return;
  }
  // --contract: wind down an earlier sandbox contract (settle + withdraw, nothing new) after a redeploy
  const d = { ...readDeployments(), ...(values.contract ? { contractId: values.contract } : {}) };
  if (values.contract) values["no-create"] = true;
  if (!d.rolling) throw new Error("deployments/sandbox.json is not a rolling sandbox; run sandbox:deploy first");
  const dry = !!values["dry-run"];
  const admin = keypair(SBX_ADMIN);
  if (admin.publicKey() !== d.admin) throw new Error(`${SBX_ADMIN} is ${admin.publicKey()}, sandbox admin is ${d.admin}`);
  const signer = sandboxSigner();
  registerSandboxBots();
  const wb = new WeekendBell(d.contractId);
  const rep: CycleReport = { settled: [], withdrawn: [], created: [], claimed: [], trades: [], voided: [], flags: [], paused: [], errors: [] };
  const fail = (what: string, e: unknown) => { const m = `${what}: ${errMsg(e)}`; console.log(`  ! ${m}`); rep.errors.push(m); };
  const synth = (s: string) => ROLLING_SYMBOLS.find((x) => x.symbol === s);
  console.log(`*** ${PRACTICE_BANNER}: rolling sandbox cycle ${new Date().toISOString()} contract ${d.contractId}${dry ? " (dry run)" : ""} ***`);

  // 0. gas and float; practice feeds registered (idempotent, no redeploy)
  await housekeeping(admin, d, dry, fail);
  for (const s of PRACTICE_SYMBOLS) {
    const f = await view<number | undefined>(d.contractId, "feed_of", sv.sym(s.symbol)).catch(() => undefined);
    if (f !== undefined && Number(f) === s.feedId) continue;
    if (dry) { console.log(`  would set_feed ${s.symbol} -> ${s.feedId}`); continue; }
    try { const r = await wb.setFeed(admin, s.symbol, s.feedId); console.log(`  set_feed ${s.symbol} -> ${s.feedId} tx ${r.hash}`); }
    catch (e) { fail(`set_feed ${s.symbol}`, e); }
  }

  // Hyperliquid: one mark snapshot per cycle, 1-minute candles per (coin, instant)
  let marks: Promise<{ map: Map<string, HlAssetCtx>; atS: number }> | undefined;
  const getMarks = () => (marks ??= markPrices().then((map) => ({ map, atS: Date.now() / 1000 })));
  const priceAtInstant = async (s: (typeof PRACTICE_SYMBOLS)[number], atS: number): Promise<FixedPrice> => {
    const w = candleWindow(atS);
    const candles = await candleSnapshot(s.coin, "1m", w.startMs, w.endMs);
    const mk = await getMarks().catch(() => undefined);
    const px = mk?.map.get(s.coin)?.markPx;
    return fixPrice(candles, atS, px ? { px, atS: mk!.atS } : undefined);
  };
  const describe = (p: FixedPrice) => `${p.px} [${p.source}${p.flag ? `: ${p.flag}` : ""}]`;

  // 1. settle rounds that ended, 2. void rounds never priced in 72 h, 3. withdraw the funder's leftover, 4. bots claim
  const now = await latestLedgerCloseTime();
  const count = await wb.marketCount();
  const first = Math.max(0, count - SCAN_WINDOW);
  const recent: Market[] = [];
  for (let i = first; i < count; i++) recent.push(await wb.getMarket(i));
  for (const m of recent) {
    const endS = Number(m.open_ts_us / 1_000_000n);
    const ps = practiceSymbol(m.symbol), ss = synth(m.symbol);
    if (m.status === "Open" && voidDue(m, now)) {
      if (dry) console.log(`  would void #${m.id} ${m.symbol} (never priced)`);
      else try {
        const r = await wb.voidMarket(admin, m.id);
        console.log(`  voided #${m.id} ${m.symbol} (never priced in 72 h; refunds open) tx ${r.hash}`);
        rep.voided.push(`#${m.id} ${m.symbol} ${r.hash}`);
        Object.assign(m, await wb.getMarket(m.id));
      } catch (e) { fail(`void #${m.id}`, e); }
    } else if (m.status === "Open" && ps && now >= Number(m.close_ts) && now >= endS + SETTLE_AFTER_S) {
      try {
        const p = await priceAtInstant(ps, endS);
        if (dry) { console.log(`  would settle #${m.id} ${m.symbol} at ${new Date(endS * 1000).toISOString()}: ${describe(p)}`); continue; }
        const r = await wb.settle(admin, m.id, practiceMessage(signer, m.open_ts_us, ps.feedId, p));
        const after = await wb.getMarket(m.id);
        console.log(`  settled #${m.id} ${m.symbol} ${describe(p)} -> bucket ${r.value} (${bucketLabels(after.edges_bps)[Number(r.value)]}) tx ${r.hash}`);
        rep.settled.push(`#${m.id} ${m.symbol} ${p.px} ${p.source} ${r.hash}`);
        if (p.flag) rep.flags.push(`#${m.id} ${m.symbol} result: ${p.source} (${p.flag}); candle close ${p.candleClose}, mark ${p.markPx ?? "n/a"}`);
        Object.assign(m, after);
      } catch (e) { fail(`settle #${m.id} ${m.symbol} (retried next run)`, e); }
    } else if (m.status === "Open" && ss && now >= Number(m.close_ts) && now * 1_000_000 >= Number(m.open_ts_us)) {
      // retired synthetic rounds: settle on the old walk
      const price = priceAt(signer.secret, ss.symbol, ss.start, slotOf(endS));
      if (dry) { console.log(`  would settle #${m.id} ${m.symbol} (synthetic walk)`); continue; }
      try {
        const r = await wb.settle(admin, m.id, signed(signer, ss.symbol, ss.feedId, "open", m.open_ts_us, price).payload_hex);
        console.log(`  settled #${m.id} ${m.symbol} (synthetic, retired) open $${price.toFixed(2)} -> bucket ${r.value} tx ${r.hash}`);
        rep.settled.push(`#${m.id} ${m.symbol} ${r.hash}`);
        Object.assign(m, await wb.getMarket(m.id));
      } catch (e) { fail(`settle #${m.id}`, e); }
    }
    if (m.status !== "Open" && m.funder === admin.publicKey() && !dry) {
      const w = await wb.withdrawable(admin.publicKey(), m.id);
      if (w > 0n) {
        try {
          const r = await wb.withdrawFunder(admin, m.id);
          console.log(`  withdrew ${usdc(r.value)} from #${m.id} tx ${r.hash}`);
          rep.withdrawn.push(`#${m.id} ${usdc(r.value)} ${r.hash}`);
        } catch (e) { fail(`withdraw #${m.id}`, e); }
      }
    }
    if (m.status === "Settled" && !values["no-bots"] && !dry) {
      for (const b of SANDBOX_BOTS) {
        const kp = keypair(b.wallet);
        const pos = await wb.position(m.id, kp.publicKey()).catch(() => [] as bigint[]);
        if ((pos[m.winning] ?? 0n) > 0n) {
          try {
            const r = await wb.claim(kp, m.id);
            rep.claimed.push(`#${m.id} ${b.wallet} ${usdc(r.value)} ${r.hash}`);
            console.log(`  ${b.wallet} claimed ${usdc(r.value)} from #${m.id} tx ${r.hash}`);
          } catch (e) { fail(`claim #${m.id} ${b.wallet}`, e); }
        }
      }
    }
  }
  // older rounds that fell out of the scan window (a long Hyperliquid outage): void once they are due
  try { rep.voided.push(...await voidSweep(wb, admin, now, count, first, dry, console.log)); }
  catch (e) { fail("void sweep", e); }

  // 5. open the next practice round per symbol (idempotent: one per symbol per end time)
  if (!values["no-create"]) {
    const float = Number((await classicBalance(admin.publicKey(), tokenAsset(d)).catch(() => undefined)) ?? 0);
    console.log(`funder float ${float.toFixed(0)} ${TOKEN_CODE}`);
    const plan = planAt(Math.floor(Date.now() / 1000));
    if (float < 2 * LOW_USDC) console.log(`  funder float below ${2 * LOW_USDC}: not creating rounds this run`);
    else if (!plan) console.log("  no round to open now (under 10 minutes of trading left in this one; the next run opens the next)");
    else {
      console.log(`round (${plan.session}): reference ${new Date(plan.refS * 1000).toISOString()}, trading until ${new Date(plan.closeS * 1000).toISOString()}, result at ${new Date(plan.endS * 1000).toISOString()}`);
      const openTsUs = BigInt(plan.endS) * 1_000_000n;
      for (const s of PRACTICE_SYMBOLS) {
        if (recent.some((m) => m.symbol === s.symbol && m.open_ts_us === openTsUs)) { console.log(`  ${s.symbol}: exists`); continue; }
        let p: FixedPrice;
        try { p = await priceAtInstant(s, plan.refS); }
        catch (e) {
          // never invent a reference: no round this time (the web shows "practice paused")
          const msg = `Practice paused for ${s.symbol}: price source unreachable (${errMsg(e)})`;
          console.log(`  ! ${msg}`); rep.paused.push(msg); rep.errors.push(msg);
          continue;
        }
        const rg = rangesFor(s.symbol, plan.refS, plan.endS);
        if (p.flag) rep.flags.push(`${s.symbol} reference ${new Date(plan.refS * 1000).toISOString()}: ${p.source} (${p.flag}); candle close ${p.candleClose}, mark ${p.markPx ?? "n/a"}`);
        if (dry) { console.log(`  would create ${s.symbol} ref ${describe(p)} edges ${rg.edgesBps.join(",")}`); continue; }
        try {
          const refTsUs = BigInt(plan.refS) * 1_000_000n;
          const r = await wb.createMarket({
            funder: admin, admin, symbol: s.symbol, feedId: s.feedId,
            refPayloadHex: practiceMessage(signer, refTsUs, s.feedId, p),
            refTsUs, openTsUs, closeTs: BigInt(plan.closeS), b: toBase(B_TOKENS), feeBps: FEE_BPS,
            edges: rg.edgesBps, prior: rg.priorBps, replay: ROUND_IS_REPLAY,
          });
          console.log(`  created #${r.value} ${s.symbol} ref ${describe(p)} (${rg.session} ranges ±${rg.edgesBps.at(-1)} bps) tx ${r.hash}`);
          rep.created.push(`#${r.value} ${s.symbol} ${p.px} ${r.hash}`);
          if (values.bots && !values["no-bots"]) { // opt-in: testnet rent makes each trade ~25 XLM
            const m = await wb.getMarket(Number(r.value));
            const rand = rng(plan.endS + s.feedId);
            for (const b of SANDBOX_BOTS) {
              if (rand() < 0.35) continue; // not every bot trades every round
              try { const h = await practiceBotTrade(wb, m, b.wallet, b.budget, rand); if (h) rep.trades.push(`#${m.id} ${b.wallet} ${h}`); }
              catch (e) { fail(`bot ${b.wallet} #${m.id}`, e); }
            }
          }
        } catch (e) { fail(`create ${s.symbol}`, e); }
      }
    }
  }

  // SEP-40 marks the sandbox publishes (non-replay rounds feed lastprice)
  for (const s of PRACTICE_SYMBOLS) {
    const lp = await wb.lastprice(s.symbol).catch(() => undefined);
    const shown = lp ? `${(Number(lp.price) / 1e7).toFixed(2)} @ ${new Date(Number(lp.timestamp) * 1000).toISOString()}` : "None";
    console.log(`  lastprice(${s.symbol}) = ${shown}`);
  }

  // forecast log for the practice chart (read-only; the Pages build keeps the deployed history)
  if (!dry) {
    try { await recordForecast("sandbox", wb, { window: 24 }); } catch (e) { console.log(`  forecast log skipped (${errMsg(e)})`); }
  }

  // 6. keep the sandbox contracts alive (only when an entry has < 30 days left)
  if (!dry) {
    try { await extendContracts(admin, [["weekend_bell (rolling sandbox)", d.contractId], ["mock verifier", d.pythVerifier]], 30); }
    catch (e) { fail("extend-ttl", e); }
  }

  summary(rep);
  if (rep.errors.length) process.exitCode = 1;
}

async function housekeeping(admin: Keypair, d: Deployments, dryRun: boolean | undefined, fail: (w: string, e: unknown) => void) {
  const xlm = await xlmBalance(admin.publicKey());
  if (xlm !== undefined && xlm < MIN_XLM && !dryRun) {
    // friendbot only funds new accounts; a low balance is reported for the operator
    fail("XLM", new Error(`${SBX_ADMIN} has only ${xlm} XLM; send it testnet XLM`));
  }
  const asset = tokenAsset(d);
  const bal = Number((await classicBalance(admin.publicKey(), asset).catch(() => undefined)) ?? 0);
  if (bal < LOW_USDC && d.faucet && !dryRun) {
    try {
      const r = await invoke<bigint>(d.faucet, "drip", [sv.addr(admin.publicKey())], admin);
      console.log(`  faucet drip to the funder tx ${r.hash}`);
    } catch (e) { console.log(`  faucet drip skipped (${errMsg(e)})`); }
  }
  // bots: trustline, a little USDC from the funder, gas from friendbot (new accounts only)
  for (const b of SANDBOX_BOTS) {
    const kp = keypair(b.wallet);
    if (dryRun) continue;
    try {
      if (!(await accountExists(kp.publicKey()))) await friendbot(kp.publicKey());
      await ensureTrustline(kp, asset);
      const bb = Number((await classicBalance(kp.publicKey(), asset)) ?? 0);
      if (bb < 50 && bal > LOW_USDC) {
        await classicTx(admin, [Operation.payment({ destination: kp.publicKey(), asset, amount: "200" })], `fund ${b.wallet}`);
        console.log(`  sent 200 ${TOKEN_CODE} to ${b.wallet}`);
      }
    } catch (e) { fail(`bot setup ${b.wallet}`, e); }
  }
}

function summary(rep: CycleReport) {
  const lines = [
    `### Practice sandbox cycle (${PRACTICE_BANNER})`, "",
    `- settled: ${rep.settled.length}`, ...rep.settled.map((x) => `  - ${x}`),
    `- withdrawn: ${rep.withdrawn.length}`, ...rep.withdrawn.map((x) => `  - ${x}`),
    `- created: ${rep.created.length}`, ...rep.created.map((x) => `  - ${x}`),
    `- voided: ${rep.voided.length}`, ...rep.voided.map((x) => `  - ${x}`),
    `- price flags: ${rep.flags.length}`, ...rep.flags.map((x) => `  - ${x}`),
    `- paused: ${rep.paused.length}`, ...rep.paused.map((x) => `  - ${x}`),
    `- bot trades: ${rep.trades.length}, bot claims: ${rep.claimed.length}`,
    `- errors: ${rep.errors.length}`, ...rep.errors.map((x) => `  - ${x}`),
    `- transactions: ${txLog.length}`,
  ];
  console.log("\n" + lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  if (process.env.WB_CYCLE_LOG) {
    mkdirSync(join(process.env.WB_CYCLE_LOG, ".."), { recursive: true });
    writeFileSync(process.env.WB_CYCLE_LOG, JSON.stringify({ at: new Date().toISOString(), ...rep, txs: txLog }, null, 2));
  }
}
