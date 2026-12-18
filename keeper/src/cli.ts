// Weekend Bell keeper CLI. Usage: npm run <command> -- [args]
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { homedir } from "node:os";
import { codeKey, extendTtl, instanceKey, liveUntil, sacBalanceKey, wasmHashOf } from "./ttl.ts";
import { Address, Asset, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import {
  BOTS, CONTRACT_DIR, Deployments, FEEDS, IDENTITIES, NETWORK, NETWORK_PASSPHRASE,
  ONE, PYTH_VERIFIER_TESTNET, DEPLOYMENTS_FILE, WEB_DEPLOYMENTS_FILE, RPC_URL, HORIZON_URL, TOKEN_CODE, address, generateIdentity, identityExists,
  identityForAddress, keypair, readDeployments, readDeploymentsPartial, writeDeployments, ROOT,
  DEMO_DIR, DEMO_KEYS_FILE, registerKeypair, setDeploymentsFiles, selectDeployment, cliAvailable,
} from "./config.ts";
import {
  describe, fetchLatest, fetchPriceAt, fetchReference, findArchived, isRegularWithPrice, loadFixture,
  saveLive, decodeSigned, feedIdOf, PythRecord, Fixture,
} from "./pyth.ts";
import { priorForSymbol } from "./prior.ts";
import {
  accountExists, classicBalance, classicTx, contractExists, ensureTrustline, friendbot,
  latestLedgerCloseTime, submitOp, sv, ContractCallError, txLog, invoke, server,
} from "./soroban.ts";
import { currentWeekend, lastCompletedWeekend, liveTimeProblems, fmtUs, parseTsArg, scheduleFromRefDate, nyDate, fmtNy } from "./time.ts";
import { WeekendBell, bucketLabels, bucketOf, Market } from "./wb.ts";
import { SYNTHETIC_BANNER, SYNTHETIC_FEED_ID, SYNTHETIC_SYMBOL, TestSigner, syntheticMessage } from "./synthetic.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const usdc = (base: bigint) => (Number(base) / Number(ONE)).toFixed(4);
const toBase = (tokens: number | string) => BigInt(Math.round(Number(tokens) * 1e7));
const txUrl = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;

function tokenAsset(d: Partial<Deployments> = readDeploymentsPartial()) {
  return new Asset(TOKEN_CODE, d.token?.issuer ?? address("wb-admin"));
}
function contract() { return new WeekendBell(readDeployments().contractId); }

// ------------------------------------------------------------------ identities + token
async function ensureIdentities() {
  for (const n of IDENTITIES) {
    if (!identityExists(n)) { console.log(`generating ${n}`); generateIdentity(n); }
    const g = address(n);
    if (!(await accountExists(g))) { console.log(`friendbot -> ${n} ${g}`); await friendbot(g); }
  }
}

async function ensureToken() {
  const admin = keypair("wb-admin");
  const asset = new Asset(TOKEN_CODE, admin.publicKey());
  const sac = asset.contractId(NETWORK_PASSPHRASE);
  if (!(await contractExists(sac))) {
    console.log(`deploying SAC for ${TOKEN_CODE}:${admin.publicKey()}`);
    const r = await submitOp(Operation.createStellarAssetContract({ asset }), admin, "deploy USDC SAC");
    console.log(`  SAC ${sac} tx ${r.hash}`);
  } else console.log(`SAC exists ${sac}`);
  return { asset, sac };
}

async function sendUsdc(to: string, amountTokens: number, asset = tokenAsset()) {
  const admin = keypair("wb-admin");
  const name = identityForAddress(to);
  if (name && name !== "wb-admin") {
    const t = await ensureTrustline(keypair(name), asset);
    if (t) console.log(`  trustline ${name} tx ${t}`);
  } else if (!(await classicBalance(to, asset).catch(() => undefined))) {
    throw new Error(`${to} has no ${TOKEN_CODE} trustline for issuer ${asset.getIssuer()}; add it in the wallet first`);
  }
  const h = await classicTx(admin, [Operation.payment({ destination: to, asset, amount: amountTokens.toFixed(7) })], "USDC payment");
  console.log(`  sent ${amountTokens} ${TOKEN_CODE} -> ${to} tx ${h}`);
  return h;
}

async function topUp(name: string, targetTokens: number, asset: Asset) {
  const g = address(name);
  await ensureTrustline(keypair(name), asset);
  const bal = Number((await classicBalance(g, asset)) ?? 0);
  if (bal < targetTokens / 2) await sendUsdc(g, targetTokens - bal, asset);
  else console.log(`  ${name} has ${bal} ${TOKEN_CODE}`);
}

function findWasm(explicit?: string): string {
  if (explicit) return explicit;
  const dirs = [join(CONTRACT_DIR, ".."), CONTRACT_DIR, ROOT].map((d) => join(d, "target/wasm32v1-none/release"));
  const cands = [
    ...dirs.map((d) => join(d, "weekend_bell.optimized.wasm")),
    ...dirs.map((d) => join(d, "weekend_bell.wasm")),
  ].filter(existsSync);
  if (!cands.length) throw new Error("weekend_bell wasm not found; build it or pass --wasm <path>");
  return cands[0];
}

/** v2: admin registers symbol -> Pyth feed id for every supported symbol. */
async function setFeeds(wb: WeekendBell) {
  for (const [sym, fid] of Object.entries(FEEDS)) {
    const r = await wb.setFeed(keypair("wb-admin"), sym, fid);
    console.log(`  set_feed ${sym} -> ${fid} tx ${r.hash}`);
  }
}

async function cmdSetFeeds() { await setFeeds(contract()); }

// ------------------------------------------------------------------ commands
async function cmdDeploy(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    wasm: { type: "string" }, "token-only": { type: "boolean" }, "keep-contract": { type: "boolean" },
    "funder-usdc": { type: "string", default: "100000" }, "bot-usdc": { type: "string", default: "10000" },
  } });
  await ensureIdentities();
  const { asset, sac } = await ensureToken();
  await topUp("wb-funder", Number(values["funder-usdc"]), asset);
  for (const b of BOTS) await topUp(b, Number(values["bot-usdc"]), asset);
  const prev = readDeploymentsPartial();
  const admin = keypair("wb-admin");
  const base: Partial<Deployments> = {
    ...prev, network: NETWORK, rpcUrl: RPC_URL, horizonUrl: HORIZON_URL, networkPassphrase: NETWORK_PASSPHRASE,
    token: { contractId: sac, code: TOKEN_CODE, issuer: admin.publicKey(), decimals: 7 },
    pythVerifier: PYTH_VERIFIER_TESTNET, admin: admin.publicKey(), funder: address("wb-funder"),
  };
  if (values["token-only"] || (values["keep-contract"] && prev.contractId)) {
    writeDeployments(base);
    console.log("token ready; contract not (re)deployed");
    return;
  }
  const wasmPath = findWasm(values.wasm);
  const wasm = readFileSync(wasmPath);
  const wasmHash = createHash("sha256").update(wasm).digest();
  console.log(`wasm ${wasmPath} (${wasm.length} bytes) hash ${wasmHash.toString("hex")}`);
  const up = await submitOp(Operation.uploadContractWasm({ wasm }), admin, "upload wasm").catch((e) => {
    if (String(e.message).includes("exist")) return { hash: "(already uploaded)" } as any;
    throw e;
  });
  console.log(`  upload tx ${up.hash}`);
  const cr = await submitOp(Operation.createCustomContract({
    address: new Address(admin.publicKey()), wasmHash, salt: randomBytes(32),
    constructorArgs: [sv.addr(admin.publicKey()), sv.addr(sac), sv.addr(PYTH_VERIFIER_TESTNET)],
  }), admin, "deploy weekend_bell");
  const contractId = String(cr.value);
  console.log(`  contract ${contractId} tx ${cr.hash}`);
  await setFeeds(new WeekendBell(contractId));
  writeDeployments({ ...base, contractId, wasmHash: wasmHash.toString("hex"), deployedAt: new Date().toISOString(),
    deployTx: cr.hash, uploadTx: up.hash } as any);
  console.log(`wrote ${DEPLOYMENTS_FILE}${WEB_DEPLOYMENTS_FILE ? ` and ${WEB_DEPLOYMENTS_FILE}` : ""}`);
}

