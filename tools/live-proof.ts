// npm run proof:live: two proofs on the LIVE weekend deployment, from fresh throwaway accounts (never the runner's).
//
//   1. Borrow: a fresh borrower posts 1 test wbTSLA in the live Blend pool (oracle: Weekend Guard v2.1) and borrows
//      up to the limit priced from the guard's weekend mark; $1 more is refused by Blend (simulation). The same limit
//      priced from the Friday (here: Thursday, Christmas) reference is printed next to it.
//   2. Capped push: a fresh trader buys the top range of the live TSLA market right after the runner's refresh_mark,
//      holds it through the next refresh (so the 5-minute average sees it), then sells the same shares back. The
//      guard may move at most max_move_bps (3%) per refresh: the stored mark shows raw vs capped, and Blend's limit
//      follows the capped mark, not the pushed forecast. The next refresh after the sell steps back down.
//
// Weekend only (the guard's window). Needs the wb-stocks identity (issuer of test wbTSLA) in the local stellar CLI.
// No Pyth calls. Env: PROOF_BORROWER + PROOF_BORROWED (reuse a borrower, skip step 1), PROOF_MARKET, PROOF_PUSH_BPS,
// PROOF_OUT (default ../research/live-proof.json, outside the repo; it lists every hash).
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { classicTx, errMsg, friendbot, invoke, sv, txLog, view } from "../keeper/src/soroban.ts";
import { WeekendBell } from "../keeper/src/wb.ts";
import { sleep } from "../keeper/src/util.ts";
import { BLEND_ERRORS, BORROW, SUPPLY_COLLATERAL, big, codeOf, link, simulateRequests, submitRequests, variant } from "./blend.ts";

const BELL = "CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D";
const GUARD = "CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5"; // Weekend Guard v2.1, oracle of the pool
const POOL = "CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ";
const WBTSLA = "CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG";
const USDC = "CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS";
const FAUCET = "CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM";
const USDC_LINE = new Asset("USDC", "GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU");
const TSLA_LINE = new Asset("wbTSLA", "GBP6PEVCLJNYFILQYELNXPSFC3PQJBWYIHXOGZL23YQCZKW4OU7AQNMW");
const C_FACTOR = 5_000_000n, L_FACTOR = 9_500_000n, SCALE = 10_000_000n, ONE = 10_000_000n;
const MARKET = Number(process.env.PROOF_MARKET ?? 2); // live weekend 2: #2 TSLA
const PUSH_BPS = Number(process.env.PROOF_PUSH_BPS ?? 600);

const usd = (p: bigint) => `$${(Number(p) / 1e7).toFixed(2)}`;
const limitOf = (price: bigint) => price * C_FACTOR / SCALE * L_FACTOR / SCALE; // Blend: 1 token x c_factor x l_factor
const iso = (s: bigint | number) => new Date(Number(s) * 1000).toISOString().slice(11, 19) + " UTC";
const out: Record<string, unknown> = { at: new Date().toISOString(), market: MARKET };
const log = (m: string) => console.log(m);
const tx = (label: string, hash: string) => { log(`  ${label}: ${link("tx", hash)}`); (out.txs as [string, string][]).push([label, hash]); };
out.txs = [];

type Snap = { price: bigint; raw: bigint; timestamp: bigint; source_ts: bigint; window: bigint };
const snap = async () => { const s = await view<Snap | null>(GUARD, "mark_snapshot", sv.addr(WBTSLA)); return s ? { ...s, price: big(s.price), raw: big(s.raw), timestamp: big(s.timestamp) } : null; };
const served = async () => { const p = await view<{ price: bigint; timestamp: bigint } | null>(GUARD, "lastprice", variant("Stellar", sv.addr(WBTSLA))); return p ? big(p.price) : null; };
const forecast = async (wb: WeekendBell) => (await wb.lastprice("TSLA"))?.price ?? null;

async function waitRefresh(after: bigint, label: string, maxS = 960) {
  log(`  waiting for the runner's next refresh_mark (${label}) ...`);
  const t0 = Date.now();
  while ((Date.now() - t0) / 1000 < maxS) {
    const s = await snap();
    if (s && s.timestamp > after) return s;
    await sleep(5_000);
  }
  throw new Error(`no refresh_mark within ${maxS} s`);
}

