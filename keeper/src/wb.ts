// Typed wrappers around the weekend_bell contract (signatures per contracts/weekend-bell/INTERFACE.md).
import { Keypair, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { DEFAULT_EDGES_BPS } from "./config.ts";
import { invoke, sv, view, simulateRaw, TxResult } from "./soroban.ts";

export interface Market {
  id: number; symbol: string; feed_id: number; funder: string;
  ref_ts_us: bigint; ref_price: bigint; exponent: number;
  open_ts_us: bigint; close_ts: bigint; b: bigint; fee_bps: number;
  edges_bps: number[]; prior_bps: number[]; shares: bigint[];
  collateral: bigint; fees: bigint; deposit: bigint;
  status: string; open_price: bigint; winning: number;
  replay: boolean; created_at: bigint; last_trade_ts: bigint;
}

/** The contract's Market as scValToNative decodes it (an XDR map keyed by field name). */
type RawMarket = Record<string, unknown>;

const big = (v: unknown) => BigInt(v as bigint | number | string);
const num = (v: unknown) => Number(v);
const list = (v: unknown) => (Array.isArray(v) ? v : []) as unknown[];

/** Enum variants decode as ["Open"] (a vec with the variant symbol), older SDKs gave { Open: ... } or "Open". */
function statusName(s: unknown): string {
  if (Array.isArray(s)) return String(s[0]);
  if (s && typeof s === "object") return Object.keys(s)[0];
  return String(s);
}

export function normMarket(m: RawMarket): Market {
  return {
    id: num(m.id), symbol: String(m.symbol), feed_id: num(m.feed_id), funder: String(m.funder),
    ref_ts_us: big(m.ref_ts_us), ref_price: big(m.ref_price), exponent: num(m.exponent),
    open_ts_us: big(m.open_ts_us), close_ts: big(m.close_ts), b: big(m.b), fee_bps: num(m.fee_bps),
    edges_bps: list(m.edges_bps).map(num), prior_bps: list(m.prior_bps).map(num), shares: list(m.shares).map(big),
    collateral: big(m.collateral), fees: big(m.fees), deposit: big(m.deposit),
    status: statusName(m.status), open_price: big(m.open_price), winning: num(m.winning),
    replay: Boolean(m.replay), created_at: big(m.created_at ?? 0), last_trade_ts: big(m.last_trade_ts ?? 0),
  };
}

/** Number of outcome buckets of a market (v2: 11, v3 sandbox: 12). */
export const bucketCount = (m: Pick<Market, "edges_bps">) => m.edges_bps.length + 1;

export interface CreateParams {
  funder: Keypair; symbol: string; feedId: number; refPayloadHex: string; refTsUs: bigint;
  openTsUs: bigint; closeTs: bigint; b: bigint; feeBps: number; edges?: number[]; prior: number[];
  /** v2: admin must co-authorize create_market */
  admin: Keypair;
  /** v2: replay (demo of a past weekend) markets may close after their open and never feed lastprice */
  replay: boolean;
  minPublishers?: number;
}

function createArgs(p: CreateParams) {
  return [
    sv.addr(p.funder.publicKey()), sv.sym(p.symbol), sv.u32(p.feedId), sv.bytes(p.refPayloadHex),
    sv.u64(p.refTsUs), sv.u64(p.openTsUs), sv.u64(p.closeTs), sv.i128(p.b), sv.u32(p.feeBps),
    sv.vecI32(p.edges ?? DEFAULT_EDGES_BPS), sv.vecU32(p.prior), sv.bool(p.replay), sv.optU32(p.minPublishers),
  ];
}

export class WeekendBell {
  constructor(public id: string) {}

  createMarket(p: CreateParams): Promise<TxResult<number>> {
    return invoke<number>(this.id, "create_market", createArgs(p), p.funder, [p.admin]);
  }
  setFeed(admin: Keypair, symbol: string, feedId: number) {
    return invoke<void>(this.id, "set_feed", [sv.sym(symbol), sv.u32(feedId)], admin);
  }
  setVerifier(admin: Keypair, pyth: string) {
    return invoke<void>(this.id, "set_verifier", [sv.addr(pyth)], admin);
  }
  /** Simulation only (runs the real Pyth verifier on testnet), nothing is submitted. */
  async simulateCreate(p: CreateParams) {
    const sim = await simulateRaw(this.id, "create_market", createArgs(p), p.funder.publicKey());
    return { minResourceFee: sim.minResourceFee };
  }
  /** Simulates a call as `source` (auth is recorded, not checked) and returns its value. */
  async simulateValue<T>(method: string, args: Parameters<typeof simulateRaw>[2], source: string): Promise<T> {
    const sim = await simulateRaw(this.id, method, args, source);
    const rv = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    return (rv ? scValToNative(rv) : undefined) as T;
  }
  buy(user: Keypair, id: number, shares: bigint[], maxCost: bigint) {
    return invoke<bigint>(this.id, "buy", [sv.addr(user.publicKey()), sv.u32(id), sv.vecI128(shares), sv.i128(maxCost)], user);
  }
  sell(user: Keypair, id: number, shares: bigint[], minReturn: bigint) {
    return invoke<bigint>(this.id, "sell", [sv.addr(user.publicKey()), sv.u32(id), sv.vecI128(shares), sv.i128(minReturn)], user);
  }
  settle(signer: Keypair, id: number, openPayloadHex: string) {
    return invoke<number>(this.id, "settle", [sv.u32(id), sv.bytes(openPayloadHex)], signer);
  }
  /**
   * v3 stale-primary fallback: settle_late(market_id, stale_open_payload, fallback_payload). The 09:30:00.000
   * message must prove staleness and the fallback must be the fresh message at exactly open + 5 minutes;
   * the contract checks both, so the keeper cannot pick a convenient price.
   */
  settleLate(signer: Keypair, id: number, primaryPayloadHex: string, fallbackPayloadHex: string) {
    return invoke<number>(this.id, "settle_late", SETTLE_LATE_ARGS(id, primaryPayloadHex, fallbackPayloadHex), signer);
  }
  claim(user: Keypair, id: number) {
    return invoke<bigint>(this.id, "claim", [sv.addr(user.publicKey()), sv.u32(id)], user);
  }
  refund(user: Keypair, id: number) {
    return invoke<bigint>(this.id, "refund", [sv.addr(user.publicKey()), sv.u32(id)], user);
  }
  voidMarket(signer: Keypair, id: number) {
    return invoke<void>(this.id, "void_market", [sv.u32(id)], signer);
  }
  withdrawFunder(funder: Keypair, id: number) {
    return invoke<bigint>(this.id, "withdraw_funder", [sv.u32(id)], funder);
  }
  /** What withdraw_funder would pay right now (0 if nothing new), without submitting. */
  async withdrawable(funder: string, id: number): Promise<bigint> {
    try { return BigInt(await this.simulateValue<bigint>("withdraw_funder", [sv.u32(id)], funder)); }
    catch { return 0n; }
  }

  async getMarket(id: number): Promise<Market> { return normMarket(await view<RawMarket>(this.id, "get_market", sv.u32(id))); }
  async marketCount(): Promise<number> { return Number(await view(this.id, "market_count")); }
  async odds(id: number): Promise<bigint[]> { return (await view<unknown[]>(this.id, "odds", sv.u32(id))).map(big); }
  async quoteBuy(id: number, shares: bigint[]): Promise<bigint> { return big(await view(this.id, "quote_buy", sv.u32(id), sv.vecI128(shares))); }
  async quoteSell(id: number, shares: bigint[]): Promise<bigint> { return big(await view(this.id, "quote_sell", sv.u32(id), sv.vecI128(shares))); }
  async position(id: number, user: string): Promise<bigint[]> { return (await view<unknown[]>(this.id, "position", sv.u32(id), sv.addr(user))).map(big); }
  /** SEP-40 lastprice(Asset::Other(symbol)): the live weekend mark (v3: or the last settled open), or undefined. */
  async lastprice(symbol: string): Promise<{ price: bigint; timestamp: bigint } | undefined> {
    const asset = xdr.ScVal.scvVec([sv.sym("Other"), sv.sym(symbol)]);
    const r = await view<{ price: bigint; timestamp: bigint } | null | undefined>(this.id, "lastprice", asset);
    return r ? { price: big(r.price), timestamp: big(r.timestamp) } : undefined;
  }
  /** SEP-40 prices(Asset::Other(symbol), n): the newest n marks (contract history keeps 32), newest first. */
  async prices(symbol: string, n = 32): Promise<{ price: bigint; timestamp: bigint }[]> {
    const asset = xdr.ScVal.scvVec([sv.sym("Other"), sv.sym(symbol)]);
    const r = await view<{ price: bigint; timestamp: bigint }[] | null | undefined>(this.id, "prices", asset, sv.u32(n));
    return (r ?? []).map((p) => ({ price: big(p.price), timestamp: big(p.timestamp) }));
  }
  /** SEP-40 price(Asset::Other(symbol), ts): the newest mark at or before `ts` (unix s), or undefined. */
  async priceAt(symbol: string, ts: bigint): Promise<{ price: bigint; timestamp: bigint } | undefined> {
    const asset = xdr.ScVal.scvVec([sv.sym("Other"), sv.sym(symbol)]);
    const r = await view<{ price: bigint; timestamp: bigint } | null | undefined>(this.id, "price", asset, sv.u64(ts));
    return r ? { price: big(r.price), timestamp: big(r.timestamp) } : undefined;
  }
  async impliedOpen(id: number): Promise<bigint> { return big(await view(this.id, "implied_open", sv.u32(id))); }
}

/** v3 settle_late(market_id, open_payload, fallback_payload). Kept in one place so a signature change is a one-line edit. */
export const SETTLE_LATE_ARGS = (id: number, primaryHex: string, fallbackHex: string) =>
  [sv.u32(id), sv.bytes(primaryHex), sv.bytes(fallbackHex)];

/** Bucket labels for an edge list. */
export function bucketLabels(edges: number[]): string[] {
  const pct = (b: number) => `${b > 0 ? "+" : ""}${(b / 100).toFixed(1)}%`;
  return [`<${pct(edges[0])}`, ...edges.slice(1).map((e, i) => `${pct(edges[i])}..${pct(e)}`), `>=${pct(edges[edges.length - 1])}`];
}

/** Winning bucket for a gap in bps (mirror of the contract rule, used for sanity checks). */
export function bucketOf(refPrice: bigint, openPrice: bigint, edges: number[]): number {
  const num = (openPrice - refPrice) * 10000n;
  let gap = num / refPrice;
  if (num % refPrice !== 0n && (num < 0n) !== (refPrice < 0n)) gap -= 1n; // floor
  let k = 0;
  while (k < edges.length && gap >= BigInt(edges[k])) k++;
  return k;
}