async function cmdFaucet(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { amount: { type: "string", default: "1000" } } });
  if (!positionals[0]) throw new Error("usage: faucet <G...|identity> [--amount 1000]");
  const to = positionals[0].startsWith("G") ? positionals[0] : address(positionals[0]);
  await sendUsdc(to, Number(values.amount));
}

async function cmdFetchPyth(argv: string[]) {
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

interface OpenOpts { b: number; fee: number; dryRun: boolean; closeTs?: bigint; openTs?: bigint }

async function openOne(sym: string, refTsUs: bigint, openTsUs: bigint, closeTs: bigint, o: OpenOpts) {
  sym = sym.toUpperCase();
  const { rec, steppedBackMs } = await fetchReference(sym, refTsUs);
  if (steppedBackMs) console.log(`  ${sym}: reference stepped back ${steppedBackMs}ms`);
  saveLive(rec);
  const { payload } = decodeSigned(Buffer.from(rec.payload_hex, "hex"));
  const prior = priorForSymbol(sym);
  console.log(`${sym}: ref ${describe(rec)}\n  ref time ${fmtUs(payload.timestampUs)}\n  close ${fmtNy(Number(closeTs) * 1000)}  open ${fmtUs(openTsUs)}`);
  console.log(`  prior (n=${prior.n}, mu ${prior.mu.toFixed(1)} sd ${prior.sd.toFixed(1)} bps): ${prior.bps.join(",")}`);
  const params = {
    funder: keypair("wb-funder"), symbol: sym, feedId: feedIdOf(sym), refPayloadHex: rec.payload_hex,
    refTsUs: payload.timestampUs, openTsUs, closeTs, b: toBase(o.b), feeBps: o.fee, prior: prior.bps,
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

async function cmdOpenWeekend(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    symbols: { type: "string", default: "TSLA,QQQ,VOO" }, "ref-ts": { type: "string" }, "open-ts": { type: "string" },
    "close-ts": { type: "string" }, "close-in": { type: "string" }, b: { type: "string", default: "100" },
    fee: { type: "string", default: "100" }, "dry-run": { type: "boolean" },
  } });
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
  // v2 live-market time rules (mirror of the contract's check_times with replay = false)
  const problems = liveTimeProblems(sched.refTsUs, openTsUs, closeTs);
  console.log(`  live time rules for this schedule: ${problems.length ? "FAIL: " + problems.join("; ") : "OK"}`);
  if (!values["dry-run"] && !values["close-in"] && problems.length) throw new Error("refusing to open a live market that breaks the v2 time rules");
  if (BigInt(Math.floor(Date.now() / 1000)) >= closeTs) {
    if (!values["dry-run"]) throw new Error("close_ts is in the past; use --close-in <minutes> or --dry-run");
    closeTs = BigInt(Math.floor(Date.now() / 1000) + 600); // contract needs close_ts > ledger time
    console.log(`  (dry run: close_ts in the past, simulating with close = now + 10 min)`);
  }
  const out = [];
  for (const s of values.symbols!.split(",")) {
    try { out.push(await openOne(s, sched.refTsUs, openTsUs, closeTs, { b: Number(values.b), fee: Number(values.fee), dryRun: !!values["dry-run"] })); }
    catch (e: any) { console.error(`  ${s}: FAILED ${e.message}`); process.exitCode = 1; }
  }
  return out;
}

async function openPayloadFor(m: Market): Promise<PythRecord> {
  const archived = findArchived(m.symbol, m.open_ts_us);
  if (archived) { console.log(`  using archived open message (${archived.kind})`); return archived; }
  const rec = await fetchPriceAt(m.symbol, m.open_ts_us, "open");
  if (!rec) throw new Error(`Pyth has no message at ${m.open_ts_us} yet`);
  saveLive(rec);
  return rec;
}

