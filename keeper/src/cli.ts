// Weekend Bell keeper CLI. Usage: npm run <command> -- [args]
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Address, Asset, Operation } from "@stellar/stellar-sdk";
import {
  BOTS, CONTRACT_DIR, Deployments, IDENTITIES, NETWORK, NETWORK_PASSPHRASE,
  ONE, PYTH_VERIFIER_TESTNET, DEPLOYMENTS_FILE, WEB_DEPLOYMENTS_FILE, RPC_URL, HORIZON_URL, TOKEN_CODE, address, generateIdentity, identityExists,
  identityForAddress, keypair, readDeployments, readDeploymentsPartial, writeDeployments, ROOT,
} from "./config.ts";
import {
  describe, fetchLatest, fetchPriceAt, fetchReference, findArchived, isRegularWithPrice, loadFixture,
  saveLive, decodeSigned, feedIdOf, PythRecord,
} from "./pyth.ts";
import { priorForSymbol } from "./prior.ts";
import {
  accountExists, classicBalance, classicTx, contractExists, ensureTrustline, friendbot,
  latestLedgerCloseTime, submitOp, sv, ContractCallError,
} from "./soroban.ts";
import { currentWeekend, fmtUs, parseTsArg, scheduleFromRefDate, nyDate, fmtNy } from "./time.ts";
import { WeekendBell, bucketLabels, bucketOf, Market } from "./wb.ts";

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
  };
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
  // INTERFACE.md deviation 1: the contract no longer checks close <= open; live markets must
  if (!values["dry-run"] && !values["close-in"] && closeTs * 1_000_000n > openTsUs) {
    throw new Error(`close_ts ${closeTs} is after open_ts_us ${openTsUs}; refusing (use --close-in for a demo market)`);
  }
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

async function settleOne(wb: WeekendBell, id: number, payloadFile?: string, wait = false) {
  const m = await wb.getMarket(id);
  if (m.status !== "Open") { console.log(`market ${id}: already ${m.status}`); return; }
  if (wait) await waitForLedgerTime(m.close_ts);
  const rec: PythRecord = payloadFile ? JSON.parse(readFileSync(payloadFile, "utf8")) : await openPayloadFor(m);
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
async function cmdReplay(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    minutes: { type: "string", default: "3" }, b: { type: "string", default: "100" }, fee: { type: "string", default: "100" },
    rounds: { type: "string", default: "2" }, "no-bots": { type: "boolean" }, "no-settle": { type: "boolean" },
  } });
  if (!positionals[0]) throw new Error("usage: replay <fixture-name e.g. TSLA_2026-12-14> [--minutes 3]");
  const fx = loadFixture(positionals[0]);
  const sym = fx.meta.symbol;
  const closeTs = BigInt(Math.floor(Date.now() / 1000) + Math.round(Number(values.minutes) * 60));
  const prior = priorForSymbol(sym);
  const px = (p: number) => (p * 10 ** fx.meta.exponent).toFixed(2);
  console.log(`replay ${fx.meta.name}: ref ${fmtUs(fx.meta.ref_ts_us)} $${px(fx.meta.ref_price)}, open ${fmtUs(fx.meta.open_ts_us)} $${px(fx.meta.open_price)} (gap ${fx.meta.gap_bps} bps)`);
  const wb = contract();
  const cr = await wb.createMarket({
    funder: keypair("wb-funder"), symbol: sym, feedId: fx.meta.feed_id, refPayloadHex: fx.reference.payload_hex,
    refTsUs: BigInt(fx.meta.ref_ts_us), openTsUs: BigInt(fx.meta.open_ts_us), closeTs, b: toBase(values.b),
    feeBps: Number(values.fee), prior: prior.bps,
  });
  const id = Number(cr.value);
  console.log(`created market ${id} tx ${cr.hash}; trading closes ${new Date(Number(closeTs) * 1000).toISOString()}`);
  if (!values["no-bots"]) await botTrades(wb, id, Number(values.rounds));
  const m = await wb.getMarket(id);
  const expected = bucketOf(m.ref_price, BigInt(fx.meta.open_price), m.edges_bps);
  console.log(`expected winning bucket ${expected}`);
  if (!values["no-bots"]) {
    // demo only: the outcome is known for an archived weekend, so make sure the claim path is exercised
    const shares = Array<bigint>(11).fill(0n);
    shares[expected] = toBase(20);
    const q = await wb.quoteBuy(id, shares);
    const t = await wb.buy(keypair("wb-alice"), id, shares, (q * 102n) / 100n + 1n);
    console.log(`  wb-alice (demo hindsight trade) bought 20.0000@${expected} for ${usdc(BigInt(t.value))} tx ${t.hash}`);
  }
  if (values["no-settle"]) return;
  await waitForLedgerTime(closeTs);
  console.log("");
  if (fx.premarket) {
    try { await wb.settle(keypair("wb-admin"), id, fx.premarket.payload_hex); console.log("  !! premarket payload was ACCEPTED (unexpected)"); }
    catch (e: any) { console.log(`  pre-market 09:29:59.800 payload rejected as expected: ${e.message}`); }
  }
  await settleOne(wb, id, undefined);
  await claimAll(wb, id);
}

// ------------------------------------------------------------------ main
const COMMANDS: Record<string, (argv: string[]) => Promise<unknown>> = {
  deploy: cmdDeploy, faucet: cmdFaucet, "fetch-pyth": cmdFetchPyth, "open-weekend": cmdOpenWeekend,
  settle: cmdSettle, replay: cmdReplay, bots: cmdBots, status: cmdStatus, claim: cmdClaim,
};

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || !COMMANDS[cmd]) {
  console.log(`commands: ${Object.keys(COMMANDS).join(", ")}`);
  process.exit(cmd ? 1 : 0);
}
COMMANDS[cmd](rest).catch((e) => {
  console.error(`\nERROR: ${process.env.DEBUG ? e?.stack : e?.message ?? e}`);
  process.exit(1);
});
