// Typed wrappers around the weekend_bell contract (signatures per contracts/weekend-bell/INTERFACE.md / SPEC).
import { Keypair } from "@stellar/stellar-sdk";
import { DEFAULT_EDGES_BPS } from "./config.ts";
import { invoke, sv, view, simulateRaw, TxResult } from "./soroban.ts";

export interface Market {
  id: number; symbol: string; feed_id: number; funder: string;
  ref_ts_us: bigint; ref_price: bigint; exponent: number;
  open_ts_us: bigint; close_ts: bigint; b: bigint; fee_bps: number;
  edges_bps: number[]; prior_bps: number[]; shares: bigint[];
  collateral: bigint; fees: bigint; deposit: bigint;
  status: string; open_price: bigint; winning: number;
}

function normMarket(m: any): Market {
  const status = Array.isArray(m.status) ? String(m.status[0]) : typeof m.status === "object" ? Object.keys(m.status)[0] : String(m.status);
  return {
    ...m, id: Number(m.id), feed_id: Number(m.feed_id), exponent: Number(m.exponent), fee_bps: Number(m.fee_bps),
    edges_bps: m.edges_bps.map(Number), prior_bps: m.prior_bps.map(Number), shares: m.shares.map(BigInt),
    ref_ts_us: BigInt(m.ref_ts_us), open_ts_us: BigInt(m.open_ts_us), close_ts: BigInt(m.close_ts),
    ref_price: BigInt(m.ref_price), open_price: BigInt(m.open_price), b: BigInt(m.b),
    collateral: BigInt(m.collateral), fees: BigInt(m.fees), deposit: BigInt(m.deposit),
    winning: Number(m.winning), status,
  };
}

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
    return invoke(this.id, "create_market", createArgs(p), p.funder, [p.admin]);
  }
  setFeed(admin: Keypair, symbol: string, feedId: number) {
    return invoke(this.id, "set_feed", [sv.sym(symbol), sv.u32(feedId)], admin);
  }
  setVerifier(admin: Keypair, pyth: string) {
    return invoke(this.id, "set_verifier", [sv.addr(pyth)], admin);
  }
  /** Simulation only (runs the real Pyth verifier on testnet), nothing is submitted. */
  async simulateCreate(p: CreateParams) {
    const sim: any = await simulateRaw(this.id, "create_market", createArgs(p), p.funder.publicKey());
    return { minResourceFee: sim.minResourceFee, cost: sim.cost };
  }
  buy(user: Keypair, id: number, shares: bigint[], maxCost: bigint) {
    return invoke(this.id, "buy", [sv.addr(user.publicKey()), sv.u32(id), sv.vecI128(shares), sv.i128(maxCost)], user);
  }
  sell(user: Keypair, id: number, shares: bigint[], minReturn: bigint) {
    return invoke(this.id, "sell", [sv.addr(user.publicKey()), sv.u32(id), sv.vecI128(shares), sv.i128(minReturn)], user);
  }
  settle(signer: Keypair, id: number, openPayloadHex: string) {
    return invoke(this.id, "settle", [sv.u32(id), sv.bytes(openPayloadHex)], signer);
  }
  claim(user: Keypair, id: number) {
    return invoke(this.id, "claim", [sv.addr(user.publicKey()), sv.u32(id)], user);
  }
  refund(user: Keypair, id: number) {
    return invoke(this.id, "refund", [sv.addr(user.publicKey()), sv.u32(id)], user);
  }
  voidMarket(signer: Keypair, id: number) {
    return invoke(this.id, "void_market", [sv.u32(id)], signer);
  }
  withdrawFunder(funder: Keypair, id: number) {
    return invoke(this.id, "withdraw_funder", [sv.u32(id)], funder);
  }

  async getMarket(id: number): Promise<Market> { return normMarket(await view(this.id, "get_market", sv.u32(id))); }
  async marketCount(): Promise<number> { return Number(await view(this.id, "market_count")); }
  async odds(id: number): Promise<bigint[]> { return (await view<any[]>(this.id, "odds", sv.u32(id))).map(BigInt); }
  async quoteBuy(id: number, shares: bigint[]): Promise<bigint> { return BigInt(await view(this.id, "quote_buy", sv.u32(id), sv.vecI128(shares))); }
  async quoteSell(id: number, shares: bigint[]): Promise<bigint> { return BigInt(await view(this.id, "quote_sell", sv.u32(id), sv.vecI128(shares))); }
  async position(id: number, user: string): Promise<bigint[]> { return (await view<any[]>(this.id, "position", sv.u32(id), sv.addr(user))).map(BigInt); }
  async impliedOpen(id: number): Promise<bigint> { return BigInt(await view(this.id, "implied_open", sv.u32(id))); }
}

/** Bucket labels for default-style edges. */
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