async function waitForLedgerTime(ts: bigint) {
  for (;;) {
    const t = await latestLedgerCloseTime();
    if (BigInt(t) >= ts) return;
    const left = Number(ts) - t;
    process.stdout.write(`  waiting ${left}s for ledger time >= close_ts...\r`);
    await sleep(Math.min(Math.max(left, 1), 15) * 1000);
  }
}

async function cmdSettle(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    "payload-file": { type: "string" }, wait: { type: "boolean" },
  } });
  const wb = contract();
  const ids = positionals.length ? positionals.map(Number) : await openMarketIds(wb);
  for (const id of ids) await settleOne(wb, id, values["payload-file"], !!values.wait);
}

async function settleOne(wb: WeekendBell, id: number, payloadFile?: string, wait = false, openRec?: PythRecord) {
  const m = await wb.getMarket(id);
  if (m.status !== "Open") { console.log(`market ${id}: already ${m.status}`); return; }
  if (wait) await waitForLedgerTime(m.close_ts);
  const rec: PythRecord = openRec ?? (payloadFile ? JSON.parse(readFileSync(payloadFile, "utf8")) : await openPayloadFor(m));
  console.log(`market ${id} ${m.symbol}: open msg ${describe(rec)}`);
  if (!isRegularWithPrice(rec)) console.warn("  WARNING: open message is not regular-session with a price; contract will reject (or void after 72h)");
  const r = await wb.settle(keypair("wb-admin"), id, rec.payload_hex);
  const after = await wb.getMarket(id);
  console.log(`  settled: winning bucket ${r.value} (${bucketLabels(after.edges_bps)[Number(r.value)]}), open_price ${after.open_price} tx ${r.hash}`);
  return r;
}

async function openMarketIds(wb: WeekendBell) {
  const n = await wb.marketCount();
  const ids: number[] = [];
  for (let i = 0; i < n; i++) if ((await wb.getMarket(i).catch(() => undefined))?.status === "Open") ids.push(i);
  return ids;
}

/** market ids may be 0- or 1-based depending on the contract; iterate what exists. */
async function allMarkets(wb: WeekendBell): Promise<Market[]> {
  const n = await wb.marketCount();
  const out: Market[] = [];
  for (let i = 0; i <= n; i++) {
    const m = await wb.getMarket(i).catch(() => undefined);
    if (m) out.push(m);
  }
  return out;
}

async function cmdStatus(argv: string[]) {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  const d = readDeployments();
  const wb = contract();
  console.log(`contract ${d.contractId}  token ${d.token.contractId}`);
  const ms = positionals.length ? await Promise.all(positionals.map((p) => wb.getMarket(Number(p)))) : await allMarkets(wb);
  const now = Math.floor(Date.now() / 1000);
  for (const m of ms) {
    const scale = 10 ** m.exponent;
    const status = m.status === "Open" && now >= Number(m.close_ts) ? "Closed" : m.status;
    console.log(`\n#${m.id} ${m.symbol} [${status}] ref $${(Number(m.ref_price) * scale).toFixed(2)} @ ${fmtUs(m.ref_ts_us)}`);
    console.log(`   close ${fmtNy(Number(m.close_ts) * 1000)} | open ${fmtUs(m.open_ts_us)} | b ${usdc(m.b)} fee ${m.fee_bps}bps`);
    console.log(`   collateral ${usdc(m.collateral)} deposit ${usdc(m.deposit)} fees ${usdc(m.fees)}`);
    const odds = await wb.odds(m.id).catch(() => [] as bigint[]);
    const labels = bucketLabels(m.edges_bps);
    labels.forEach((l, i) => console.log(`   ${String(i).padStart(2)} ${l.padEnd(14)} ${odds[i] !== undefined ? ((Number(odds[i]) / 1e5).toFixed(2) + "%").padStart(7) : ""}  shares ${usdc(m.shares[i])}${m.winning === i ? "  <== WIN" : ""}`));
    const io = await wb.impliedOpen(m.id).catch(() => undefined);
    if (io !== undefined) console.log(`   weekend mark (implied open) $${(Number(io) / 1e7).toFixed(2)}`);
    if (m.status === "Settled") console.log(`   open price $${(Number(m.open_price) * scale).toFixed(2)}, winning ${m.winning}`);
  }
}

// ------------------------------------------------------------------ bots
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32); }

async function botTrades(wb: WeekendBell, id: number, rounds: number, seed = Date.now()) {
  const r = rng(seed);
  const m = await wb.getMarket(id);
  const hashes: string[] = [];
  for (let k = 0; k < rounds; k++) {
    for (const name of BOTS) {
      const kp = keypair(name);
      const odds = await wb.odds(id);
      // pick a bucket weighted by current odds, buy 5-40 shares there (sometimes a neighbour spread)
      let u = r(), i = 0, acc = 0;
      for (; i < 10; i++) { acc += Number(odds[i]) / 1e7; if (u < acc) break; }
      const shares = Array<bigint>(11).fill(0n);
      shares[i] = toBase(5 + Math.floor(r() * 35));
      if (r() < 0.4 && i < 10) shares[i + 1] = toBase(5 + Math.floor(r() * 15));
      const pos = await wb.position(id, kp.publicKey());
      const held = pos.findIndex((p) => p > 0n);
      try {
        if (held >= 0 && r() < 0.25) {
          const sellShares = Array<bigint>(11).fill(0n);
          sellShares[held] = pos[held] / 2n;
          const q = await wb.quoteSell(id, sellShares);
          const t = await wb.sell(kp, id, sellShares, (q * 98n) / 100n);
          console.log(`  ${name} sold ${usdc(sellShares[held])} of bucket ${held} for ${usdc(BigInt(t.value))} tx ${t.hash}`);
          hashes.push(t.hash);
        } else {
          const q = await wb.quoteBuy(id, shares);
          const t = await wb.buy(kp, id, shares, (q * 102n) / 100n + 1n);
          console.log(`  ${name} bought ${shares.map((s, j) => (s ? `${usdc(s)}@${j}` : "")).filter(Boolean).join(" ")} for ${usdc(BigInt(t.value))} tx ${t.hash}`);
          hashes.push(t.hash);
        }
      } catch (e: any) { console.log(`  ${name}: ${e.message}`); }
    }
  }
  void m;
  return hashes;
}

