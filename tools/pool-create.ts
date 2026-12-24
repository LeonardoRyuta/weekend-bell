// `npm run pool:create`: put Weekend Guard in front of a new Blend v2 pool, on Stellar testnet, in one command.
//
// With fresh friendbot accounts it creates itself, it deploys:
//   - test USDC, a test stock token wb<SYMBOL> and test BLND (classic assets of a fresh admin, with their SACs);
//   - a Weekend Guard v2.2 (contracts/weekend-guard/dist/wb_weekend_guard_v2_2.wasm) whose weekend mark source is
//     the live Weekend Bell v3 (read only), with the live guard's rules, closures and averaging copied from it, and
//     the real Pyth verifier; its Friday reference is a real signed Pyth message (see --reference);
//   - Blend v2 from Blend's own testnet Wasm (tools/blend.ts): comet LP, emitter, pool factory, backstop and a pool
//     whose oracle is that guard, with the stock as collateral at --ltv and test USDC to borrow;
// then supplies test USDC and prints the ids, a stellar.expert link per step, the guard's capacity and coc_quote,
// and copy-paste snippets for reading the price. It never writes to a live instance (Weekend Bell v3, Guard v1 and
// v2.1, the Blend pool CDSZ2MMA...): it only reads them. Testnet only, test tokens only.
//
// State (ids, tx hashes and the throwaway keys) goes to .demo/pool-create-<SYMBOL>.json (gitignored). A re-run
// skips the steps already done and refreshes the guard (a newer Pyth price; a weekend snapshot when one is due).
//
//   npm run pool:create                              TSLA, collateral factor 50%, cap sized to capacity
//   npm run pool:create -- --symbol QQQ --ltv 60 --cap 20 --supply 5000
//   npm run pool:create -- --dry                     reads the live sources and prints the plan; submits nothing
//   npm run pool:create -- --fresh                   start over with new accounts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Asset, FeeBumpTransaction, Keypair, Operation, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { DEMO_DIR, HORIZON_URL, NETWORK_PASSPHRASE, PYTH_VERIFIER_TESTNET, ROOT, hasPythKey } from "../keeper/src/config.ts";
import { fetchGuardUpdate } from "../keeper/src/guard.ts";
import { classicTx, errMsg, friendbot, invoke, server, simulateRaw, submitOp, sv, txLog, view } from "../keeper/src/soroban.ts";
import { deployWasm, toBase } from "../keeper/src/util.ts";
import {
  BORROW, GUARD_ERRORS, SUPPLY, SUPPLY_COLLATERAL, activatePool, big, codeOf, deployBlendStack, deployPool, label, link,
  lpBalance, reserveConfig, setReserve, simulateRequests, struct, submitRequests, variant, wasmAt,
} from "./blend.ts";
import {
  LIVE, LIVE_TOKENS, STEP_BPS, USAGE, assertNotLive, capacityFrom, chooseCap, parsePoolArgs, requiredFor, reserveFactors,
  securedFor, snippets, usd, type GuardConfig, type PoolOptions,
} from "./pool-config.ts";

interface State {
  network: "testnet"; symbol: string; createdAt: string;
  keys: { admin: string; lender: string }; // throwaway testnet secrets: this file is gitignored, never print them
  done: Record<string, unknown>;
  txs: { step: string; label: string; hash: string }[];
}

const statePath = (symbol: string) => join(DEMO_DIR, `pool-create-${symbol}.json`);

/** The newest Weekend Bell market that makes `symbol`'s forecast, as Guard v2.2's `coc::live_market` finds it. */
async function liveMarket(bell: string, symbol: string) {
  const n = await view<number>(bell, "market_count");
  for (let id = n - 1; id >= Math.max(0, n - 16); id--) {
    const m = await view<{ symbol: string; replay: boolean; b: bigint; status: string[]; close_ts: bigint }>(bell, "get_market", sv.u32(id));
    if (m.symbol !== symbol || m.replay || big(m.b) < 100_000_000n) continue;
    return m.status[0] === "Open" ? { id, b: big(m.b), closeTs: Number(m.close_ts) } : undefined;
  }
  return undefined;
}

