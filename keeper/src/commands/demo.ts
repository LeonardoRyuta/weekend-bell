// `npm run demo`: the whole lifecycle on testnet from a fresh clone (no Stellar CLI; Pyth key optional).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import {
  BOTS, CONTRACT_DIR, DEMO_DIR, HORIZON_URL, IDENTITIES, NETWORK, NETWORK_PASSPHRASE, ONE, PYTH_VERIFIER_TESTNET, ROOT,
  RPC_URL, TOKEN_CODE, readDeployments, registerKeypair, setDeploymentsFiles, writeDeployments,
} from "../config.ts";
import { Fixture, PythRecord, describe, fetchPriceAt, fetchReference, isRegularWithPrice } from "../pyth.ts";
import { classicTx, ensureTrustline, friendbot, invoke, sv, txLog } from "../soroban.ts";
import { SYNTHETIC_BANNER, SYNTHETIC_FEED_ID, SYNTHETIC_SYMBOL, TestSigner, syntheticMessage } from "../synthetic.ts";
import { fmtUs, lastCompletedWeekend } from "../time.ts";
import { WeekendBell, bucketLabels } from "../wb.ts";
import { checkedWasm, deployWasm } from "../util.ts";
import { ensureToken, setFeeds } from "./deploy.ts";
import { fixtureFromRecords, replayFixture } from "./replay.ts";