async function cmdBots(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { market: { type: "string" }, rounds: { type: "string", default: "2" }, seed: { type: "string" } } });
  const wb = contract();
  const ids = values.market ? values.market.split(",").map(Number) : await openMarketIds(wb);
  const now = Math.floor(Date.now() / 1000);
  for (const id of ids) {
    const m = await wb.getMarket(id);
    if (m.status !== "Open" || now >= Number(m.close_ts)) { console.log(`market ${id}: not trading`); continue; }
    console.log(`bots on market ${id} ${m.symbol}`);
    await botTrades(wb, id, Number(values.rounds), values.seed ? Number(values.seed) : undefined);
  }
}

async function claimAll(wb: WeekendBell, id: number) {
  const m = await wb.getMarket(id);
  for (const name of BOTS) {
    const kp = keypair(name);
    const pos = await wb.position(id, kp.publicKey());
    if (m.status === "Settled" && pos[m.winning] > 0n) {
      const r = await wb.claim(kp, id);
      console.log(`  ${name} claimed ${usdc(BigInt(r.value))} tx ${r.hash}`);
    } else if (m.status === "Voided" && pos.some((p) => p > 0n)) {
      const r = await wb.refund(kp, id);
      console.log(`  ${name} refunded ${usdc(BigInt(r.value))} tx ${r.hash}`);
    } else console.log(`  ${name}: nothing to claim`);
  }
  try {
    const r = await wb.withdrawFunder(keypair("wb-funder"), id);
    console.log(`  funder withdrew ${usdc(BigInt(r.value))} tx ${r.hash}`);
  } catch (e: any) { console.log(`  funder withdraw: ${e.message}`); }
}

async function cmdClaim(argv: string[]) {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  const wb = contract();
  for (const p of positionals) await claimAll(wb, Number(p));
}

// ------------------------------------------------------------------ replay
export interface ReplayOpts {
  minutes: number; b: number; fee: number; rounds: number; bots: boolean; settle: boolean;
  minPublishers?: number;
  /** demo only: buy the known winning bucket so claim is exercised (never in the sandbox) */
  hindsight?: boolean;
  /** messages that settle must reject, shown before the real settlement */
  rejects?: { label: string; hex: string }[];
}

/** Build fixture-shaped data from signed records (live Pyth fetch or synthetic). */
export function fixtureFromRecords(name: string, reference: PythRecord, open: PythRecord, premarket?: PythRecord): Fixture {
  const r = decodeSigned(Buffer.from(reference.payload_hex, "hex")).payload;
  const o = decodeSigned(Buffer.from(open.payload_hex, "hex")).payload;
  const rp = Number(r.feeds[0].price ?? 0n), op = Number(o.feeds[0].price ?? 0n);
  return {
    reference, open, premarket,
    meta: {
      name, symbol: reference.symbol, feed_id: r.feeds[0].feedId, ref_date: "", open_date: "",
      ref_ts_us: Number(r.timestampUs), open_ts_us: Number(o.timestampUs), ref_price: rp, open_price: op,
      exponent: r.feeds[0].exponent ?? -5, gap_bps: Math.round((op / rp - 1) * 100000) / 10, open_session: "regular",
    },
  };
}

/** Demo lifecycle: create (replay=true) -> bots -> close -> rejected messages -> settle -> claims. */
async function replayFixture(fx: Fixture, o: ReplayOpts) {
  const sym = fx.meta.symbol;
  const closeTs = BigInt(Math.floor(Date.now() / 1000) + Math.round(o.minutes * 60));
  const prior = priorForSymbol(sym);
  // the contract's default min_publishers is 3; archived opens with fewer publishers (e.g. QQQ_2026-01-12) need a lower bar
  const openPubs = decodeSigned(Buffer.from(fx.open.payload_hex, "hex")).payload.feeds[0].publisherCount ?? 3;
  const minPubs = o.minPublishers ?? (openPubs < 3 ? openPubs : undefined);
  const px = (p: number) => (p * 10 ** fx.meta.exponent).toFixed(2);
  console.log(`replay ${fx.meta.name}: ref ${fmtUs(fx.meta.ref_ts_us)} $${px(fx.meta.ref_price)}, open ${fmtUs(fx.meta.open_ts_us)} $${px(fx.meta.open_price)} (gap ${fx.meta.gap_bps} bps)`);
  const wb = contract();
  const cr = await wb.createMarket({
    funder: keypair("wb-funder"), symbol: sym, feedId: fx.meta.feed_id, refPayloadHex: fx.reference.payload_hex,
    refTsUs: BigInt(fx.meta.ref_ts_us), openTsUs: BigInt(fx.meta.open_ts_us), closeTs, b: toBase(o.b),
    feeBps: o.fee, prior: prior.bps, admin: keypair("wb-admin"), replay: true, minPublishers: minPubs,
  });
  const id = Number(cr.value);
  console.log(`created market ${id} tx ${cr.hash}; trading closes ${new Date(Number(closeTs) * 1000).toISOString()}`);
  if (o.bots) await botTrades(wb, id, o.rounds);
  const m = await wb.getMarket(id);
  const expected = bucketOf(m.ref_price, BigInt(fx.meta.open_price), m.edges_bps);
  if (o.hindsight !== false) console.log(`expected winning bucket ${expected}`);
  if (o.bots && o.hindsight !== false) {
    // demo only: the outcome of a past weekend is known, so make sure the claim path is exercised
    const shares = Array<bigint>(11).fill(0n);
    shares[expected] = toBase(20);
    const q = await wb.quoteBuy(id, shares);
    const t = await wb.buy(keypair("wb-alice"), id, shares, (q * 102n) / 100n + 1n);
    console.log(`  wb-alice (demo hindsight trade) bought 20.0000@${expected} for ${usdc(BigInt(t.value))} tx ${t.hash}`);
  }
  if (!o.settle) return id;
  await waitForLedgerTime(closeTs);
  console.log("");
  const rejects = o.rejects ?? (fx.premarket ? [{ label: "pre-market 09:29:59.800 message", hex: fx.premarket.payload_hex }] : []);
  for (const r of rejects) {
    try { await wb.settle(keypair("wb-admin"), id, r.hex); console.log(`  !! ${r.label} was ACCEPTED (unexpected)`); }
    catch (e: any) { console.log(`  ${r.label}: rejected as expected (${e.message})`); }
  }
  await settleOne(wb, id, undefined, false, fx.open);
  await claimAll(wb, id);
  return id;
}