/** Capital to move the forecast one step, the cheaper way (Weekend Bell `mark_cost`), and the capacity it backs. */
async function depth(bell: string, symbol: string, safetyBps: number) {
  const m = await liveMarket(bell, symbol);
  if (!m) return undefined;
  const cost = async (bps: number) => { try { return big((await view<{ cost: bigint }>(bell, "mark_cost", sv.u32(m.id), sv.i32(bps))).cost); } catch { return undefined; } };
  const [up, down] = [await cost(STEP_BPS), await cost(-STEP_BPS)];
  const c = up !== undefined && down !== undefined ? (up < down ? up : down) : up ?? down;
  return c === undefined ? undefined : { market: m, cost: c, capacity: capacityFrom(c, STEP_BPS, safetyBps) };
}

/**
 * The newest signed Pyth message the live Guard v2.1 accepted (`refresh`), read from that transaction on chain, plus
 * its hash. Pyth's terms allow submitting signed updates on chain through the Pyth contracts; the bytes go straight
 * into our guard's `refresh` (verified by Pyth's verifier contract) and are never printed or written to disk.
 */
async function relayedUpdate(): Promise<{ bytes: Buffer; from: string; at: string } | undefined> {
  const latest = (await server.getLatestLedger()).sequence;
  for (let end = latest; end > latest - 17_280 * 4; end -= 2_000) {
    const r = await server.getEvents({ startLedger: Math.max(1, end - 2_000), filters: [{ type: "contract", contractIds: [LIVE.guardV21] }], limit: 200 })
      .catch(() => undefined);
    const hashes = [...new Set((r?.events ?? []).filter((e) => e.ledger <= end && String(scValToNative(e.topic[1])) === "pyth")
      .map((e) => e.txHash))].reverse();
    for (const h of hashes) {
      const j = (await (await fetch(`${HORIZON_URL}/transactions/${h}`)).json()) as { envelope_xdr?: string; created_at?: string; successful?: boolean };
      if (!j.envelope_xdr || !j.successful) continue;
      let t = TransactionBuilder.fromXDR(j.envelope_xdr, NETWORK_PASSPHRASE);
      if (t instanceof FeeBumpTransaction) t = t.innerTransaction;
      const op = t.operations[0] as unknown as { func?: { invokeContract?: { functionName: unknown; args: xdr.ScVal[] } } };
      const ic = op.func?.invokeContract;
      if (!ic || String(ic.functionName) !== "refresh") continue;
      const v = scValToNative(ic.args[0]) as Uint8Array;
      return { bytes: Buffer.from(v), from: h, at: j.created_at ?? "" };
    }
  }
  return undefined;
}

/** A signed Pyth message for our guard: a fresh one with PYTH_API_KEY, else the newest the live guard accepted. */
async function referenceUpdate(o: PoolOptions) {
  const src = o.reference === "auto" ? (hasPythKey() ? "pyth" : "chain") : o.reference;
  if (src === "none") return undefined;
  if (src === "pyth") return { bytes: Buffer.from(await fetchGuardUpdate([o.feedId]), "hex"), from: "Pyth Pro latest_price (PYTH_API_KEY)", at: new Date().toISOString() };
  const r = await relayedUpdate();
  return r && { ...r, from: `the live Guard v2.1's refresh tx ${r.from}` };
}

const guardConfigScVal = (c: GuardConfig) => struct({
  max_age: sv.u64(c.max_age), mark_max_age: sv.u64(c.mark_max_age), ref_max_age: sv.u64(c.ref_max_age),
  band_bps: sv.u32(c.band_bps), policy: variant(Array.isArray(c.policy) ? String(c.policy[0]) : String(c.policy)),
  max_move_bps: sv.u32(c.max_move_bps), min_interval: sv.u64(c.min_interval), fri_close: sv.u64(c.fri_close),
  mon_open: sv.u64(c.mon_open), min_publishers: sv.u32(c.min_publishers), resolution: sv.u32(c.resolution),
});

