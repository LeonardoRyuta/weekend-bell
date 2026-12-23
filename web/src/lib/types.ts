// Shared types for the real (testnet) client and the in-memory mock client.
// Amounts are bigint in token base units (7 decimals): 1 share = 10_000_000 = pays 1 USDC.

export const TOKEN_DECIMALS = 7;
export const UNIT = 10_000_000n;

export type Status = 'Open' | 'Settled' | 'Voided';
/** Status as shown to people: "Closed" is derived from time (Open past close_ts). */
export type Phase = 'Trading' | 'Closed' | 'Settled' | 'Voided';

export interface Market {
  id: number;
  symbol: string;
  feed_id: number;
  funder: string;
  ref_ts_us: bigint;
  ref_price: bigint;
  exponent: number;
  open_ts_us: bigint;
  close_ts: bigint;
  b: bigint;
  fee_bps: number;
  edges_bps: number[];
  prior_bps: number[];
  shares: bigint[];
  collateral: bigint;
  fees: bigint;
  deposit: bigint;
  status: Status;
  open_price: bigint;
  winning: number;
  /** v2: set by the contract for markets that replay an archived weekend. */
  replay?: boolean;
  /** v2: minimum Pyth publisher count the settlement message must carry. */
  min_publishers?: number;
  /** v2: ledger time (unix s) the market was created. */
  created_at?: bigint;
  /** v2: ledger time (unix s) of the last buy or sell. */
  last_trade_ts?: bigint;
  /** v3: timestamp (µs) of the message that settled it: open_ts_us for settle, later for settle_late. */
  settle_ts_us?: bigint;
}

export interface Deployments {
  network: string;
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  token: { contractId: string; code: string; issuer: string };
  pythVerifier: string;
  admin: string;
  /** Optional HTTP faucet exposed by the keeper. */
  faucetUrl?: string;
  /** Optional faucet contract: drip(to) -> i128, 1,000 test USDC once every 24 h, needs to.require_auth(). */
  faucet?: string;
  /** "synthetic" for keeper demo/sandbox deployments whose verifier is a mock, not Pyth. */
  oracle?: string;
  oracleNote?: string;
  /** Rolling practice sandbox: the keeper settles and opens rounds on a schedule. */
  rolling?: boolean;
  schedule?: RollingSchedule;
  /** Addresses of our own labelled test bots that trade on this deployment. */
  bots?: BotInfo[];
  /** Weekend-guard consumer contract, if deployed. */
  weekendGuard?: string | { contractId?: string };
  /** wb_grader (contracts/wb-grader): the on-chain report card; gradeTxs keyed `${bell}:${marketId}`. */
  grader?: string | { contractId?: string; gradeTxs?: Record<string, string> };
  version?: string;
  previous?: { contractId?: string; version?: string };
  /** Symbols the deployment trades; practice entries may name their price source (see lib/symbols.ts). */
  symbols?: { symbol: string; feedId?: number; [k: string]: unknown }[];
}

export interface RollingSchedule {
  /** GitHub Actions cron, e.g. "2,32 * * * *" (UTC). */
  cron?: string;
  cycleSecs?: number;
  closeBeforeOpenSecs?: number;
  minTradingSecs?: number;
  note?: string;
}

export interface BotInfo {
  address: string;
  label?: string;
  strategy?: string;
}

export interface TxResult {
  hash: string;
  /** Decoded return value, when the call returns one. */
  value?: bigint | number;
}

/** A buy or sell read from the contract's events. */
export interface TradeEvent {
  kind: 'buy' | 'sell';
  user: string;
  shares: bigint[];
  /** Paid in (buy, fee included) or paid out (sell, after fee), token base units. */
  amount: bigint;
  /** Ledger close time, ms. */
  at: number;
  txHash: string;
}

export interface MarketSnapshot {
  market: Market;
  odds: number[]; // probabilities, sum ~1
  impliedOpen: number; // dollars
  /** Set when the latest read failed and this is the last good snapshot, read at this time (ms). */
  staleSinceMs?: number;
}

export interface OracleView {
  decimals: number;
  /** null when the contract returns None (no Open market for the symbol). */
  price: bigint | null;
  timestamp: bigint | null;
}

export interface WalletState {
  address: string | null;
  /** Test USDC balance in base units; null if unknown, -1n if no trustline. */
  balance: bigint | null;
  xlm?: number | null;
}

export interface WeekendBellClient {
  readonly mode: 'mock' | 'testnet';
  readonly contractId: string;
  readonly deployments?: Deployments;

  /** The deployment's markets (a rolling sandbox: the newest ones) plus any ids in `include`, newest first. */
  listMarkets(opts?: { include?: readonly number[] }): Promise<MarketSnapshot[]>;
  getMarket(id: number): Promise<MarketSnapshot>;
  quoteBuy(id: number, shares: bigint[]): Promise<bigint>;
  quoteSell(id: number, shares: bigint[]): Promise<bigint>;
  position(id: number, user: string): Promise<bigint[]>;

  buy(user: string, id: number, shares: bigint[], maxCost: bigint): Promise<TxResult>;
  sell(user: string, id: number, shares: bigint[], minReturn: bigint): Promise<TxResult>;
  claim(user: string, id: number): Promise<TxResult>;
  refund(user: string, id: number): Promise<TxResult>;
  /** Permissionless: submit the archived signed Pyth open message. */
  settle(user: string, id: number, openPayloadHex: string): Promise<TxResult>;
  /** SEP-40 view: lastprice(Asset::Other(symbol)) and decimals(). */
  oracle(symbol: string): Promise<OracleView>;
  /** Prices (probabilities, sum ~1) frozen when the market was voided; null if not voided or unknown. */
  voidPrices(id: number): Promise<number[] | null>;
  /** Recent buys and sells, newest first (testnet: from contract events). */
  recentTrades?(id: number, limit?: number): Promise<TradeEvent[]>;
  /** Hash of the settle transaction, if it can be found. */
  settleTxHash(id: number): Promise<string | null>;

  connect(): Promise<string>;
  balance(user: string): Promise<bigint | null>;
  hasTrustline(user: string): Promise<boolean>;
  addTrustline(user: string): Promise<TxResult>;
  /** Present only when test USDC can be requested from the app (mock, or a keeper HTTP faucet). */
  faucet?(user: string): Promise<TxResult>;
}

export class ContractError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

export const ERROR_TEXT: Record<number, string> = {
  1: 'Market not found.',
  2: 'Trading has closed for this market.',
  3: 'The price moved past your slippage limit. Quote again and retry.',
  4: 'The Pyth message was rejected: its signature did not verify or it could not be read.',
  5: 'The Pyth message is not stamped at the exact Monday open.',
  6: 'The Pyth message is for a different feed.',
  7: 'The Pyth message is not from the regular session.',
  8: 'The Pyth message is not from the 200 ms channel.',
  9: 'This market has not settled yet.',
  10: 'This market has already settled.',
  11: 'Too early: trading has not closed yet.',
  12: 'Nothing to claim for this wallet.',
  13: 'The trade parameters were rejected.',
  14: 'You are selling more shares than you hold.',
  15: 'The trade would make the pool insolvent.',
  16: 'This market has not been voided.',
  17: 'This symbol is not registered with the contract.',
  18: 'Too few Pyth publishers contributed to that price to settle on it.',
};