async function cmdReplay(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    minutes: { type: "string", default: "3" }, b: { type: "string", default: "100" }, fee: { type: "string", default: "100" },
    rounds: { type: "string", default: "2" }, "no-bots": { type: "boolean" }, "no-settle": { type: "boolean" },
    "min-publishers": { type: "string" },
  } });
  if (!positionals[0]) throw new Error("usage: replay <fixture-name e.g. TSLA_2026-12-14> [--minutes 3]  (needs local fixtures/pyth)");
  await replayFixture(loadFixture(positionals[0]), {
    minutes: Number(values.minutes), b: Number(values.b), fee: Number(values.fee), rounds: Number(values.rounds),
    bots: !values["no-bots"], settle: !values["no-settle"],
    minPublishers: values["min-publishers"] ? Number(values["min-publishers"]) : undefined,
  });
}

// ------------------------------------------------------------------ main
// ------------------------------------------------------------------ demo (fresh clone, no CLI, no Pyth key)
/** Reads a committed prebuilt wasm and checks it against its recorded `.sha256`. */
function checkedWasm(dir: string): { wasm: Buffer; hash: Buffer; path: string } {
  const f = readdirSync(dir).find((x) => x.endsWith(".wasm"));
  if (!f) throw new Error(`no prebuilt wasm in ${dir}`);
  const path = join(dir, f);
  const wasm = readFileSync(path);
  const want = readFileSync(`${path}.sha256`, "utf8").trim().split(/\s+/)[0];
  const hash = createHash("sha256").update(wasm).digest();
  if (hash.toString("hex") !== want) throw new Error(`${f}: sha256 ${hash.toString("hex")} != recorded ${want}`);
  return { wasm, hash, path };
}

async function deployWasm(admin: Keypair, wasm: Buffer, hash: Buffer, label: string, ctorArgs: xdr.ScVal[]) {
  await submitOp(Operation.uploadContractWasm({ wasm }), admin, `upload ${label}`);
  const cr = await submitOp(Operation.createCustomContract({
    address: new Address(admin.publicKey()), wasmHash: hash, salt: randomBytes(32), constructorArgs: ctorArgs,
  }), admin, `deploy ${label}`);
  return String(cr.value);
}