export async function main(argv = process.argv.slice(2)) {
  let o: PoolOptions;
  try { o = parsePoolArgs(argv); } catch (e) { console.error(`${errMsg(e)}\n\n${USAGE}`); process.exitCode = 2; return; }
  const { stockC, usdcL, ltvBps } = reserveFactors(o.ltvPct);
  const safetyBps = Math.round(o.safety * 10_000);
  const t0 = Date.now();
  const say = (m: string) => console.log(`\n[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
  console.log(`pool:create  ${o.symbol}  collateral factor ${o.ltvPct}% (x USDC liability factor 95% = LTV ${(ltvBps / 100).toFixed(2)}%)  testnet${o.dry ? "  DRY RUN: nothing is submitted" : ""}`);

  // ---- read the live sources (read only) ----
  say(`reading the live sources (read only): Weekend Bell ${o.bell.slice(0, 8)}…, Guard v2.1 ${LIVE.guardV21.slice(0, 8)}…`);
  const liveCfg = await view<GuardConfig>(LIVE.guardV21, "config");
  const liveTwap = big(await view(LIVE.guardV21, "mark_twap"));
  const liveClosures = await view<{ start: bigint; end: bigint }[]>(LIVE.guardV21, "closures");
  const livePyth = await view<{ price: bigint; timestamp: bigint } | null>(LIVE.guardV21, "pyth_price", sv.addr(LIVE_TOKENS[o.symbol]));
  const d = await depth(o.bell, o.symbol, safetyBps);
  const fmtTs = (s: bigint | number) => new Date(Number(s) * 1000).toISOString().replace(".000Z", "Z");
  console.log(`  rules copied from Guard v2.1: 3% per ${liveCfg.min_interval} s, ±${liveCfg.band_bps / 100}% band (${JSON.stringify(liveCfg.policy)}), weekend snapshot served ≤ ${liveCfg.mark_max_age} s old, ${liveTwap} s average`);
  console.log(`  closures: ${liveClosures.map((c) => `${fmtTs(c.start)} → ${fmtTs(c.end)}`).join(", ") || "none"}`);
  console.log(`  latest Pyth ${o.symbol} on the live guard: ${usd(livePyth?.price)} at ${livePyth ? fmtTs(livePyth.timestamp) : "–"}`);
  console.log(d
    ? `  ${o.symbol} market ${d.market.id} on Weekend Bell: b = ${usd(d.market.b)}; one 3% step costs ${usd(d.cost)} of capital -> capacity ${usd(d.capacity)} at ${o.safety}x`
    : `  no open live ${o.symbol} market on Weekend Bell right now: capacity and coc_quote will read "none" until one opens`);

  if (o.dry) {
    const ref = await referenceUpdate(o).catch((e: unknown) => { console.log(`  reference: ${errMsg(e)}`); return undefined; });
    const sized = chooseCap(o.cap, d?.capacity, livePyth ? big(livePyth.price) : 0n, ltvBps);
    console.log(`  Friday reference: ${ref ? `a signed Pyth message from ${ref.from} (not printed)` : "none (the guard serves no stock price until a keeper calls refresh)"}`);
    console.log(`\n  plan (not submitted):
    1. friendbot: admin, lender, 2 spare accounts (merged into the admin for rent)
    2. classic assets USDC, wb${o.symbol}, BLND issued by the admin; their SACs; lender trustlines, ${o.supply} USDC + 10 wb${o.symbol}
    3. Weekend Guard v2.2: verifier ${PYTH_VERIFIER_TESTNET.slice(0, 8)}… (Pyth), mark source ${o.bell.slice(0, 8)}…, the rules above, mode Hold,
       set_asset(wb${o.symbol}, feed ${o.feedId}, Other(${o.symbol})), USDC fixed at $1, closures and ${liveTwap} s average copied
    4. guard.refresh(signed Pyth message)
    5. Blend v2: comet LP, emitter, pool factory, backstop (Blend's testnet Wasm hashes)
    6. pool "WB guard ${o.symbol}" with oracle = the guard; reserves wb${o.symbol} c_factor ${stockC / 1e5}% cap ${sized.cap} (${sized.why}), USDC l_factor ${usdcL / 1e5}%
    7. guard.set_coc(wb${o.symbol}): secured ${sized.cap} x price, LTV ${ltvBps} bps, safety ${safetyBps} bps
    8. lender supplies ${o.supply} USDC; read lastprice, quote, capacity, coc_quote; simulate a borrow at and over the limit`);
    return;
  }

  // ---- state ----
  mkdirSync(DEMO_DIR, { recursive: true });
  const file = statePath(o.symbol);
  const st: State = !o.fresh && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as State : {
    network: "testnet", symbol: o.symbol, createdAt: new Date().toISOString(),
    keys: { admin: Keypair.random().secret(), lender: Keypair.random().secret() }, done: {}, txs: [],
  };
  const save = () => writeFileSync(file, JSON.stringify(st, null, 2));
  save();
  const resumed = Object.keys(st.done).length > 0;
  if (resumed) console.log(`\n  resuming ${file} (created ${st.createdAt}); pass --fresh to start over`);
  const admin = Keypair.fromSecret(st.keys.admin), lender = Keypair.fromSecret(st.keys.lender);
  const A = admin.publicKey();
  /** Runs `fn` once per state file; prints and keeps the transactions it sent. */
  const once = async <T>(key: string, title: string, fn: () => Promise<T>): Promise<T> => {
    if (key in st.done) { console.log(`  (done earlier) ${title}`); return st.done[key] as T; }
    say(title);
    const from = txLog.length;
    const v = await fn();
    for (const t of txLog.slice(from)) {
      st.txs.push({ step: key, label: t.label, hash: t.hash });
      console.log(`    ${t.label.padEnd(46)} ${link("tx", t.hash)}`);
    }
    st.done[key] = v;
    save();
    return v;
  };

  // ---- 1. accounts ----
  await once("accounts", "fresh friendbot accounts: admin, lender, 2 spares merged into the admin (XLM for rent)", async () => {
    const spares = [Keypair.random(), Keypair.random()];
    await Promise.all([admin, lender, ...spares].map((k) => friendbot(k.publicKey())));
    for (const s of spares) await classicTx(s, [Operation.accountMerge({ destination: A })], "merge spare XLM into admin");
    console.log(`    admin  ${link("account", A)}\n    lender ${link("account", lender.publicKey())}`);
    return { admin: A, lender: lender.publicKey() };
  });

  // ---- 2. tokens ----
  const usdcAsset = new Asset("USDC", A), stockAsset = new Asset(`wb${o.symbol}`, A), blndAsset = new Asset("BLND", A);
  const [usdcSac, stockSac, blnd] = [usdcAsset, stockAsset, blndAsset].map((a) => a.contractId(NETWORK_PASSPHRASE));
  await once("tokens", `test USDC, test wb${o.symbol}, test BLND and their Stellar Asset Contracts; fund the lender`, async () => {
    for (const a of [usdcAsset, stockAsset, blndAsset]) {
      await submitOp(Operation.createStellarAssetContract({ asset: a }), admin, `deploy ${a.code} SAC`)
        .catch((e: unknown) => { if (!/exist/i.test(errMsg(e))) throw e; });
    }
    await classicTx(lender, [Operation.changeTrust({ asset: usdcAsset }), Operation.changeTrust({ asset: stockAsset })], "lender trustlines");
    await classicTx(admin, [
      Operation.payment({ destination: lender.publicKey(), asset: usdcAsset, amount: String(o.supply) }),
      Operation.payment({ destination: lender.publicKey(), asset: stockAsset, amount: "10" }),
    ], `fund lender: ${o.supply} USDC, 10 wb${o.symbol}`);
    console.log(`    USDC (test)    ${link("contract", usdcSac)}\n    wb${o.symbol} (test) ${link("contract", stockSac)}\n    BLND (test)    ${link("contract", blnd)}`);
    return { usdc: usdcSac, stock: stockSac, blnd };
  });

  // ---- 3. guard ----
  const guard = await once("guard", `Weekend Guard v2.2 (demo instance): Pyth verifier, mark source Weekend Bell ${o.bell.slice(0, 8)}… (read only)`, async () => {
    const gw = wasmAt(join(ROOT, "contracts", "weekend-guard", "dist", "wb_weekend_guard_v2_2.wasm"));
    const id = (await deployWasm(admin, gw.wasm, gw.hash, "weekend guard v2.2",
      [sv.addr(A), sv.addr(PYTH_VERIFIER_TESTNET), sv.addr(o.bell), guardConfigScVal(liveCfg)])).contractId;
    console.log(`    guard ${link("contract", id)} (code ${gw.hash.toString("hex").slice(0, 12)}…)`);
    return id;
  });
  assertNotLive(guard, "the new guard");
  await once("guardSetup", `guard setup: wb${o.symbol} -> feed ${o.feedId} and Other(${o.symbol}); USDC fixed at $1; mode Hold; ${liveTwap} s average; closures`, async () => {
    await invoke(guard, "set_asset", [sv.addr(stockSac), struct({ feed_id: sv.u32(o.feedId), mark_asset: variant("Other", sv.sym(o.symbol)) })], admin);
    label(`guard set_asset wb${o.symbol}`);
    await invoke(guard, "set_fixed_price", [sv.addr(usdcSac), sv.i128(10_000_000n)], admin);
    label("guard set_fixed_price USDC $1");
    await invoke(guard, "set_mode", [variant("Hold")], admin);
    label("guard set_mode Hold");
    await invoke(guard, "set_mark_twap", [sv.u64(liveTwap)], admin);
    label(`guard set_mark_twap ${liveTwap} s`);
    await invoke(guard, "set_closures", [xdr.ScVal.scvVec(liveClosures.map((c) => struct({ start: sv.u64(c.start), end: sv.u64(c.end) })))], admin);
    label(`guard set_closures (${liveClosures.length}, copied)`);
    return true;
  });

  // ---- 4. Friday reference (every run: a newer price if there is one) ----
  say("Friday reference: a signed Pyth message into guard.refresh (verified on chain by Pyth's verifier)");
  const ref = await referenceUpdate(o).catch((e: unknown) => { console.log(`  no reference: ${errMsg(e)}`); return undefined; });
  if (ref) {
    const from = txLog.length;
    try {
      await invoke(guard, "refresh", [sv.bytes(ref.bytes)], admin);
      label(`guard refresh (Pyth ${o.symbol})`);
      console.log(`  stored; message from ${ref.from} (bytes not printed)`);
    } catch (e) {
      const c = codeOf(e);
      console.log(`  not stored: Error(Contract, #${c}) ${GUARD_ERRORS[c] ?? errMsg(e).split("\n")[0].slice(0, 100)}${c === 7 ? " (the guard already holds this message or a newer one: fine on a re-run)" : ""}`);
    }
    for (const t of txLog.slice(from)) { st.txs.push({ step: "refresh", label: t.label, hash: t.hash }); console.log(`    ${t.label.padEnd(46)} ${link("tx", t.hash)}`); }
    save();
  } else console.log("  none: the guard serves no stock price until a keeper calls refresh (set PYTH_API_KEY, or --reference chain)");
  const pyth = await view<{ price: bigint; timestamp: bigint } | null>(guard, "pyth_price", sv.addr(stockSac));
  const refPrice = pyth ? big(pyth.price) : livePyth ? big(livePyth.price) : 0n;
  console.log(`  guard pyth_price(wb${o.symbol}): ${usd(pyth?.price)} at ${pyth ? fmtTs(pyth.timestamp) : "–"}`);

  // ---- 5. Blend ----
  const stack = await once("blend", "Blend v2 from Blend's own testnet Wasm: BLND:USDC comet LP, emitter, pool factory, backstop", async () => {
    const s = await deployBlendStack(admin, blnd, usdcSac);
    for (const [k, v] of Object.entries(s)) console.log(`    ${k.padEnd(8)} ${link("contract", v)}`);
    return s;
  });
  const sized = await once("cap", "supply cap of the stock reserve", async () => {
    const s = chooseCap(o.cap, d?.capacity, refPrice, ltvBps);
    console.log(`    ${s.cap} wb${o.symbol} (${s.why}): ${s.cap} x ${usd(refPrice)} x LTV ${(ltvBps / 100).toFixed(2)}% = ${usd(securedFor(s.cap, refPrice) * BigInt(ltvBps) / 10_000n)} of borrowing`);
    return s;
  });
  const pool = await once("pool", `Blend pool "WB guard ${o.symbol}" with the guard as its oracle; reserves; backstop; active`, async () => {
    const p = await deployPool(admin, stack.factory, `WB guard ${o.symbol}`, guard);
    await setReserve(admin, p, stockSac, reserveConfig(0, stockC, 7_000_000, toBase(sized.cap)), `wb${o.symbol} (c_factor ${o.ltvPct}%, cap ${sized.cap})`);
    await setReserve(admin, p, usdcSac, reserveConfig(1, 9_500_000, usdcL, 1n << 126n), "USDC (l_factor 95%)");
    await activatePool(admin, p, stack.backstop, await lpBalance(stack.comet, A), `WB guard ${o.symbol}`);
    console.log(`    pool ${link("contract", p)}`);
    return p;
  });
  assertNotLive(pool, "the new pool");

  // ---- 6. cost-of-corruption check ----
  const secured = securedFor(sized.cap, refPrice);
  await once("coc", `guard.set_coc(wb${o.symbol}): secured ${usd(secured)} (cap x price), LTV ${ltvBps} bps, safety ${safetyBps} bps`, async () => {
    if (secured <= 0n) { console.log("    skipped: no reference price to value the cap"); return false; }
    await invoke(guard, "set_coc", [sv.addr(stockSac), struct({ symbol: sv.sym(o.symbol), secured: sv.i128(secured), ltv_bps: sv.u32(ltvBps), safety_bps: sv.u32(safetyBps) })], admin);
    label("guard set_coc");
    return true;
  });

  // ---- 7. supply ----
  await once("supply", `lender supplies ${o.supply} test USDC to the pool`, async () => {
    await submitRequests(lender, pool, [[usdcSac, toBase(o.supply), SUPPLY]]);
    label(`lender supply ${o.supply} USDC`);
    return true;
  });

  // ---- 8. weekend snapshot, if one is due (inside the window or a closure) ----
  say("guard.refresh_mark: a weekend snapshot of the forecast (only inside the weekend window or a closure)");
  try {
    await simulateRaw(guard, "refresh_mark", [sv.addr(stockSac)], A);
    const from = txLog.length;
    const r = await invoke<{ price: bigint }>(guard, "refresh_mark", [sv.addr(stockSac)], admin);
    label("guard refresh_mark");
    console.log(`  stored ${usd(big(r.value.price))}`);
    for (const t of txLog.slice(from)) { st.txs.push({ step: "refresh_mark", label: t.label, hash: t.hash }); console.log(`    ${t.label.padEnd(46)} ${link("tx", t.hash)}`); }
    save();
  } catch (e) { const c = codeOf(e); console.log(`  not now: Error(Contract, #${c}) ${GUARD_ERRORS[c] ?? errMsg(e).split("\n")[0].slice(0, 80)}`); }

  // ---- 9. what the pool sees ----
  say("what the pool sees");
  const stockAsset_ = variant("Stellar", sv.addr(stockSac));
  const lp = await view<{ price: bigint; timestamp: bigint } | null>(guard, "lastprice", stockAsset_);
  const [verdict] = await view<[unknown, unknown]>(guard, "quote", stockAsset_);
  const cap = await view<bigint | null>(guard, "capacity", stockAsset_);
  type Q = { market_id: number; step_bps: number; cost: bigint; required: bigint; capacity: bigint; ok: boolean };
  const q = await view<Q | null>(guard, "coc_quote", sv.addr(stockSac));
  const v = Array.isArray(verdict) ? String(verdict[0]) : String(verdict);
  console.log(`  lastprice(Stellar(wb${o.symbol})) = ${lp ? `${usd(big(lp.price))} at ${fmtTs(lp.timestamp)}` : "None"}  (quote: ${v})`);
  console.log(`  capacity(wb${o.symbol}) = ${cap === null || cap === undefined ? "none (no open live market for the symbol, or no coc check)" : `${usd(big(cap))} of borrowing the forecast can back now`}`);
  console.log(q
    ? `  coc_quote: market ${q.market_id}; one ${q.step_bps / 100}% step costs ${usd(big(q.cost))} of capital; it could move ${usd(big(q.required))} of this pool's borrowing; ok = ${q.ok}`
    : "  coc_quote: none (no open live market for the symbol yet)");
  if (q && !q.ok) console.log(`  -> the guard holds the last good price at weekends instead of stepping: the pool is bigger than this depth backs`);
  if (q) console.log(`     (check: required = secured x LTV x 3% = ${usd(requiredFor(secured, ltvBps, q.step_bps, safetyBps))})`);
  if (lp) {
    const per = big(lp.price) * BigInt(stockC) / 10_000_000n * BigInt(usdcL) / 10_000_000n; // Blend's limit for 1 token
    const at = per / 10_000_000n * 10_000_000n - 10_000_000n, over = per + 10_000_000n;
    console.log(`  Blend borrow limit for 1 wb${o.symbol}: ${usd(lp.price)} x ${o.ltvPct}% x 95% = ${usd(per)}`);
    const req = (n: bigint): [string, bigint, number][] => [[stockSac, 10_000_000n, SUPPLY_COLLATERAL], [usdcSac, n, BORROW]];
    console.log(`    1 wb${o.symbol} collateral, borrow ${usd(at)}: ${await simulateRequests(lender.publicKey(), pool, req(at))}`);
    console.log(`    1 wb${o.symbol} collateral, borrow ${usd(over)}: ${await simulateRequests(lender.publicKey(), pool, req(over))}`);
  }

  // ---- summary ----
  const sn = snippets(guard, stockSac, o.symbol);
  console.log(`\n  ids
    Blend pool        ${pool}  ${link("contract", pool)}
    Weekend Guard     ${guard}  ${link("contract", guard)}   (oracle of the pool; v2.2 demo instance)
    wb${o.symbol} (test)${" ".repeat(Math.max(1, 9 - o.symbol.length))}${stockSac}
    USDC (test)       ${usdcSac}
    mark source       ${o.bell} (Weekend Bell, read only)
  read the price: CLI
${sn.cli}
  read the price: Soroban (Rust)
${sn.rust}
  read the price: TypeScript
${sn.ts}`);
  console.log("\n  transactions (checked on Horizon)");
  let bad = 0;
  for (const t of st.txs) {
    let s: string;
    try { const r = await fetch(`${HORIZON_URL}/transactions/${t.hash}`); s = r.ok ? ((await r.json()) as { successful: boolean }).successful ? "ok" : "FAILED" : `HTTP ${r.status}`; }
    catch (e) { s = errMsg(e).slice(0, 20); }
    if (s !== "ok") bad++;
    console.log(`    ${s.padEnd(4)} ${t.label.padEnd(46)} ${link("tx", t.hash)}`);
  }
  console.log(`  Horizon: ${st.txs.length - bad}/${st.txs.length} found and successful. State: ${file} (gitignored; holds throwaway testnet keys). ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
  Object.assign(st.done, { report: { lastprice: lp ? String(lp.price) : null, verdict: v, capacity: cap === null || cap === undefined ? null : String(cap), coc: q ? { ...q, cost: String(q.cost), required: String(q.required), capacity: String(q.capacity) } : null, at: new Date().toISOString() } });
  save();
  if (bad) process.exitCode = 1;
}

main().catch((e) => { console.error(errMsg(e)); process.exit(1); });
