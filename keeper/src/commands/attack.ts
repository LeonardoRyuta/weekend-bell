// `npm run demo:attack`: try to fake a weekend price on testnet and watch Weekend Guard bound the damage.
// Fresh friendbot accounts, synthetic prices signed by a local test key and checked by the MOCK verifier
// (the same pattern as demo:synthetic). Nothing here touches the live deployment or its accounts.
//
//   1. deploy test USDC, a test stock (wbSYN), the mock verifier, Weekend Bell, Weekend Guard and two lenders:
//      "naive" reads the raw forecast straight from Weekend Bell, "guarded" reads Weekend Guard.
//   2. Friday reference $100 (signed synthetic regular-session message) -> guard.refresh and a forecast market.
//   3. The attacker posts 10 wbSYN in both lenders, then buys the top range to push the forecast +20%.
//   4. refresh_mark step by step: the guard moves at most 3% per update, then refuses outside +-10%.
//   5. The attacker borrows the maximum from both lenders at each step; the naive lender pays out at +20%.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Asset, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import { CONTRACT_DIR, NETWORK_PASSPHRASE, ROOT } from "../config.ts";
import { priorBps } from "../prior.ts";
import { classicTx, errMsg, friendbot, invoke, simulateRaw, submitOp, sv, txLog, view } from "../soroban.ts";
import { SYNTHETIC_BANNER, SYNTHETIC_FEED_ID, SYNTHETIC_SYMBOL, TestSigner, syntheticMessage } from "../synthetic.ts";
import { WeekendBell } from "../wb.ts";
import { deployWasm, sleep, toBase, usdc } from "../util.ts";

