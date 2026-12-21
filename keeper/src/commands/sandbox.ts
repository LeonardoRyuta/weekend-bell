// Rolling judge sandbox. SYNTHETIC ORACLE: not Pyth data.
//
// Its own weekend_bell (admin = funder = the sandbox identity wb-sbx-admin) on the mock verifier, trading the
// official test USDC. `sandbox:cycle` runs every 30 minutes (GitHub Actions, .github/workflows/sandbox-keeper.yml):
// it settles due markets with a synthetic signed open, withdraws the funder's leftover, and opens the next
// SYNTH_A/B/C markets, so anyone can buy, watch the market settle and claim within the hour.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Keypair, Operation } from "@stellar/stellar-sdk";
import {
  CONTRACT_DIR, DEFAULT_EDGES_BPS, Deployments, RollingSchedule, ROOT, TOKEN_CODE, V3_EDGES_BPS, address, identityExists, generateIdentity,
  keypair, readDeployments, registerKeypair, setDeploymentsFiles, writeDeployments,
} from "../config.ts";
import { PythRecord } from "../pyth.ts";
import { priorBps } from "../prior.ts";
import {
  accountExists, classicBalance, classicTx, ensureTrustline, errMsg, friendbot, invoke, latestLedgerCloseTime, sv, txLog, xlmBalance,
} from "../soroban.ts";
import { SYNTHETIC_BANNER, TestSigner, syntheticMessage } from "../synthetic.ts";
import {
  CLOSE_BEFORE_OPEN_S, CYCLE_S, GAP_SD_BPS, MIN_TRADING_S, ROLLING_SYMBOLS, ROUND_S, RUN_DELAY_S, derivedSeed, plansAt, priceAt, slotOf,
} from "../rolling.ts";
import { Market, WeekendBell, bucketLabels } from "../wb.ts";
import { checkedWasm, deployWasm, tokenAsset, toBase, usdc } from "../util.ts";
import { BotSpec, beliefTrade } from "./bots.ts";
import { extendContracts } from "./ttl.ts";
import { rng } from "../strategy.ts";

export const SBX_ADMIN = "wb-sbx-admin";

/** Written to deployments.sandbox.json for the web app (times in seconds, slots at :00 and :30 UTC). */
export const ROLLING_SCHEDULE: RollingSchedule = {
  cron: "0,30 * * * *",
  driver: "GitHub Actions: .github/workflows/sandbox-runner.yml (self-relaying, no PC)",
  cycleSecs: CYCLE_S, roundSecs: ROUND_S, closeBeforeOpenSecs: CLOSE_BEFORE_OPEN_S,
  minTradingSecs: MIN_TRADING_S, runDelaySecs: RUN_DELAY_S,
  note: "A new round per symbol starts every 30 minutes (at :00 and :30 UTC) and lasts 60 minutes: trading closes 5 minutes before its open, and it opens and settles at the slot 60 minutes after it started (the keeper settles within about a minute of the slot). Two rounds per symbol overlap, so one is always open for trading.",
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
    edges: { type: "string", default: "v2" }, fund: { type: "string", default: "20000" }, verifier: { type: "string" },
    "wasm-dir": { type: "string" },
  } });
  console.log(`*** ${SYNTHETIC_BANNER}: rolling sandbox deploy ***`);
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
  for (const s of ROLLING_SYMBOLS) {
    const r = await wb.setFeed(admin, s.symbol, s.feedId);
    console.log(`  set_feed ${s.symbol} -> ${s.feedId} tx ${r.hash}`);
  }
  const edgesBps = values.edges === "v3" ? V3_EDGES_BPS : DEFAULT_EDGES_BPS;
  const d: Deployments = {
    network: official.network, rpcUrl: official.rpcUrl, horizonUrl: official.horizonUrl, networkPassphrase: official.networkPassphrase,
    token: official.token, faucet: official.faucet,
    contractId, wasmHash: w.hash.toString("hex"), deployTx: hash, pythVerifier: verifier,
    admin: admin.publicKey(), funder: admin.publicKey(), deployedAt: new Date().toISOString(),
    oracle: "synthetic",
    oracleNote: `${SYNTHETIC_BANNER}. Rolling practice sandbox: a new market every 30 minutes on made-up prices, signed by a sandbox test key and checked by a mock verifier.`,
    rolling: true,
    schedule: ROLLING_SCHEDULE,
    edgesBps,
    symbols: ROLLING_SYMBOLS.map((s) => ({ symbol: s.symbol, feedId: s.feedId })),
    bots: SANDBOX_BOTS.map((b) => ({
      address: address(b.wallet), label: `Sandbox bot (${b.wallet.replace(/^wb-sbx-/, "")})`,
      strategy: `noise trader: small random trades on new sandbox markets, max $${b.budget}`,
    })),
  };
  useSandboxFiles();
  writeDeployments(d);
  console.log(`wrote deployments/sandbox.json + web/public/deployments.sandbox.json (${values.edges} edges, ${edgesBps.length + 1} buckets)`);
}

