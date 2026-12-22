// One stock's published price, as an integrating contract or a dev would want it: the number, its
// time, whether it is a forecast or the verified open, the likely range (p10–p90), what it costs to
// move it ±1% (mark_cost when the contract has it, else a local LMSR estimate), and the reference.
// Pure; tested in markInfo.test.ts.

import { openUsd, refUsd, toUsdc } from './format';
import type { MarketSnapshot, OracleView } from './types';
import { quantileBps } from '../marks/band';
import { costToMoveMark } from '../trade/mark';

export type MarkKind = 'forecast' | 'verified-open' | 'none';

export interface MarkInfo {
  symbol: string;
  kind: MarkKind;
  /** Dollars: what lastprice returns (or would): the forecast while trading, the verified open after. */
  price: number | null;
  /** Seconds since epoch of lastprice's timestamp (last trade or settlement), if known. */
  ts: number | null;
  /** Likely range, dollars: 10th and 90th percentile of the market's odds. Null once settled. */
  p10: number | null;
  p90: number | null;
  /** Cost (USDC, fee included) to push the forecast up / down by 1%. Null when out of reach or settled. */
  costUp: number | null;
  costDown: number | null;
  /** Where the cost figures come from. */
  costSource: 'contract' | 'estimate' | null;
  /** Reference price (Friday's close), dollars. */
  ref: number | null;
  /** When trading closes and when the open is taken (ms). */
  closeAt: number | null;
  openAt: number | null;
  /** The verified open (dollars), once settled. */
  open: number | null;
  /**
   * Set when this deployment has no price yet for the stock and the figure is the last verified
   * open from the previous contract (weekend 1 on v2), with its settle transaction when known.
   */
  previous?: { contractId: string; marketId: number; settleTx: string | null };
}

export const MOVE_BPS = 100;

/**
 * `snap` is the symbol's current market (or its last settled one); `view` the contract's lastprice
 * answer; `chainCost` the contract's mark_cost(±100 bps) answers in base units, when read.
 */
export function markInfo(
  symbol: string,
  snap: MarketSnapshot | null,
  view?: OracleView | null,
  chainCost?: { up: bigint | null; down: bigint | null } | null,
): MarkInfo {
  const ts = view?.timestamp != null && view.timestamp > 0n ? Number(view.timestamp) : null;
  const viewPrice = view?.price != null ? Number(view.price) / 10 ** view.decimals : null;
  if (!snap) {
    return { symbol, kind: viewPrice !== null ? 'forecast' : 'none', price: viewPrice, ts, p10: null, p90: null, costUp: null, costDown: null, costSource: null, ref: null, closeAt: null, openAt: null, open: null };
  }
  const m = snap.market;
  const ref = refUsd(m);
  const closeAt = Number(m.close_ts) * 1000;
  const openAt = Number(m.open_ts_us / 1000n);
  if (m.status === 'Settled') {
    const open = openUsd(m);
    return { symbol, kind: 'verified-open', price: open, ts, p10: null, p90: null, costUp: null, costDown: null, costSource: null, ref, closeAt, openAt, open };
  }
  if (m.status === 'Voided') {
    return { symbol, kind: 'none', price: null, ts, p10: null, p90: null, costUp: null, costDown: null, costSource: null, ref, closeAt, openAt, open: null };
  }
  const p10 = ref * (1 + quantileBps(snap.odds, m.edges_bps, 0.1) / 10_000);
  const p90 = ref * (1 + quantileBps(snap.odds, m.edges_bps, 0.9) / 10_000);
  let costUp: number | null;
  let costDown: number | null;
  let costSource: MarkInfo['costSource'];
  if (chainCost && (chainCost.up !== null || chainCost.down !== null)) {
    costUp = chainCost.up !== null ? toUsdc(chainCost.up) : null;
    costDown = chainCost.down !== null ? toUsdc(chainCost.down) : null;
    costSource = 'contract';
  } else {
    const fin = (x: number) => (Number.isFinite(x) ? x : null);
    costUp = fin(costToMoveMark(m, MOVE_BPS).cost);
    costDown = fin(costToMoveMark(m, -MOVE_BPS).cost);
    costSource = 'estimate';
  }
  return { symbol, kind: 'forecast', price: snap.impliedOpen, ts, p10, p90, costUp, costDown, costSource, ref, closeAt, openAt, open: null };
}

/**
 * Every stock without a price on this deployment gets the last verified open from the previous
 * contract instead (newest settled, non-replay market for the symbol), so no tile is empty.
 */
export function withLastVerified(
  infos: MarkInfo[],
  previous: { contractId: string; snaps: MarketSnapshot[] } | null,
  settleTxOf: (contractId: string, marketId: number) => string | null = () => null,
): MarkInfo[] {
  if (!previous) return infos;
  return infos.map((i) => {
    if (i.price !== null) return i;
    const last = previous.snaps
      .filter((s) => s.market.symbol === i.symbol && s.market.status === 'Settled' && !s.market.replay)
      .sort((a, b) => Number(b.market.open_ts_us - a.market.open_ts_us))[0];
    if (!last) return i;
    const base = markInfo(i.symbol, last, null);
    return { ...base, ts: Math.floor(base.openAt! / 1000), previous: { contractId: previous.contractId, marketId: last.market.id, settleTx: settleTxOf(previous.contractId, last.market.id) } };
  });
}

/** The CLI line anyone can paste to read the price. */
/** Any funded testnet address works as the read-only source (Stellar CLI 30 requires one; --send=no never signs). */
export const READ_SOURCE = 'GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU';
export const cliLine = (contractId: string, symbol: string) =>
  `stellar contract invoke --network testnet --source-account ${READ_SOURCE} --send=no --id ${contractId} -- lastprice --asset '{"Other":"${symbol}"}'`;

/** A minimal Rust consumer (SEP-40 client), with the staleness check lenders should keep. */
export const rustSnippet = (contractId: string, symbol: string) => `// Weekend Bell speaks SEP-40: any PriceFeed client works.
// ${contractId}
let feed = PriceFeedClient::new(&env, &weekend_bell);
let p = feed
    .lastprice(&Asset::Other(Symbol::new(&env, "${symbol}")))
    .ok_or(Error::NoPrice)?;
// p.price has decimals() = 7; p.timestamp is the last trade (or the verified open).
if env.ledger().timestamp() - p.timestamp > 24 * 3600 { return Err(Error::Stale); }`;