const link = (kind: string, id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
const GUARD_DIR = join(ROOT, "contracts", "weekend-guard", "dist");
/** Weekend Guard's error codes (contracts/weekend-guard/src/errors.rs). */
const GUARD_ERRORS: Record<number, string> = {
  1: "UnknownAsset", 2: "BadPayload", 3: "WrongFeed", 4: "WrongSession", 5: "TooFewPublishers", 6: "NoPrice",
  7: "NotNewer", 8: "FutureTimestamp", 9: "NotWeekend", 10: "NoReference", 11: "TooSoon", 12: "MarkUnavailable", 13: "BadConfig",
};
const LENDER_ERRORS: Record<number, string> = { 1: "PriceUnavailable", 2: "ExceedsLtv", 3: "BadAmount", 4: "TooMuch" };
const code = (e: unknown) => Number(errMsg(e).match(/#(\d+)/)?.[1] ?? 0);
/** 7-decimal price -> "$103.00". */
const px = (p?: bigint | null) => (p === undefined || p === null ? "none" : `$${(Number(p) / 1e7).toFixed(2)}`);

/** A committed prebuilt wasm checked against its `.sha256` (one file of a dist folder). */
function wasmAt(path: string) {
  const wasm = readFileSync(path);
  const want = readFileSync(`${path}.sha256`, "utf8").trim().split(/\s+/)[0];
  const hash = createHash("sha256").update(wasm).digest();
  if (hash.toString("hex") !== want) throw new Error(`${path}: sha256 mismatch`);
  return { wasm, hash };
}

/** Soroban struct: an ScMap with symbol keys in sorted order. */
const struct = (fields: Record<string, xdr.ScVal>) => xdr.ScVal.scvMap(Object.keys(fields).sort()
  .map((k) => new xdr.ScMapEntry({ key: sv.sym(k), val: fields[k] })));
const variant = (name: string, ...v: xdr.ScVal[]) => xdr.ScVal.scvVec([sv.sym(name), ...v]);

export async function cmdAttack(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    push: { type: "string", default: "2000" },      // forecast push in bps
    interval: { type: "string", default: "60" },    // guard min_interval (live guard: 300 s)
    b: { type: "string", default: "1000" },         // market depth (USDC)
  } });
  const pushBps = Number(values.push), interval = Number(values.interval), b = Number(values.b);
  const t0 = Date.now();
  const step = (m: string) => console.log(`\n[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
  console.log(`\n${"!".repeat(78)}\n!!  ${`${SYNTHETIC_BANNER}: prices are fake, signed by a local test key and`.padEnd(72)}!!\n!!  ${"checked by a MOCK verifier. Testnet only; fresh throwaway accounts.".padEnd(72)}!!\n${"!".repeat(78)}`);

  // ---- 1. accounts, tokens, contracts ----
  step("funding 3 fresh accounts with friendbot (admin, attacker, spare XLM for fees)");
  const admin = Keypair.random(), attacker = Keypair.random(), spare = Keypair.random();
  await Promise.all([admin, attacker, spare].map((k) => friendbot(k.publicKey())));
  // testnet rent is expensive: merge the spare account's XLM into the admin (deployer)
  await classicTx(spare, [Operation.accountMerge({ destination: admin.publicKey() })], "merge spare XLM");

  const usdcAsset = new Asset("USDC", admin.publicKey()), stock = new Asset("wbSYN", admin.publicKey());
  const usdcSac = usdcAsset.contractId(NETWORK_PASSPHRASE), stockSac = stock.contractId(NETWORK_PASSPHRASE);
  step("test USDC and a test stock wbSYN (classic assets issued by the admin) and their Stellar Asset Contracts");
  await submitOp(Operation.createStellarAssetContract({ asset: usdcAsset }), admin, "deploy USDC SAC");
  await submitOp(Operation.createStellarAssetContract({ asset: stock }), admin, "deploy wbSYN SAC");
  await classicTx(attacker, [Operation.changeTrust({ asset: usdcAsset }), Operation.changeTrust({ asset: stock })], "attacker trustlines");
  await classicTx(admin, [
    Operation.payment({ destination: attacker.publicKey(), asset: usdcAsset, amount: "20000" }),
    Operation.payment({ destination: attacker.publicKey(), asset: stock, amount: "20" }),
  ], "fund attacker");
  console.log(`  USDC ${usdcSac}\n  wbSYN ${stockSac}\n  attacker ${attacker.publicKey()}: 20,000 USDC and 20 wbSYN`);

  const signer = new TestSigner();
  step("deploying the MOCK verifier (trusts only this run's local test signer)");
  const mv = wasmAt(join(ROOT, "contracts", "mock-verifier", "dist", "wb_mock_verifier.wasm"));
  const verifier = (await deployWasm(admin, mv.wasm, mv.hash, "mock verifier", [xdr.ScVal.scvBytes(signer.publicKey)])).contractId;

  step(`deploying Weekend Bell (the forecast market) and a ${SYNTHETIC_SYMBOL} feed`);
  const wbw = wasmAt(join(CONTRACT_DIR, "dist", "weekend_bell.wasm"));
  const wbId = (await deployWasm(admin, wbw.wasm, wbw.hash, "weekend_bell", [sv.addr(admin.publicKey()), sv.addr(usdcSac), sv.addr(verifier)])).contractId;
  const wb = new WeekendBell(wbId);
  await wb.setFeed(admin, SYNTHETIC_SYMBOL, SYNTHETIC_FEED_ID);
  await invoke(wbId, "map_asset", [sv.addr(stockSac), sv.sym(SYNTHETIC_SYMBOL)], admin); // so the naive lender can read it by token

  step(`deploying Weekend Guard: 3% per update, updates >= ${interval} s apart${interval === 300 ? "" : " (live guard: 300 s)"}, +-10% band, Refuse`);
  const config = struct({
    max_age: sv.u64(30), mark_max_age: sv.u64(3_600), ref_max_age: sv.u64(4 * 86_400),
    band_bps: sv.u32(1_000), policy: variant("Refuse"), max_move_bps: sv.u32(300), min_interval: sv.u64(interval),
    // demo window: Friday 00:00 to Monday 23:59:59 UTC, the widest the guard allows (live: Friday 20:00 to Monday 14:30 UTC)
    fri_close: sv.u64(0), mon_open: sv.u64(86_399), min_publishers: sv.u32(3), resolution: sv.u32(300),
  });
  const gw = wasmAt(join(GUARD_DIR, "wb_weekend_guard.wasm"));
  const guard = (await deployWasm(admin, gw.wasm, gw.hash, "weekend guard", [sv.addr(admin.publicKey()), sv.addr(verifier), sv.addr(wbId), config])).contractId;
  await invoke(guard, "set_asset", [sv.addr(stockSac), struct({ feed_id: sv.u32(SYNTHETIC_FEED_ID), mark_asset: variant("Other", sv.sym(SYNTHETIC_SYMBOL)) })], admin);

  step("deploying two lenders (75% LTV): one reads the raw forecast, one reads Weekend Guard; 100,000 USDC each");
  const lw = wasmAt(join(GUARD_DIR, "wb_weekend_lender.wasm"));
  const lender = async (oracle: string, label: string) =>
    (await deployWasm(admin, lw.wasm, lw.hash, label, [sv.addr(oracle), sv.addr(stockSac), sv.addr(usdcSac), sv.u32(7_500)])).contractId;
  const naive = await lender(wbId, "naive lender"), guarded = await lender(guard, "guarded lender");
  for (const [l, n] of [[naive, "naive"], [guarded, "guarded"]]) {
    await invoke(usdcSac, "mint", [sv.addr(l), sv.i128(toBase(100_000))], admin);
    txLog[txLog.length - 1].label = `fund ${n} lender`;
  }

  // ---- 2. the Friday reference ----
  const nowUs = BigInt(Date.now()) * 1000n, refTs = nowUs - (nowUs % 200_000n);
  const ref = syntheticMessage(signer, refTs, 100, "regular");
  step("Friday reference $100.00 (synthetic signed message) -> guard.refresh and a forecast market");
  await invoke(guard, "refresh", [sv.bytes(ref)], admin);
  const refreshedAt = Date.now();
  const edges = [-2000, -600, -400, -250, -150, -50, 50, 150, 250, 400, 600, 2000]; // wide outer ranges, so +20% is reachable
  const closeTs = BigInt(Math.floor(Date.now() / 1000) + 2 * 3600);
  const cr = await wb.createMarket({
    funder: admin, admin, symbol: SYNTHETIC_SYMBOL, feedId: SYNTHETIC_FEED_ID, refPayloadHex: ref, refTsUs: refTs,
    openTsUs: (closeTs + 3600n) * 1_000_000n, closeTs, b: toBase(b), feeBps: 100, edges, prior: priorBps(0, 150, edges), replay: false,
  });
  const id = Number(cr.value);
  console.log(`  market ${id}, depth b = ${b} USDC, forecast ${px((await wb.lastprice(SYNTHETIC_SYMBOL))?.price)}`);

  // ---- 3. collateral ----
  step("attacker deposits 10 wbSYN (worth $1,000 at Friday's price) in each lender");
  for (const [l, n] of [[naive, "naive"], [guarded, "guarded"]]) {
    await invoke(l, "deposit", [sv.addr(attacker.publicKey()), sv.i128(toBase(10))], attacker);
    txLog[txLog.length - 1].label = `deposit ${n} lender`;
  }

  const available = async (l: string) => {
    const a = await view<bigint | null>(l, "available", sv.addr(attacker.publicKey()));
    return a === null || a === undefined ? undefined : BigInt(a);
  };
  const quote = async () => {
    const [v, p] = await view<[unknown, { price: bigint } | null]>(guard, "quote", variant("Stellar", sv.addr(stockSac)));
    return { verdict: Array.isArray(v) ? String(v[0]) : String(v), price: p?.price };
  };
  const borrowMax = async (l: string, label: string) => {
    const a = await available(l);
    if (a === undefined) {
      try { await simulateRaw(l, "borrow", [sv.addr(attacker.publicKey()), sv.i128(1n)], attacker.publicKey()); }
      catch (e) { return `borrow refused (${LENDER_ERRORS[code(e)] ?? errMsg(e).slice(0, 60)})`; }
      return "no price";
    }
    if (a < toBase(1)) return `borrows nothing more (limit reached)`;
    const r = await invoke(l, "borrow", [sv.addr(attacker.publicKey()), sv.i128(a)], attacker);
    txLog[txLog.length - 1].label = `borrow ${label}`;
    return `borrows ${usdc(a)} USDC (tx ${r.hash.slice(0, 10)}…)`;
  };
  const debt = async (l: string) => BigInt((await view<{ debt: bigint }>(l, "position", sv.addr(attacker.publicKey()))).debt);

  // ---- 4. the push ----
  const mc = await view<{ bucket: number; shares: bigint; cost: bigint; mark_after: bigint }>(wbId, "mark_cost", sv.u32(id), sv.i32(pushBps));
  step(`attacker buys the top range to push the forecast ${pushBps > 0 ? "+" : ""}${pushBps / 100}%: ${usdc(BigInt(mc.cost))} USDC with fee`);
  const shares = Array<bigint>(edges.length + 1).fill(0n);
  shares[Number(mc.bucket)] = BigInt(mc.shares);
  const buy = await wb.buy(attacker, id, shares, (BigInt(mc.cost) * 101n) / 100n + 1n);
  txLog[txLog.length - 1].label = "attacker push (buy)";
  const raw = (await wb.lastprice(SYNTHETIC_SYMBOL))?.price;
  console.log(`  tx ${buy.hash}\n  raw forecast now ${px(raw)} (Weekend Bell lastprice)`);
  console.log(`  naive lender (raw forecast): ${await borrowMax(naive, "naive lender")}`);

  // ---- 5. the guard, step by step ----
  const wait = refreshedAt + 36_000 - Date.now();
  if (wait > 0) { step(`waiting ${Math.ceil(wait / 1000)} s for the Friday price to age out (max_age 30 s), so the guard serves the weekend path`); await sleep(wait); }
  const window = await view<bigint | null>(guard, "weekend_window");
  const rows: string[] = [];
  if (window === null || window === undefined) {
    const q = await quote();
    step(`the guard's weekend window is closed today (it can only open between Friday 00:00 and Monday 23:59 UTC)`);
    console.log(`  guard verdict ${q.verdict}: the guarded lender ${await borrowMax(guarded, "guarded lender")}`);
    console.log("  Outside the weekend the guard serves only a fresh regular-session price, so the push changes nothing.");
    console.log("  Run again between Friday and Monday (UTC) to see the capped steps and the band refusal.");
  } else {
    for (let k = 1; k <= 8; k++) {
      let note: string;
      try {
        const r = await invoke<{ price: bigint }>(guard, "refresh_mark", [sv.addr(stockSac)], admin);
        txLog[txLog.length - 1].label = `refresh_mark ${k}`;
        note = `snapshot ${px(r.value?.price)} (tx ${r.hash.slice(0, 10)}…)`;
      } catch (e) { note = `refresh_mark failed: ${GUARD_ERRORS[code(e)] ?? errMsg(e).slice(0, 80)}`; }
      if (k === 1) {
        try { await simulateRaw(guard, "refresh_mark", [sv.addr(stockSac)], admin.publicKey()); note += "; an immediate second update: accepted (unexpected)"; }
        catch (e) { note += `; an immediate second update: ${GUARD_ERRORS[code(e)] ?? "refused"}`; }
      }
      const q = await quote();
      const b2 = await borrowMax(guarded, `guarded lender ${k}`);
      const line = `step ${k}: raw ${px(raw)} -> guard ${q.verdict} ${px(q.price)}; ${note}; guarded lender ${b2}`;
      console.log(`  ${line}`); rows.push(line);
      if (q.verdict === "Diverged") break;
      process.stdout.write(`  (next update in ${interval} s)\r`);
      await sleep((interval + 6) * 1000);
    }
  }

  // ---- summary ----
  const dn = await debt(naive), dg = await debt(guarded);
  step("done");
  console.log(`
  The attacker paid ${usdc(BigInt(mc.cost))} USDC to push the forecast from $100.00 to ${px(raw)}.
  Collateral: 10 wbSYN, worth $1,000 at the last real price. At 75% LTV the honest limit is 750 USDC.
    naive lender (raw forecast)   lent ${usdc(dn)} USDC
    guarded lender (Weekend Guard) lent ${usdc(dg)} USDC (at most 75% x 110% = 825 USDC, whatever the push)

  contracts
    Weekend Bell   ${link("contract", wbId)}
    Weekend Guard  ${link("contract", guard)}
    naive lender   ${link("contract", naive)}
    guarded lender ${link("contract", guarded)}
    mock verifier  ${link("contract", verifier)}  (MOCK: synthetic prices)
  transactions`);
  for (const t of txLog) console.log(`    ${t.label.padEnd(26)} ${link("tx", t.hash)}`);
  console.log(`\n  ${SYNTHETIC_BANNER}. Total ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
}
