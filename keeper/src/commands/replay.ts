// Replays of past weekends: a replay=true market from a signed reference, bots, then settlement with the signed open.
import { parseArgs } from "node:util";
import { keypair } from "../config.ts";
import { Fixture, PythRecord, decodeSigned, loadFixture } from "../pyth.ts";
import { priorForSymbol } from "../prior.ts";
import { errMsg } from "../soroban.ts";
import { fmtUs } from "../time.ts";
import { bucketCount, bucketOf } from "../wb.ts";
import { contract, toBase, usdc, waitForLedgerTime } from "../util.ts";
import { botTrades } from "./bots.ts";
import { claimAll, settleOne } from "./weekend.ts";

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
export async function replayFixture(fx: Fixture, o: ReplayOpts) {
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
    const shares = Array<bigint>(bucketCount(m)).fill(0n);
    shares[expected] = toBase(20);
    const q = await wb.quoteBuy(id, shares);
    const t = await wb.buy(keypair("wb-alice"), id, shares, (q * 102n) / 100n + 1n);
    console.log(`  wb-alice (demo hindsight trade) bought 20.0000@${expected} for ${usdc(t.value)} tx ${t.hash}`);
  }
  if (!o.settle) return id;
  await waitForLedgerTime(closeTs);
  console.log("");
  const rejects = o.rejects ?? (fx.premarket ? [{ label: "pre-market 09:29:59.800 message", hex: fx.premarket.payload_hex }] : []);
  for (const r of rejects) {
    try { await wb.settle(keypair("wb-admin"), id, r.hex); console.log(`  !! ${r.label} was ACCEPTED (unexpected)`); }
    catch (e) { console.log(`  ${r.label}: rejected as expected (${errMsg(e)})`); }
  }
  await settleOne(wb, id, { openRec: fx.open });
  await claimAll(wb, id);
  return id;
}

export async function cmdReplay(argv: string[]) {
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