const link = (kind: string, id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
const BANNER_LINES = [SYNTHETIC_BANNER, "Prices are fake round numbers signed by a local test key and checked",
  "by a MOCK verifier. Set PYTH_API_KEY (free trial key from app.pyth.com)", "to run against real Pyth data and the real Pyth testnet verifier."];

/** The weekend to replay, as signed messages: live Pyth (with a key) or synthetic. */
async function demoFixture(live: boolean, symbol: string, step: (m: string) => void) {
  const sched = lastCompletedWeekend();
  let rejects: { label: string; hex: string }[] = [];
  if (live) {
    const sym = symbol.toUpperCase();
    step(`fetching signed ${sym} messages from Pyth for the weekend ${sched.refDate} -> ${sched.openDate}`);
    const { rec: ref, steppedBackMs } = await fetchReference(sym, sched.refTsUs);
    if (steppedBackMs) console.log(`  reference stepped back ${steppedBackMs} ms to the last regular-session message`);
    const open = await fetchPriceAt(sym, sched.openTsUs, "open");
    if (!open || !isRegularWithPrice(open)) throw new Error(`${sym}: no regular-session open message at ${fmtUs(sched.openTsUs)}`);
    const pre = await fetchPriceAt(sym, sched.openTsUs - 200_000n, "premarket");
    console.log(`  reference ${describe(ref)}\n  open      ${describe(open)}`);
    if (pre) rejects = [{ label: "pre-market 09:29:59.800 message (real Pyth)", hex: pre.payload_hex }];
    return { fx: fixtureFromRecords(`${sym}_${sched.openDate}`, ref, open, pre ?? undefined), rejects };
  }
  const signer = new TestSigner();
  step(`signing synthetic messages with a local test key (${signer.publicKey.toString("hex").slice(0, 16)}…), timestamps of the weekend ${sched.refDate} -> ${sched.openDate}`);
  const rec = (kind: string, ts: bigint, dollars: number): PythRecord => ({
    symbol: SYNTHETIC_SYMBOL, feed_id: SYNTHETIC_FEED_ID, kind, timestamp_us: Number(ts), channel: "fixed_rate@200ms",
    properties: [], parsed: { synthetic: true }, payload_hex: syntheticMessage(signer, ts, dollars, "regular"),
  });
  const open = rec("open", sched.openTsUs, 102.3);
  const fx: Fixture = fixtureFromRecords(`${SYNTHETIC_SYMBOL}_${sched.openDate}`, rec("reference", sched.refTsUs, 100.0), open);
  const tampered = Buffer.from(open.payload_hex, "hex");
  tampered[tampered.length - 40] ^= 0x01; // flip a bit inside the signed payload
  rejects = [
    { label: "pre-market message 200 ms before the open", hex: syntheticMessage(signer, sched.openTsUs - 200_000n, 102.1, "preMarket") },
    { label: "pre-market session AT the open timestamp", hex: syntheticMessage(signer, sched.openTsUs, 102.3, "preMarket") },
    { label: "open message with one flipped bit (bad signature)", hex: tampered.toString("hex") },
  ];
  console.log(`  reference $100.00 at ${fmtUs(sched.refTsUs)}\n  open      $102.30 at ${fmtUs(sched.openTsUs)} (+230 bps)`);
  return { fx, rejects, signer };
}

export async function cmdDemo(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    close: { type: "string", default: "75" }, rounds: { type: "string", default: "1" },
    synthetic: { type: "boolean" }, symbol: { type: "string", default: "TSLA" },
  } });
  const live = !!process.env.PYTH_API_KEY?.trim() && !values.synthetic;
  const t0 = Date.now();
  const tag = live ? "" : ` [${SYNTHETIC_BANNER}]`;
  const step = (m: string) => console.log(`\n[${((Date.now() - t0) / 1000).toFixed(0).padStart(3)}s] ${m}${tag}`);
  const banner = () => { if (!live) console.log(["", "!".repeat(78), ...BANNER_LINES.map((l) => `!!  ${l.padEnd(72)}!!`), "!".repeat(78)].join("\n")); };

  const wbWasm = checkedWasm(join(CONTRACT_DIR, "dist"));
  banner();
  step(`Weekend Bell demo on Stellar testnet, oracle: ${live ? "LIVE Pyth Pro (your key) + real Pyth Lazer verifier" : "synthetic"}; weekend_bell wasm sha256 ${wbWasm.hash.toString("hex").slice(0, 16)}… verified`);

  // 1. the weekend to replay: the most recent completed one
  const { fx, rejects, signer } = await demoFixture(live, values.symbol!, step);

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
    verifier = (await deployWasm(admin, mv.wasm, mv.hash, "mock verifier", [xdr.ScVal.scvBytes(signer!.publicKey)])).contractId;
    console.log(`  mock verifier ${verifier}`);
  }
  step(`uploading and deploying weekend_bell (pyth = ${live ? "real Pyth Lazer testnet verifier" : "mock verifier"})`);
  const { contractId } = await deployWasm(admin, wbWasm.wasm, wbWasm.hash, "weekend_bell", [sv.addr(admin.publicKey()), sv.addr(sac), sv.addr(verifier)]);
  writeDeployments({
    network: NETWORK, rpcUrl: RPC_URL, horizonUrl: HORIZON_URL, networkPassphrase: NETWORK_PASSPHRASE, contractId,
    wasmHash: wbWasm.hash.toString("hex"), token: { contractId: sac, code: TOKEN_CODE, issuer: admin.publicKey(), decimals: 7 },
    pythVerifier: verifier, admin: admin.publicKey(), funder: kps["wb-funder"].publicKey(), deployedAt: new Date().toISOString(),
    oracle: live ? "pyth" : "synthetic", ...(live ? {} : { oracleNote: SYNTHETIC_BANNER }),
  });
  console.log(`  contract ${contractId}`);
  step("deploying a USDC faucet for your browser wallet (1,000 USDC per drip) and minting it 1,000,000 demo USDC");
  const fw = checkedWasm(join(CONTRACT_DIR, "..", "faucet", "dist"));
  const { contractId: faucet } = await deployWasm(admin, fw.wasm, fw.hash, "faucet", [sv.addr(admin.publicKey()), sv.addr(sac)]);
  await invoke(sac, "mint", [sv.addr(faucet), sv.i128(1_000_000n * ONE)], admin);
  writeDeployments({ ...readDeployments(), faucet });
  console.log(`  faucet ${faucet}`);
  const wbc = new WeekendBell(contractId);
  if (live) await setFeeds(wbc, undefined, admin);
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
  faucet    ${link("contract", faucet)}
  transactions:`);
  for (const t of txLog) console.log(`   ${t.label.padEnd(22)} ${link("tx", t.hash)}`);
  console.log(`
  deployment written to .demo/deployment.json and web/public/deployments.demo.json
  (ephemeral testnet keys in .demo/keys.json). Total ${((Date.now() - t0) / 1000).toFixed(0)}s.

  Next:
   - open the web app with ?deployment=demo; get test USDC from its faucet button, or run
     npm run faucet -- <your G... address>     (uses .demo keys; add the USDC trustline first in Varial (formerly Freighter) or the web app's one-click setup)
   - re-run with --close 900 to trade in the browser before settlement (15 minutes of trading).`);
}