async function cmdDemo(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    close: { type: "string", default: "75" }, rounds: { type: "string", default: "1" },
    synthetic: { type: "boolean" }, symbol: { type: "string", default: "TSLA" },
  } });
  const live = !!process.env.PYTH_API_KEY?.trim() && !values.synthetic;
  const t0 = Date.now();
  const tag = live ? "" : ` [${SYNTHETIC_BANNER}]`;
  const step = (m: string) => console.log(`\n[${((Date.now() - t0) / 1000).toFixed(0).padStart(3)}s] ${m}${tag}`);
  const link = (kind: string, id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
  const BANNER_LINES = [SYNTHETIC_BANNER, "Prices are fake round numbers signed by a local test key and checked",
    "by a MOCK verifier. Set PYTH_API_KEY (free trial key from app.pyth.com)", "to run against real Pyth data and the real Pyth testnet verifier."];
  const banner = () => { if (!live) console.log(["", "!".repeat(78), ...BANNER_LINES.map((l) => `!!  ${l.padEnd(72)}!!`), "!".repeat(78)].join("\n")); };

  const wb = checkedWasm(join(CONTRACT_DIR, "dist"));
  banner();
  step(`Weekend Bell demo on Stellar testnet, oracle: ${live ? "LIVE Pyth Pro (your key) + real Pyth Lazer verifier" : "synthetic"}; weekend_bell wasm sha256 ${wb.hash.toString("hex").slice(0, 16)}… verified`);

  // 1. the weekend to replay: the most recent completed one
  const sched = lastCompletedWeekend();
  let fx: Fixture;
  let rejects: { label: string; hex: string }[] = [];
  let signer: TestSigner | undefined;
  if (live) {
    const sym = values.symbol!.toUpperCase();
    step(`fetching signed ${sym} messages from Pyth for the weekend ${sched.refDate} -> ${sched.openDate}`);
    const { rec: ref, steppedBackMs } = await fetchReference(sym, sched.refTsUs);
    if (steppedBackMs) console.log(`  reference stepped back ${steppedBackMs} ms to the last regular-session message`);
    const open = await fetchPriceAt(sym, sched.openTsUs, "open");
    if (!open || !isRegularWithPrice(open)) throw new Error(`${sym}: no regular-session open message at ${fmtUs(sched.openTsUs)}`);
    const pre = await fetchPriceAt(sym, sched.openTsUs - 200_000n, "premarket");
    console.log(`  reference ${describe(ref)}\n  open      ${describe(open)}`);
    fx = fixtureFromRecords(`${sym}_${sched.openDate}`, ref, open, pre ?? undefined);
    if (pre) rejects = [{ label: "pre-market 09:29:59.800 message (real Pyth)", hex: pre.payload_hex }];
  } else {
    signer = new TestSigner();
    step(`signing synthetic messages with a local test key (${signer.publicKey.toString("hex").slice(0, 16)}…), timestamps of the weekend ${sched.refDate} -> ${sched.openDate}`);
    const rec = (kind: string, ts: bigint, dollars: number, session: "regular" | "preMarket" = "regular"): PythRecord => ({
      symbol: SYNTHETIC_SYMBOL, feed_id: SYNTHETIC_FEED_ID, kind, timestamp_us: Number(ts), channel: "fixed_rate@200ms",
      properties: [], parsed: { synthetic: true }, payload_hex: syntheticMessage(signer!, ts, dollars, session),
    });
    const ref = rec("reference", sched.refTsUs, 100.0);
    const open = rec("open", sched.openTsUs, 102.3);
    fx = fixtureFromRecords(`${SYNTHETIC_SYMBOL}_${sched.openDate}`, ref, open);
    const tampered = Buffer.from(open.payload_hex, "hex");
    tampered[tampered.length - 40] ^= 0x01; // flip a bit inside the signed payload
    rejects = [
      { label: "pre-market message 200 ms before the open", hex: syntheticMessage(signer, sched.openTsUs - 200_000n, 102.1, "preMarket") },
      { label: "pre-market session AT the open timestamp", hex: syntheticMessage(signer, sched.openTsUs, 102.3, "preMarket") },
      { label: "open message with one flipped bit (bad signature)", hex: tampered.toString("hex") },
    ];
    console.log(`  reference $100.00 at ${fmtUs(sched.refTsUs)}\n  open      $102.30 at ${fmtUs(sched.openTsUs)} (+230 bps)`);
  }

  // 2. ephemeral identities, kept only in .demo/ (gitignored, testnet only)
  setDeploymentsFiles(join(DEMO_DIR, "deployment.json"), join(ROOT, "web", "public", "deployments.demo.json"));
  mkdirSync(DEMO_DIR, { recursive: true });
  const kps: Record<string, Keypair> = {};
  for (const n of IDENTITIES) { kps[n] = Keypair.random(); registerKeypair(n, kps[n]); }
  writeFileSync(join(DEMO_DIR, "keys.json"), JSON.stringify(
    Object.fromEntries(Object.entries(kps).map(([n, k]) => [n, { public: k.publicKey(), secret: k.secret() }])), null, 2));
  step(`funding ${IDENTITIES.length} fresh accounts with friendbot`);
  await Promise.all(IDENTITIES.map((n) => friendbot(kps[n].publicKey())));

  // 3. the judge's own test USDC: classic asset + SAC, trustlines, funding
  step("creating test USDC (classic asset issued by the demo admin) and its Stellar Asset Contract");
  const { asset, sac } = await ensureToken();
  await Promise.all(["wb-funder", ...BOTS].map((n) => ensureTrustline(kps[n], asset)));
  await classicTx(kps["wb-admin"], [
    Operation.payment({ destination: kps["wb-funder"].publicKey(), asset, amount: "1000" }),
    ...BOTS.map((n) => Operation.payment({ destination: kps[n].publicKey(), asset, amount: "200" })),
  ], "fund funder + bots");
  console.log(`  USDC SAC ${sac}; funder 1000 USDC, bots 200 USDC each`);

  // 4. verifier: the real Pyth Lazer testnet verifier, or a mock trusting the local test signer
  const admin = kps["wb-admin"];
  let verifier = PYTH_VERIFIER_TESTNET;
  if (!live) {
    step("deploying the MOCK verifier (trusts only the local test signer)");
    const mv = checkedWasm(process.env.WB_MOCK_VERIFIER_DIR ?? join(CONTRACT_DIR, "..", "mock-verifier", "dist"));
    verifier = await deployWasm(admin, mv.wasm, mv.hash, "mock verifier", [xdr.ScVal.scvBytes(signer!.publicKey)]);
    console.log(`  mock verifier ${verifier}`);
  }
  step(`uploading and deploying weekend_bell (pyth = ${live ? "real Pyth Lazer testnet verifier" : "mock verifier"})`);
  const contractId = await deployWasm(admin, wb.wasm, wb.hash, "weekend_bell", [sv.addr(admin.publicKey()), sv.addr(sac), sv.addr(verifier)]);
  writeDeployments({
    network: NETWORK, rpcUrl: RPC_URL, horizonUrl: HORIZON_URL, networkPassphrase: NETWORK_PASSPHRASE, contractId,
    wasmHash: wb.hash.toString("hex"), token: { contractId: sac, code: TOKEN_CODE, issuer: admin.publicKey(), decimals: 7 },
    pythVerifier: verifier, admin: admin.publicKey(), funder: kps["wb-funder"].publicKey(), deployedAt: new Date().toISOString(),
    oracle: live ? "pyth" : "synthetic", ...(live ? {} : { oracleNote: SYNTHETIC_BANNER }),
  } as any);
  console.log(`  contract ${contractId}`);
  step("deploying a USDC faucet for your browser wallet (1,000 USDC per drip) and minting it 1,000,000 demo USDC");
  const fw = checkedWasm(join(CONTRACT_DIR, "..", "faucet", "dist"));
  const faucet = await deployWasm(admin, fw.wasm, fw.hash, "faucet", [sv.addr(admin.publicKey()), sv.addr(sac)]);
  await invoke(sac, "mint", [sv.addr(faucet), sv.i128(1_000_000n * ONE)], admin);
  writeDeployments({ ...readDeployments(), faucet } as any);
  console.log(`  faucet ${faucet}`);
  const wbc = new WeekendBell(contractId);
  if (live) await setFeeds(wbc);
  else {
    const r = await wbc.setFeed(admin, SYNTHETIC_SYMBOL, SYNTHETIC_FEED_ID);
    console.log(`  set_feed ${SYNTHETIC_SYMBOL} -> ${SYNTHETIC_FEED_ID} tx ${r.hash}`);
  }

  // 5. replay: signed reference -> trading -> close -> rejected messages -> settle with the signed open -> claims
  step(`replay: market from the signed reference, trading closes in ${values.close}s`);
  await replayFixture(fx, {
    minutes: Number(values.close) / 60, b: 100, fee: 100, rounds: Number(values.rounds), bots: true, settle: true, rejects,
  });

  step("done");
  banner();
  const m = await wbc.getMarket(0);
  console.log(`
  oracle    ${live ? "Pyth Pro signed messages, verified on chain by the Pyth Lazer verifier" : SYNTHETIC_BANNER + " (mock verifier, local test signer)"}
  market 0 ${m.symbol}: ${m.status}, open price $${(Number(m.open_price) * 10 ** m.exponent).toFixed(2)}, winning bucket ${m.winning} (${bucketLabels(m.edges_bps)[m.winning]})
  contract  ${link("contract", contractId)}
  USDC SAC  ${link("contract", sac)}
  verifier  ${link("contract", verifier)}${live ? "" : "  (MOCK)"}
  faucet    ${link("contract", (readDeployments() as any).faucet)}
  transactions:`);
  for (const t of txLog) console.log(`   ${t.label.padEnd(22)} ${link("tx", t.hash)}`);
  console.log(`
  deployment written to .demo/deployment.json and web/public/deployments.demo.json
  (ephemeral testnet keys in .demo/keys.json). Total ${((Date.now() - t0) / 1000).toFixed(0)}s.

  Next:
   - open the web app with ?deployment=demo; get test USDC from its faucet button, or run
     npm run faucet -- <your G... address>     (uses .demo keys; add the USDC trustline in Freighter first)
   - re-run with --close 900 to trade in the browser before settlement (15 minutes of trading).`);
}