async function main() {
  const wb = new WeekendBell(BELL);
  const cfg = await view<{ max_move_bps: number; band_bps: number; min_interval: bigint }>(GUARD, "config");
  const ref = await view<{ price: bigint; publish_time?: bigint } | null>(GUARD, "pyth_price", sv.addr(WBTSLA));
  if (!ref) throw new Error("guard has no reference price");
  const refPrice = big(ref.price);
  const s0 = await snap();
  const lp0 = await served();
  if (!s0 || lp0 === null) throw new Error("guard serves no weekend mark now (outside the window, or no market)");
  log(`live guard ${GUARD.slice(0, 8)}…  max move ${cfg.max_move_bps} bps per refresh, band ${cfg.band_bps} bps, every ${cfg.min_interval} s`);
  log(`  reference (Pyth, last regular close) ${usd(refPrice)}; weekend mark ${usd(s0.price)} (5-min avg ${usd(s0.raw)}) at ${iso(s0.timestamp)}; served ${usd(lp0)}`);
  out.reference = usd(refPrice); out.markBefore = usd(lp0);

  // ---- 1. borrow at the weekend mark ----
  let borrowerG = process.env.PROOF_BORROWER ?? "", at = process.env.PROOF_BORROWED ? BigInt(Math.round(Number(process.env.PROOF_BORROWED) * 1e7)) : 0n;
  if (!borrowerG) {
  log("\n1. borrow priced from the weekend mark (fresh borrower)");
  const stocks = Keypair.fromSecret(execFileSync(process.env.STELLAR_CLI ?? "stellar", ["keys", "show", "wb-stocks"]).toString().trim());
  const borrower = Keypair.random();
  await friendbot(borrower.publicKey());
  await classicTx(borrower, [Operation.changeTrust({ asset: USDC_LINE }), Operation.changeTrust({ asset: TSLA_LINE })], "borrower trustlines");
  tx("borrower trustlines (USDC, wbTSLA)", txLog[txLog.length - 1].hash);
  const mint = await invoke(WBTSLA, "mint", [sv.addr(borrower.publicKey()), sv.i128(ONE)], stocks);
  tx("mint 1 test wbTSLA to the borrower", mint.hash);
  const lpNow = (await served())!;
  const limW = limitOf(lpNow), limF = limitOf(refPrice);
  at = limW / ONE * ONE - ONE; // whole dollars, $1 under the limit
  log(`  Blend limit for 1 wbTSLA: weekend mark ${usd(lpNow)} x 50% x 95% = ${usd(limW)}  (Friday-close pricing: ${usd(refPrice)} -> ${usd(limF)})`);
  const b = await submitRequests(borrower, POOL, [[WBTSLA, ONE, SUPPLY_COLLATERAL], [USDC, at, BORROW]]);
  tx(`supply 1 wbTSLA + borrow ${usd(at)} USDC`, b.hash);
  const over = await simulateRequests(borrower.publicKey(), POOL, [[USDC, limW - at + ONE, BORROW]]);
  log(`  borrow ${usd(limW - at + ONE)} more (past the limit): ${over}`);
  Object.assign(out, { borrower: borrower.publicKey(), weekendMark: usd(lpNow), weekendLimit: usd(limW), fridayLimit: usd(limF), borrowed: usd(at), overLimit: over });
  borrowerG = borrower.publicKey();
  } else log(`\n1. borrow: skipped, reusing borrower ${borrowerG} (debt ${usd(at)})`);

  // ---- 2. capped push ----
  log(`\n2. capped push: buy +${PUSH_BPS / 100}% on market #${MARKET}, hold through one refresh, sell back (fresh trader)`);
  const trader = Keypair.random();
  await friendbot(trader.publicKey());
  await classicTx(trader, [Operation.changeTrust({ asset: USDC_LINE })], "trader trustline");
  tx("trader trustline (USDC)", txLog[txLog.length - 1].hash);
  const drip = await invoke<bigint>(FAUCET, "drip", [sv.addr(trader.publicKey())], trader);
  tx(`faucet drip ${usd(big(drip.value))} test USDC`, drip.hash);
  const bal = big(await view(USDC, "balance", sv.addr(trader.publicKey())));
  let push = PUSH_BPS, mc: { bucket: number; shares: bigint; cost: bigint } | undefined;
  for (; push >= 100; push -= 100) {
    try { mc = await view(BELL, "mark_cost", sv.u32(MARKET), sv.i32(push)); } catch (e) { log(`  mark_cost +${push} bps: ${errMsg(e).slice(0, 60)}`); continue; }
    if (big(mc!.cost) * 101n / 100n <= bal) break;
    log(`  +${push / 100}% costs ${usd(big(mc!.cost))}, more than the ${usd(bal)} drip`);
    mc = undefined;
  }
  if (!mc) throw new Error("no affordable push");
  const m = await wb.getMarket(MARKET);
  const shares = Array<bigint>(m.edges_bps.length + 1).fill(0n);
  shares[Number(mc.bucket)] = big(mc.shares);

  // The runner ticks at :x0:40 and :x5:40 and refreshes a mark that moved (at most every 300 s). Buy ~70 s after a
  // tick, so the next tick's 5-minute average holds the push for most of its period.
  const sFresh = (await snap())!;
  const phase = () => ((Math.floor(Date.now() / 1000) - 40) % 300 + 300) % 300;
  while (phase() < 70 || phase() > 100) await sleep(2_000);
  const markPre = (await served())!;
  const fPre = await forecast(wb);
  const buy = await wb.buy(trader, MARKET, shares, big(mc.cost) * 101n / 100n + 1n);
  const fPushed = await forecast(wb);
  tx(`push: buy the top range for ${usd(big(buy.value))} (forecast ${fPre ? usd(fPre) : "?"} -> ${fPushed ? usd(fPushed) : "?"})`, buy.hash);
  const sPushed = await waitRefresh(sFresh.timestamp, "the one that sees the push");
  const markPushed = (await served())!;
  const movePct = (a: bigint, b: bigint) => `${((Number(a) / Number(b) - 1) * 100).toFixed(2)}%`;
  log(`  guard at ${iso(sPushed.timestamp)}: 5-min average ${usd(sPushed.raw)} (${movePct(sPushed.raw, markPre)} vs the last mark), stored ${usd(sPushed.price)} (${movePct(sPushed.price, markPre)}): capped at ${cfg.max_move_bps / 100}%`);
  const limPushed = limitOf(markPushed), limRaw = limitOf(fPushed ?? sPushed.raw);
  const extraOk = limPushed - at - ONE; // $1 cushion for accrued interest
  const extraRaw = limRaw - at;
  log(`  Blend now lends against ${usd(markPushed)}: limit ${usd(limPushed)}. Priced from the pushed forecast it would be ${usd(limRaw)}.`);
  const simOk = extraOk > 0n ? await simulateRequests(borrowerG, POOL, [[USDC, extraOk, BORROW]]) : "n/a";
  const simRaw = await simulateRequests(borrowerG, POOL, [[USDC, extraRaw, BORROW]]);
  log(`  borrower asks ${usd(extraOk)} more (within the capped limit): ${simOk}`);
  log(`  borrower asks ${usd(extraRaw)} more (the pushed-forecast limit): ${simRaw}`);
  const ret = await wb.quoteSell(MARKET, shares);
  const sell = await wb.sell(trader, MARKET, shares, ret * 99n / 100n);
  const fAfter = await forecast(wb);
  tx(`sell the same shares back for ${usd(big(sell.value))} (forecast -> ${fAfter ? usd(fAfter) : "?"})`, sell.hash);
  const sBack = await waitRefresh(sPushed.timestamp, "after the sell");
  log(`  guard at ${iso(sBack.timestamp)}: 5-min average ${usd(sBack.raw)}, stored ${usd(sBack.price)}`);
  Object.assign(out, {
    trader: trader.publicKey(), pushBps: push, paid: usd(big(buy.value)), returned: usd(big(sell.value)),
    forecastBefore: fPre && usd(fPre), forecastPushed: fPushed && usd(fPushed), forecastAfter: fAfter && usd(fAfter),
    markBeforePush: usd(markPre), refreshPushed: { at: iso(sPushed.timestamp), twap: usd(sPushed.raw), stored: usd(sPushed.price) },
    refreshAfterSell: { at: iso(sBack.timestamp), twap: usd(sBack.raw), stored: usd(sBack.price) },
    limitCapped: usd(limPushed), limitIfRaw: usd(limRaw), simWithinCap: simOk, simAtRaw: simRaw,
  });
}

main().catch((e) => { out.error = errMsg(e); console.error(`\nstopped: ${errMsg(e)} ${BLEND_ERRORS[codeOf(e)] ?? ""}`); process.exitCode = 1; })
  .finally(() => { writeFileSync(process.env.PROOF_OUT ?? "../research/live-proof.json", JSON.stringify(out, null, 1)); });