// ------------------------------------------------------------------ sandbox:cycle
interface CycleReport { settled: string[]; withdrawn: string[]; created: string[]; claimed: string[]; trades: string[]; errors: string[] }

export async function cmdSandboxCycle(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    "no-create": { type: "boolean" }, "no-bots": { type: "boolean" }, "dry-run": { type: "boolean" },
    contract: { type: "string" },
  } });
  useSandboxFiles();
  // --contract: wind down an earlier sandbox contract (settle + withdraw, nothing new) after a redeploy
  const d = { ...readDeployments(), ...(values.contract ? { contractId: values.contract } : {}) };
  if (values.contract) values["no-create"] = true;
  if (!d.rolling) throw new Error("deployments/sandbox.json is not a rolling sandbox; run sandbox:deploy first");
  const admin = keypair(SBX_ADMIN);
  if (admin.publicKey() !== d.admin) throw new Error(`${SBX_ADMIN} is ${admin.publicKey()}, sandbox admin is ${d.admin}`);
  const signer = sandboxSigner();
  registerSandboxBots();
  const wb = new WeekendBell(d.contractId);
  const edges = d.edgesBps ?? DEFAULT_EDGES_BPS;
  const rep: CycleReport = { settled: [], withdrawn: [], created: [], claimed: [], trades: [], errors: [] };
  const fail = (what: string, e: unknown) => { const m = `${what}: ${errMsg(e)}`; console.log(`  ! ${m}`); rep.errors.push(m); };
  const sym = (s: string) => ROLLING_SYMBOLS.find((x) => x.symbol === s);
  console.log(`*** ${SYNTHETIC_BANNER}: rolling sandbox cycle ${new Date().toISOString()} contract ${d.contractId} ***`);

  // 0. gas and float
  await housekeeping(admin, d, values["dry-run"], fail);

  // 1. settle markets whose open has passed, 2. withdraw the funder's leftover, 3. bots claim
  const now = await latestLedgerCloseTime();
  const count = await wb.marketCount();
  const recent: Market[] = [];
  for (let i = Math.max(0, count - SCAN_WINDOW); i < count; i++) recent.push(await wb.getMarket(i));
  for (const m of recent) {
    const s = sym(m.symbol);
    if (m.status === "Open" && now >= Number(m.close_ts) && now * 1_000_000 >= Number(m.open_ts_us) && s) {
      const price = priceAt(signer.secret, s.symbol, s.start, slotOf(Number(m.open_ts_us / 1_000_000n)));
      if (values["dry-run"]) { console.log(`  would settle #${m.id} ${m.symbol}`); continue; }
      try {
        const r = await wb.settle(admin, m.id, signed(signer, s.symbol, s.feedId, "open", m.open_ts_us, price).payload_hex);
        const after = await wb.getMarket(m.id);
        console.log(`  settled #${m.id} ${m.symbol} open $${price.toFixed(2)} -> bucket ${r.value} (${bucketLabels(after.edges_bps)[Number(r.value)]}) tx ${r.hash}`);
        rep.settled.push(`#${m.id} ${m.symbol} ${r.hash}`);
        Object.assign(m, after);
      } catch (e) { fail(`settle #${m.id}`, e); }
    }
    if (m.status !== "Open" && m.funder === admin.publicKey() && !values["dry-run"]) {
      const w = await wb.withdrawable(admin.publicKey(), m.id);
      if (w > 0n) {
        try {
          const r = await wb.withdrawFunder(admin, m.id);
          console.log(`  withdrew ${usdc(r.value)} from #${m.id} tx ${r.hash}`);
          rep.withdrawn.push(`#${m.id} ${usdc(r.value)} ${r.hash}`);
        } catch (e) { fail(`withdraw #${m.id}`, e); }
      }
    }
    if (m.status === "Settled" && !values["no-bots"] && !values["dry-run"]) {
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

  // 4. open the next rounds (idempotent: one per symbol per open slot; generations overlap by design)
  if (!values["no-create"]) {
    const nowS = Math.max(now, Math.floor(Date.now() / 1000));
    const float = Number((await classicBalance(admin.publicKey(), tokenAsset(d)).catch(() => undefined)) ?? 0);
    console.log(`funder float ${float.toFixed(0)} ${TOKEN_CODE}`);
    if (float < 2 * LOW_USDC) console.log(`  funder float below ${2 * LOW_USDC}: not creating rounds this run`);
    else for (const plan of plansAt(nowS)) {
      console.log(`round: trading until ${new Date(Number(plan.closeTs) * 1000).toISOString()}, opens and settles ${new Date(Number(plan.openTsUs / 1000n)).toISOString()}`);
      for (const s of ROLLING_SYMBOLS) {
        if (recent.some((m) => m.symbol === s.symbol && m.open_ts_us === plan.openTsUs)) { console.log(`  ${s.symbol}: exists`); continue; }
        const refPrice = priceAt(signer.secret, s.symbol, s.start, plan.refSlot);
        if (values["dry-run"]) { console.log(`  would create ${s.symbol} ref $${refPrice.toFixed(2)}`); continue; }
        try {
          const r = await wb.createMarket({
            funder: admin, admin, symbol: s.symbol, feedId: s.feedId,
            refPayloadHex: signed(signer, s.symbol, s.feedId, "reference", plan.refTsUs, refPrice).payload_hex,
            refTsUs: plan.refTsUs, openTsUs: plan.openTsUs, closeTs: plan.closeTs, b: toBase(B_TOKENS), feeBps: FEE_BPS,
            edges, prior: priorBps(0, GAP_SD_BPS, edges), replay: ROUND_IS_REPLAY,
          });
          console.log(`  created #${r.value} ${s.symbol} ref $${refPrice.toFixed(2)} tx ${r.hash}`);
          rep.created.push(`#${r.value} ${s.symbol} ${r.hash}`);
          if (!values["no-bots"]) {
            const m = await wb.getMarket(Number(r.value));
            const rand = rng(Number(plan.openTsUs / 1_000_000n) + s.feedId);
            for (const b of SANDBOX_BOTS) {
              if (rand() < 0.35) continue; // not every bot trades every round
              try { const h = await beliefTrade(wb, m, b, rand); if (h) rep.trades.push(`#${m.id} ${b.wallet} ${h}`); }
              catch (e) { fail(`bot ${b.wallet} #${m.id}`, e); }
            }
          }
        } catch (e) { fail(`create ${s.symbol}`, e); }
      }
    }
  }

  // SEP-40 marks the sandbox publishes (non-replay rounds feed lastprice)
  for (const s of ROLLING_SYMBOLS) {
    const lp = await wb.lastprice(s.symbol).catch(() => undefined);
    const shown = lp ? `$${(Number(lp.price) / 1e7).toFixed(2)} @ ${new Date(Number(lp.timestamp) * 1000).toISOString()}` : "None";
    console.log(`  lastprice(${s.symbol}) = ${shown}`);
  }

  // 5. keep the sandbox contracts alive (only when an entry has < 30 days left)
  if (!values["dry-run"]) {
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
    `### Rolling sandbox cycle (${SYNTHETIC_BANNER})`, "",
    `- settled: ${rep.settled.length}`, ...rep.settled.map((x) => `  - ${x}`),
    `- withdrawn: ${rep.withdrawn.length}`, ...rep.withdrawn.map((x) => `  - ${x}`),
    `- created: ${rep.created.length}`, ...rep.created.map((x) => `  - ${x}`),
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