// ------------------------------------------------------------------ withdraw / TTL / sandbox
async function cmdWithdraw(argv: string[]) {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  if (!positionals.length) throw new Error("usage: withdraw <market_id>...");
  const wb = contract();
  for (const p of positionals) {
    const r = await wb.withdrawFunder(keypair("wb-funder"), Number(p));
    console.log(`market ${p}: funder withdrew ${usdc(BigInt(r.value))} tx ${r.hash}`);
  }
}

async function cmdExtendTtl() {
  const payer = keypair("wb-admin");
  const official = readDeployments();
  const sandboxFile = join(ROOT, "deployments", "sandbox.json");
  const sandbox: any = existsSync(sandboxFile) ? JSON.parse(readFileSync(sandboxFile, "utf8")) : undefined;
  const targets: [string, string | undefined][] = [
    ["weekend_bell (official)", official.contractId],
    ["weekend_bell (sandbox)", sandbox?.contractId],
    ["USDC SAC", official.token.contractId],
    ["faucet", (official as any).faucet],
    ["mock verifier (sandbox)", sandbox?.pythVerifier],
    ["Pyth Lazer verifier", PYTH_VERIFIER_TESTNET],
  ];
  const latest = (await server.getLatestLedger()).sequence;
  const seenCode = new Set<string>();
  for (const [label, id] of targets) {
    if (!id) continue;
    const keys = [instanceKey(id)];
    const hash = await wasmHashOf(id);
    if (hash && !seenCode.has(hash.toString("hex"))) { keys.push(codeKey(hash)); seenCode.add(hash.toString("hex")); }
    const before = await liveUntil(keys);
    const h = await extendTtl(payer, keys, `extend-ttl ${label}`);
    const after = await liveUntil(keys);
    const days = (l?: number) => (l ? `${((l - latest) * 5 / 86400).toFixed(1)}d` : "n/a");
    console.log(`${label.padEnd(26)} ${id}  instance${hash ? "+code" : ""}: ${before.map(days).join("/")} -> ${after.map(days).join("/")}  tx ${h}`);
  }
  // token balances held by contracts (faucet float, market collateral): archived balances would break transfers
  const holders = [official.contractId, sandbox?.contractId, (official as any).faucet].filter(Boolean) as string[];
  const balKeys = holders.map((h) => sacBalanceKey(official.token.contractId, h));
  const live = await liveUntil(balKeys);
  const existing = balKeys.filter((_, i) => live[i] !== undefined);
  if (existing.length) {
    const h = await extendTtl(payer, existing, "extend-ttl USDC balances");
    console.log(`USDC balance entries of ${existing.length} contracts extended  tx ${h}`);
  }
}

const SECRETS_DIR = process.env.WB_SECRETS_DIR ?? join(homedir(), ".wbsecrets");
const SANDBOX_SIGNER_FILE = join(SECRETS_DIR, "sandbox-signer.key");
const SANDBOX_PLAN_FILE = join(SECRETS_DIR, "sandbox-plan.json"); // outcomes stay private until settlement
const SANDBOX_MARKETS = [
  { symbol: "SYNTH_A", feedId: 990101, ref: 100.0, open: 101.3 },
  { symbol: "SYNTH_B", feedId: 990102, ref: 200.0, open: 194.6 },
  { symbol: "SYNTH_C", feedId: 990103, ref: 50.0, open: 50.1 },
];

function sandboxSigner(create = false): TestSigner {
  if (existsSync(SANDBOX_SIGNER_FILE)) return new TestSigner(Buffer.from(readFileSync(SANDBOX_SIGNER_FILE, "utf8").trim(), "hex"));
  if (!create) throw new Error(`no sandbox signer at ${SANDBOX_SIGNER_FILE}`);
  const s = new TestSigner();
  mkdirSync(SECRETS_DIR, { recursive: true });
  writeFileSync(SANDBOX_SIGNER_FILE, Buffer.from(s.secret).toString("hex") + "\n", { mode: 0o600 });
  console.log(`  new sandbox signer key written to ${SANDBOX_SIGNER_FILE} (outside the repo)`);
  return s;
}

/** Shared judge sandbox: own weekend_bell on a mock verifier, official USDC + faucet, 3 synthetic replay markets open ~29 days. */
async function cmdSandbox(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { days: { type: "string", default: "29" }, rounds: { type: "string", default: "1" } } });
  console.log(`*** ${SYNTHETIC_BANNER}: shared sandbox ***`);
  const official = readDeployments();
  const admin = keypair("wb-admin");
  const signer = sandboxSigner(true);
  const mv = checkedWasm(join(CONTRACT_DIR, "..", "mock-verifier", "dist"));
  const wbw = checkedWasm(join(CONTRACT_DIR, "dist"));
  const verifier = await deployWasm(admin, mv.wasm, mv.hash, "mock verifier", [xdr.ScVal.scvBytes(signer.publicKey)]);
  console.log(`  mock verifier ${verifier}`);
  const contractId = await deployWasm(admin, wbw.wasm, wbw.hash, "weekend_bell", [sv.addr(admin.publicKey()), sv.addr(official.token.contractId), sv.addr(verifier)]);
  console.log(`  weekend_bell (sandbox) ${contractId}`);
  const base = {
    ...official, contractId, wasmHash: wbw.hash.toString("hex"), pythVerifier: verifier, deployedAt: new Date().toISOString(),
    oracle: "synthetic", oracleNote: `${SYNTHETIC_BANNER}. Shared judge sandbox: fake round prices signed by a sandbox test key, checked by a mock verifier.`,
    markets: [] as any[],
  };
  delete (base as any).deployTx; delete (base as any).uploadTx;
  setDeploymentsFiles(join(ROOT, "deployments", "sandbox.json"), join(ROOT, "web", "public", "deployments.sandbox.json"));
  writeDeployments(base as any);
  const wb = new WeekendBell(contractId);
  for (const m of SANDBOX_MARKETS) {
    const r = await wb.setFeed(admin, m.symbol, m.feedId);
    console.log(`  set_feed ${m.symbol} -> ${m.feedId} tx ${r.hash}`);
  }
  const sched = lastCompletedWeekend();
  const minutes = Number(values.days) * 24 * 60;
  const plan: any[] = [];
  for (const m of SANDBOX_MARKETS) {
    const rec = (kind: string, ts: bigint, dollars: number): PythRecord => ({
      symbol: m.symbol, feed_id: m.feedId, kind, timestamp_us: Number(ts), channel: "fixed_rate@200ms", properties: [],
      parsed: { synthetic: true }, payload_hex: syntheticMessage(signer, ts, dollars, "regular", m.feedId),
    });
    const fx = fixtureFromRecords(`${m.symbol}_${sched.openDate}`, rec("reference", sched.refTsUs, m.ref), rec("open", sched.openTsUs, m.open));
    const id = await replayFixture(fx, { minutes, b: 100, fee: 100, rounds: Number(values.rounds), bots: true, settle: false, hindsight: false });
    const mk = await wb.getMarket(id);
    base.markets.push({ id, symbol: m.symbol, feedId: m.feedId, refPrice: m.ref, refTsUs: String(sched.refTsUs), openTsUs: String(sched.openTsUs), closeTs: String(mk.close_ts) });
    plan.push({ id, symbol: m.symbol, feedId: m.feedId, openTsUs: String(sched.openTsUs), open: m.open });
    writeDeployments(base as any);
  }
  writeFileSync(SANDBOX_PLAN_FILE, JSON.stringify({ contractId, markets: plan }, null, 2));
  console.log(`\nsandbox ready: ${contractId}; markets ${base.markets.map((x) => `#${x.id} ${x.symbol}`).join(", ")}; trading until ${new Date(Number(base.markets[0].closeTs) * 1000).toISOString()}`);
  console.log(`wrote deployments/sandbox.json + web/public/deployments.sandbox.json; private outcomes in ${SANDBOX_PLAN_FILE}`);
}

/** Settle the sandbox markets (after their close) with synthetic open messages signed by the sandbox key. */
async function cmdSandboxSettle(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { wait: { type: "boolean" } } });
  console.log(`*** ${SYNTHETIC_BANNER}: sandbox settlement ***`);
  selectDeployment("sandbox");
  const signer = sandboxSigner();
  const plan = JSON.parse(readFileSync(SANDBOX_PLAN_FILE, "utf8"));
  const wb = contract();
  if (plan.contractId !== wb.id) throw new Error(`plan is for ${plan.contractId}, sandbox.json has ${wb.id}`);
  for (const p of plan.markets) {
    const ts = BigInt(p.openTsUs);
    const rec: PythRecord = { symbol: p.symbol, feed_id: p.feedId, kind: "open", timestamp_us: Number(ts), channel: "fixed_rate@200ms",
      properties: [], parsed: { synthetic: true }, payload_hex: syntheticMessage(signer, ts, p.open, "regular", p.feedId) };
    try {
      await settleOne(wb, p.id, undefined, !!values.wait, rec);
      const r = await wb.withdrawFunder(keypair("wb-funder"), p.id);
      console.log(`  funder withdrew ${usdc(BigInt(r.value))} tx ${r.hash}`);
    } catch (e: any) { console.log(`  market ${p.id}: ${e.message}`); }
  }
}

const COMMANDS: Record<string, (argv: string[]) => Promise<unknown>> = {
  demo: cmdDemo, deploy: cmdDeploy, sandbox: cmdSandbox, "sandbox:settle": cmdSandboxSettle,
  "extend-ttl": cmdExtendTtl, withdraw: cmdWithdraw, "set-feeds": cmdSetFeeds, faucet: cmdFaucet, "fetch-pyth": cmdFetchPyth, "open-weekend": cmdOpenWeekend,
  settle: cmdSettle, replay: cmdReplay, bots: cmdBots, status: cmdStatus, claim: cmdClaim,
};

const [cmd, ...argvRest] = process.argv.slice(2);
const rest = [...argvRest];
const depIdx = rest.indexOf("--deployment");
let deployment = process.env.WB_DEPLOYMENT;
if (depIdx >= 0) { deployment = rest[depIdx + 1]; rest.splice(depIdx, 2); }
if (!deployment && cmd === "faucet" && existsSync(DEMO_KEYS_FILE) && !cliAvailable()) {
  console.log("(no Stellar CLI: using the demo deployment and keys from .demo/)");
  deployment = "demo";
}
if (deployment && cmd !== "demo") selectDeployment(deployment);
if (!cmd || !COMMANDS[cmd]) {
  console.log(`commands: ${Object.keys(COMMANDS).join(", ")}`);
  process.exit(cmd ? 1 : 0);
}
COMMANDS[cmd](rest).catch((e) => {
  console.error(`\nERROR: ${process.env.DEBUG ? e?.stack : e?.message ?? e}`);
  process.exit(1);
});
