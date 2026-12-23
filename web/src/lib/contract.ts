// Typed client for the weekend_bell contract on Stellar testnet.
// Reads: simulateTransaction with a placeholder source (no signature, no fee).
// Writes from a smart account (C-address: Privy, passkey, demo key): simulate, sign the account's
//   authorizations, submit through OpenZeppelin Channels, which pays the fee (lib/aa).
// Writes from a classic G-account (extension wallets): build, prepare, sign the whole transaction,
//   then Channels wraps it in a fee bump; if Channels is unavailable it is sent and paid as usual.

import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from '@stellar/stellar-sdk';
import { appSigner, type Signer } from './signer';
import { aaConfigFor } from './aa/config';
import { SmartAccounts } from './aa/service';
import { isContractAddress } from './aa/auth';
import { ChannelsError } from './aa/channels';
import { OnchainFailed, PriceMovedError, SimulationFailed, pollResult, type FeePayer } from './aa/invoke';
import { friendbotAndWait } from './aa/friendbot';
import { Buffer } from 'buffer';
import * as L from './lmsr';
import { pythToUsd } from './format';
import { MarketCache, marketCacheFor } from './marketCache';
import {
  ContractError,
  ERROR_TEXT,
  type Deployments,
  type Market,
  type MarketSnapshot,
  type OracleView,
  type Status,
  type TradeEvent,
  type TxResult,
  type WeekendBellClient,
} from './types';

const ODDS_SCALE = 1e7;
/** Rolling sandbox: how many of the newest markets the list reads (6 hours of 3 symbols). */
export const ROLLING_WINDOW = 36;

const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
const addr = (a: string) => new Address(a).toScVal();
const vecI128 = (xs: bigint[]) => xdr.ScVal.scvVec(xs.map(i128));
const bytes = (hex: string) => xdr.ScVal.scvBytes(hexToBytes(hex));

function hexToBytes(hex: string): Buffer {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  return Buffer.from(clean, 'hex');
}

/** Turn "Error(Contract, #3)" in RPC errors into a readable ContractError. */
function toContractError(e: unknown): Error {
  if (e instanceof PriceMovedError) return e;
  if (e instanceof ChannelsError) {
    const mapped = e.detail ? toContractError(e.detail) : null;
    if (mapped instanceof ContractError) return mapped;
    if (e.failure === 'unavailable') return new Error('The fee sponsor is busy right now. Try again in a minute.');
    if (e.failure === 'auth') return new Error('The price kept moving while signing. Try again.');
    return new Error(e.hash ? `${e.message} (${e.hash.slice(0, 8)}…)` : e.message);
  }
  if (e instanceof SimulationFailed) return toContractError(e.raw);
  if (e instanceof OnchainFailed) return new Error(`The transaction failed on the ledger: ${e.hash}`);
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : JSON.stringify(e);
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  if (m) {
    const code = Number(m[1]);
    return new ContractError(code, ERROR_TEXT[code] ?? `Contract error #${code}`);
  }
  if (/trustline entry is missing|TrustlineMissing|#13\b/.test(text)) return new Error('This wallet has no test USDC trustline yet.');
  if (/resulting balance is not within|balance is not sufficient|#10\b/.test(text)) return new Error('Not enough test USDC in this wallet.');
  return e instanceof Error ? e : new Error(text);
}

function decodeStatus(v: unknown): Status {
  const s = Array.isArray(v) ? v[0] : v;
  if (s === 'Open' || s === 'Settled' || s === 'Voided') return s;
  throw new Error(`Unknown market status ${String(s)}`);
}

const big = (v: unknown) => BigInt(v as bigint | number | string);

function decodeMarket(raw: Record<string, unknown>): Market {
  return {
    id: Number(raw.id),
    symbol: String(raw.symbol),
    feed_id: Number(raw.feed_id),
    funder: String(raw.funder),
    ref_ts_us: big(raw.ref_ts_us),
    ref_price: big(raw.ref_price),
    exponent: Number(raw.exponent),
    open_ts_us: big(raw.open_ts_us),
    close_ts: big(raw.close_ts),
    b: big(raw.b),
    fee_bps: Number(raw.fee_bps),
    edges_bps: (raw.edges_bps as unknown[]).map(Number),
    prior_bps: (raw.prior_bps as unknown[]).map(Number),
    shares: (raw.shares as unknown[]).map(big),
    collateral: big(raw.collateral),
    fees: big(raw.fees),
    deposit: big(raw.deposit),
    status: decodeStatus(raw.status),
    open_price: big(raw.open_price),
    winning: Number(raw.winning),
    ...(raw.replay !== undefined ? { replay: Boolean(raw.replay) } : {}),
    ...(raw.min_publishers !== undefined ? { min_publishers: Number(raw.min_publishers) } : {}),
    ...(raw.created_at !== undefined ? { created_at: big(raw.created_at) } : {}),
    ...(raw.last_trade_ts !== undefined ? { last_trade_ts: big(raw.last_trade_ts) } : {}),
    ...(raw.settle_ts_us !== undefined ? { settle_ts_us: big(raw.settle_ts_us) } : {}),
  };
}

/** position() may return Vec<i128> (SPEC) or a Position { shares, net_paid } struct. */
function decodePosition(v: unknown): bigint[] {
  if (Array.isArray(v)) return v.map(big);
  if (v && typeof v === 'object' && 'shares' in v) return ((v as { shares: unknown[] }).shares ?? []).map(big);
  return Array(11).fill(0n);
}

/** Decoded v3 MarkCost (token base units; marks with 7 decimals). */
export interface MarkCostView {
  bucket: number;
  shares: bigint;
  cost: bigint;
  markBefore: bigint;
  markAfter: bigint;
}

export class StellarClient implements WeekendBellClient {
  readonly mode = 'testnet' as const;
  readonly contractId: string;
  private server: rpc.Server;
  /** A second public RPC for reads when the first stops answering (testnet only). */
  private fallback: rpc.Server | null;
  /** Until when reads go to the fallback (ms). */
  private onFallbackUntil = 0;

  /** Runs a read on the primary RPC, or on the fallback for a minute after the primary fails. */
  private async withRpc<T>(fn: (s: rpc.Server) => Promise<T>): Promise<T> {
    if (this.fallback && Date.now() < this.onFallbackUntil) return fn(this.fallback);
    try {
      return await fn(this.server);
    } catch (e) {
      if (!this.fallback || !isNetworkError(e)) throw e;
      this.onFallbackUntil = Date.now() + 60_000;
      return fn(this.fallback);
    }
  }
  private contract: Contract;
  private token: Contract;
  /** Smart accounts and fee sponsorship (testnet); null when switched off. */
  readonly aa: SmartAccounts | null;

  constructor(
    readonly deployments: Deployments,
    private readonly signer: Signer = appSigner,
  ) {
    this.contractId = deployments.contractId;
    const cfg = aaConfigFor(deployments);
    this.aa = cfg
      ? new SmartAccounts({
          cfg,
          rpcUrl: deployments.rpcUrl,
          networkPassphrase: deployments.networkPassphrase,
          simSource: deployments.admin,
          store: typeof window !== 'undefined' ? window.localStorage : null,
        })
      : null;
    this.server = new rpc.Server(deployments.rpcUrl, { allowHttp: deployments.rpcUrl.startsWith('http://') });
    const fb = fallbackRpcFor(deployments);
    this.fallback = fb ? new rpc.Server(fb) : null;
    this.contract = new Contract(deployments.contractId);
    this.token = new Contract(deployments.token.contractId);
    if (deployments.faucet) {
      const faucet = new Contract(deployments.faucet);
      this.faucet = async (user: string) => {
        try {
          return await this.invoke(user, 'drip', [addr(user)], faucet);
        } catch (e) {
          if (e instanceof ContractError) {
            throw new Error('The faucet sends 1,000 test USDC once every 24 hours per wallet. Try again later.', { cause: e });
          }
          throw e;
        }
      };
    } else if (deployments.faucetUrl) {
      this.faucet = async (user: string) => {
        const res = await fetch(`${deployments.faucetUrl}${deployments.faucetUrl!.includes('?') ? '&' : '?'}addr=${user}`, { method: 'POST' });
        if (!res.ok) throw new Error(`Faucet said ${res.status}: ${await res.text()}`);
        const body = (await res.json().catch(() => ({}))) as { hash?: string };
        return { hash: body.hash ?? '' };
      };
    }
  }

  faucet?: (user: string) => Promise<TxResult>;

  // ---------- reads ----------

  private async read<T = unknown>(target: Contract, method: string, ...args: xdr.ScVal[]): Promise<T> {
    // The admin account always exists on testnet; simulation needs no signature.
    const source = new Account(this.deployments.admin, '0');
    const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: this.deployments.networkPassphrase })
      .addOperation(target.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await this.withRpc((s) => s.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw toContractError(sim.error);
    if (!sim.result) throw new Error(`${method}: simulation returned no result`);
    return scValToNative(sim.result.retval) as T;
  }

  /** Shared by every client for this contract: final markets are read once, open ones cheaply. */
  private get cache(): MarketCache {
    return marketCacheFor(`${this.deployments.rpcUrl}|${this.contractId}`, () =>
      new MarketCache({
        count: async () => Number(await this.read(this.contract, 'market_count')),
        market: async (id) => decodeMarket(await this.read<Record<string, unknown>>(this.contract, 'get_market', u32(id))),
        derived: (m) => this.derived(m),
      }),
    );
  }

  private async derived(market: Market): Promise<{ odds: number[]; impliedOpen: number }> {
    const idv = u32(market.id);
    const [oddsRaw, implied] = await Promise.all([
      this.read<unknown[]>(this.contract, 'odds', idv),
      this.read<unknown>(this.contract, 'implied_open', idv).catch(() => null),
    ]);
    const odds = oddsRaw.map((x) => Number(big(x)) / ODDS_SCALE);
    const ref = pythToUsd(market.ref_price, market.exponent);
    const impliedOpen = implied !== null ? Number(big(implied)) / 1e7 : L.impliedOpen(ref, odds, market.edges_bps);
    return { odds, impliedOpen };
  }

  /**
   * The newest markets (a rolling sandbox: the last ROLLING_WINDOW) plus any ids in `include`
   * (old bets), newest first. Settled markets come from the shared cache; open ones are re-read.
   * A read that keeps failing returns the last good snapshot (marked stale), never a gap.
   */
  listMarkets(opts?: { include?: readonly number[] }): Promise<MarketSnapshot[]> {
    return this.cache.list(this.deployments.rolling ? ROLLING_WINDOW : null, opts?.include ?? []);
  }

  /** Always re-reads an open market (before a trade); a settled one comes from the cache. */
  getMarket(id: number) {
    return this.cache.one(id, true);
  }

  async quoteBuy(id: number, shares: bigint[]) {
    return big(await this.read(this.contract, 'quote_buy', u32(id), vecI128(shares)));
  }

  async quoteSell(id: number, shares: bigint[]) {
    return big(await this.read(this.contract, 'quote_sell', u32(id), vecI128(shares)));
  }

  /** null until probed; false once the contract is known not to have mark_cost (pre-v3). */
  private hasMarkCost: boolean | null = null;

  /**
   * v3 view, feature-detected: mark_cost(market_id: u32, target_bps: i32) -> MarkCost, the
   * cheapest single-bucket buy that moves the weekend mark by target_bps (relative).
   * Returns null when the deployed contract has no such function, or the move is out of
   * reach (contract error).
   */
  async markCost(id: number, moveBps: number): Promise<MarkCostView | null> {
    if (this.hasMarkCost === false) return null;
    try {
      const raw = await this.read<Record<string, unknown>>(this.contract, 'mark_cost', u32(id), nativeToScVal(moveBps, { type: 'i32' }));
      this.hasMarkCost = true;
      return {
        bucket: Number(raw.bucket),
        shares: big(raw.shares),
        cost: big(raw.cost),
        markBefore: big(raw.mark_before),
        markAfter: big(raw.mark_after),
      };
    } catch (e) {
      // A contract error means the function exists but this move is out of reach.
      if (e instanceof ContractError) {
        this.hasMarkCost = true;
        return null;
      }
      // Anything else (missing function on an older contract, bad signature): hide it for good.
      this.hasMarkCost = false;
      return null;
    }
  }

  async position(id: number, user: string) {
    return decodePosition(await this.read(this.contract, 'position', u32(id), addr(user)));
  }

  async balance(user: string): Promise<bigint | null> {
    // Smart accounts hold the token in contract storage: no trustline exists or is needed.
    if (!isContractAddress(user) && !(await this.hasTrustline(user))) return -1n;
    try {
      return big(await this.read(this.token, 'balance', addr(user)));
    } catch {
      return null;
    }
  }

  async hasTrustline(user: string): Promise<boolean> {
    const { code, issuer } = this.deployments.token;
    if (user === issuer || isContractAddress(user)) return true;
    const key = xdr.LedgerKey.trustline(
      new xdr.LedgerKeyTrustLine({
        accountId: Keypair.fromPublicKey(user).xdrAccountId(),
        asset: new Asset(code, issuer).toTrustLineXDRObject(),
      }),
    );
    const res = await this.server.getLedgerEntries(key);
    return res.entries.length > 0;
  }

  async voidPrices(id: number): Promise<number[] | null> {
    // No getter exists: read the contract's persistent entry DataKey::VoidPrices(id) directly.
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(this.contractId).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('VoidPrices'), u32(id)]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    try {
      const res = await this.server.getLedgerEntries(key);
      const data = res.entries[0]?.val;
      if (!data || data.type !== 'contractData') return null;
      const val = scValToNative(data.contractData.val) as unknown[];
      return val.map((x) => Number(big(x)) / 1e18);
    } catch {
      return null;
    }
  }

  /** decimals() never changes: read once. */
  private decimals: Promise<unknown> | null = null;

  async oracle(symbol: string): Promise<OracleView> {
    const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(symbol)]);
    this.decimals ??= this.read<unknown>(this.contract, 'decimals').catch((e) => {
      this.decimals = null;
      throw e;
    });
    const [decimals, last] = await Promise.all([
      this.decimals,
      this.read<{ price?: unknown; timestamp?: unknown } | null | undefined>(this.contract, 'lastprice', asset),
    ]);
    return {
      decimals: Number(decimals),
      price: last && last.price !== undefined ? big(last.price) : null,
      timestamp: last && last.timestamp !== undefined ? big(last.timestamp) : null,
    };
  }

  /**
   * Weekend Guard's quote(Asset::Stellar(token)): what a lender reading lastprice gets now, and why.
   * Read-only simulation; the guard id comes from the caller (marks/onchain.ts).
   */
  async guardQuote(guardId: string, token: string): Promise<GuardQuote> {
    const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), new Address(token).toScVal()]);
    const raw = await this.read<[unknown, { price?: unknown; timestamp?: unknown } | null | undefined]>(new Contract(guardId), 'quote', asset);
    const v = Array.isArray(raw?.[0]) ? String((raw[0] as unknown[])[0]) : String(raw?.[0] ?? '');
    const p = raw?.[1];
    return { verdict: v, price: p && p.price !== undefined ? big(p.price) : null, timestamp: p && p.timestamp !== undefined ? big(p.timestamp) : null };
  }

  // ----- wb_grader (contracts/wb-grader): the on-chain report card. Read-only simulations. -----

  /** The grader's tally over every symbol (raw native value; decoded in lib/grader.ts). */
  graderScorecard(graderId: string): Promise<unknown> {
    return this.read(new Contract(graderId), 'scorecard');
  }

  /** Symbols with at least one grade. */
  graderSymbols(graderId: string): Promise<unknown> {
    return this.read(new Contract(graderId), 'symbols');
  }

  /** A symbol's grades, oldest first. */
  graderGrades(graderId: string, symbol: string): Promise<unknown> {
    return this.read(new Contract(graderId), 'grades', xdr.ScVal.scvSymbol(symbol));
  }

  /**
   * The transaction that stored a grade, from its event (topics "wbg", "grade", bell, market_id),
   * searched from the grading time. RPC keeps about 7 days of events: null after that or on error.
   */
  async graderTxHash(graderId: string, bell: string, marketId: number, gradedAt: number): Promise<string | null> {
    try {
      const latest = await this.withRpc((s) => s.getLatestLedger());
      const secsAgo = Math.max(0, Date.now() / 1000 - gradedAt);
      const startLedger = Math.max(1, latest.sequence - Math.ceil(secsAgo / 5) - 120);
      const topic = (s: string) => xdr.ScVal.scvSymbol(s).toXDR('base64');
      const filters: rpc.Api.EventFilter[] = [
        { type: 'contract', contractIds: [graderId], topics: [[topic('wbg'), topic('grade'), addr(bell).toXDR('base64'), u32(marketId).toXDR('base64')]] },
      ];
      let res = await this.withRpc((s) => s.getEvents({ startLedger, filters, limit: 10 }));
      for (let page = 0; page < 10 && res.events.length === 0 && res.cursor; page++) {
        const cursor = res.cursor;
        res = await this.withRpc((s) => s.getEvents({ cursor, filters, limit: 10 }));
      }
      return res.events[0]?.txHash ?? null;
    } catch {
      return null;
    }
  }

  async settleTxHash(id: number): Promise<string | null> {
    // RPC keeps about 7 days of events and scans a limited window per request, so start
    // near the market's trading cutoff (settlement always comes after it) and page forward.
    try {
      const [latest, raw] = await Promise.all([this.withRpc((s) => s.getLatestLedger()), this.read<Record<string, unknown>>(this.contract, 'get_market', u32(id))]);
      const secsSinceClose = Math.max(0, Date.now() / 1000 - Number(big(raw.close_ts)));
      const startLedger = Math.max(1, latest.sequence - Math.ceil(secsSinceClose / 5) - 120);
      const topic = (s: string) => xdr.ScVal.scvSymbol(s).toXDR('base64');
      const filters: rpc.Api.EventFilter[] = [
        { type: 'contract', contractIds: [this.contractId], topics: [[topic('wb'), topic('settle'), u32(id).toXDR('base64')]] },
      ];
      let res = await this.server.getEvents({ startLedger, filters, limit: 10 });
      for (let page = 0; page < 20 && res.events.length === 0 && res.cursor; page++) {
        res = await this.server.getEvents({ cursor: res.cursor, filters, limit: 10 });
        if (res.latestLedger && res.events.length === 0 && !res.cursor) break;
      }
      return res.events[0]?.txHash ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Recent buys and sells from the contract's events (RPC keeps about 7 days). Scans forward from
   * the market's creation and keeps the newest `limit`. Empty when events cannot be read.
   */
  async recentTrades(id: number, limit = 12): Promise<TradeEvent[]> {
    try {
      const [latest, raw] = await Promise.all([this.server.getLatestLedger(), this.read<Record<string, unknown>>(this.contract, 'get_market', u32(id))]);
      const since = raw.created_at !== undefined ? Number(big(raw.created_at)) : Date.now() / 1000 - 7 * 86400;
      const back = Math.min(115_000, Math.ceil(Math.max(0, Date.now() / 1000 - since) / 5) + 120);
      const startLedger = Math.max(1, latest.sequence - back);
      const topic = (s: string) => xdr.ScVal.scvSymbol(s).toXDR('base64');
      const idt = u32(id).toXDR('base64');
      const filters: rpc.Api.EventFilter[] = [
        { type: 'contract', contractIds: [this.contractId], topics: [[topic('wb'), topic('buy'), idt]] },
        { type: 'contract', contractIds: [this.contractId], topics: [[topic('wb'), topic('sell'), idt]] },
      ];
      const out: TradeEvent[] = [];
      let res = await this.withRpc((s) => s.getEvents({ startLedger, filters, limit: 100 }));
      for (let page = 0; page < 30; page++) {
        for (const e of res.events) {
          const kind = String(scValToNative(e.topic[1])) === 'sell' ? 'sell' : 'buy';
          const v = scValToNative(e.value) as { user?: unknown; shares?: unknown[]; total?: unknown; net?: unknown };
          out.push({
            kind,
            user: String(v.user ?? ''),
            shares: (v.shares ?? []).map(big),
            amount: big((kind === 'buy' ? v.total : v.net) ?? 0),
            at: Date.parse(e.ledgerClosedAt) || 0,
            txHash: e.txHash,
          });
        }
        if (!res.cursor || res.events.length === 0) break;
        const cursor = res.cursor;
        res = await this.withRpc((s) => s.getEvents({ cursor, filters, limit: 100 }));
      }
      return out.sort((a, b) => b.at - a.at).slice(0, limit);
    } catch {
      return [];
    }
  }

  // ---------- wallet + writes ----------

  connect(): Promise<string> {
    return this.signer.connect(this.deployments.networkPassphrase);
  }

  private async signAndSend(user: string, tx: Transaction): Promise<rpc.Api.GetSuccessfulTransactionResponse & { hash: string }> {
    const signedXdr = await this.signer.sign(tx.toXDR(), this.deployments.networkPassphrase, user);
    // Sponsored first: Channels wraps the signed envelope in a fee bump and pays for it.
    if (this.aa) {
      try {
        const { hash } = await this.aa.channels.submitXdr(signedXdr);
        this.lastSponsored = true;
        return { ...(await pollResult(this.server, hash, (ms) => new Promise((r) => setTimeout(r, ms)))), hash };
      } catch (e) {
        if (!(e instanceof ChannelsError) || e.failure !== 'unavailable') throw toContractError(e);
        // Channels is down or refusing this browser: send it ourselves, paid from the wallet's XLM.
      }
    }
    this.lastSponsored = false;
    const ready = TransactionBuilder.fromXDR(signedXdr, this.deployments.networkPassphrase) as Transaction;
    const sent = await this.server.sendTransaction(ready);
    if (sent.status === 'ERROR') {
      let code = 'unknown error';
      try {
        // The XDR result shape changed across SDK versions; read it defensively.
        const r = (sent.errorResult as unknown as { result?: unknown })?.result;
        const inner = (typeof r === 'function' ? (r as () => unknown).call(sent.errorResult) : r) as { switch?: () => { name?: string } } | undefined;
        code = inner?.switch?.().name ?? code;
      } catch {
        /* keep the generic text */
      }
      throw toContractError(`Transaction rejected: ${code}`);
    }
    const hash = sent.hash;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const got = await this.server.getTransaction(hash);
      if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return { ...got, hash };
      if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`Transaction failed on chain: ${hash}`);
    }
    throw new Error(`Timed out waiting for ${hash}. Check it on stellar.expert.`);
  }

  /** Channels refuses envelopes valid for more than 60 s; without it keep the roomier 2 minutes. */
  private txTimeout(): number {
    return this.aa ? 55 : 120;
  }

  /** Whether the last write had its fee paid by the sponsor (for the "fees covered" line). */
  lastSponsored: boolean | null = null;

  /** A classic G-key that can pay its own fees if the sponsor is unavailable (smart accounts only). */
  private feePayer(): FeePayer | null {
    const p = this.signer.feePayer?.();
    if (!p) return null;
    const np = this.deployments.networkPassphrase;
    return {
      address: p.address,
      sign: (x) => p.signer.sign(x, np, p.address),
      ensureFunded: () => friendbotAndWait(this.server, p.address),
    };
  }

  /** The signed-in smart account's owner, or an error that says what to do. */
  smartOwner(user: string) {
    const owner = this.signer.smartOwner?.() ?? null;
    if (!owner) throw new Error(`Sign in again to use the account ${user.slice(0, 4)}…${user.slice(-4)}.`);
    return owner;
  }

  /** Calls from a smart account: authorizations signed by its owner (or Quick trades), fees by Channels. */
  private async invokeSmart(user: string, method: string, args: xdr.ScVal[], target: Contract): Promise<TxResult> {
    if (!this.aa) throw new Error('Smart accounts are switched off for this deployment.');
    const owner = this.smartOwner(user);
    try {
      const r = await this.aa.invoke(owner, user, target.contractId(), method, args, { wb: this.contractId, feePayer: () => this.feePayer() });
      this.lastSponsored = r.sponsored;
      const rv = r.returnValue ? scValToNative(r.returnValue) : undefined;
      return { hash: r.hash, value: typeof rv === 'bigint' || typeof rv === 'number' ? rv : undefined };
    } catch (e) {
      throw toContractError(e);
    }
  }

  private async invoke(user: string, method: string, args: xdr.ScVal[], target: Contract = this.contract): Promise<TxResult> {
    if (isContractAddress(user)) return this.invokeSmart(user, method, args, target);
    const account = await this.server.getAccount(user).catch(() => {
      throw new Error('This wallet has no testnet XLM yet. Fund it with Friendbot first.');
    });
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.deployments.networkPassphrase })
      .addOperation(target.call(method, ...args))
      .setTimeout(this.txTimeout())
      .build();
    let prepared: Transaction;
    try {
      prepared = await this.server.prepareTransaction(tx);
    } catch (e) {
      throw toContractError(e);
    }
    const res = await this.signAndSend(user, prepared);
    const rv = res.returnValue ? scValToNative(res.returnValue) : undefined;
    return { hash: res.hash, value: typeof rv === 'bigint' || typeof rv === 'number' ? rv : undefined };
  }

  buy(user: string, id: number, shares: bigint[], maxCost: bigint) {
    return this.invoke(user, 'buy', [addr(user), u32(id), vecI128(shares), i128(maxCost)]);
  }
  sell(user: string, id: number, shares: bigint[], minReturn: bigint) {
    return this.invoke(user, 'sell', [addr(user), u32(id), vecI128(shares), i128(minReturn)]);
  }
  claim(user: string, id: number) {
    return this.invoke(user, 'claim', [addr(user), u32(id)]);
  }
  refund(user: string, id: number) {
    return this.invoke(user, 'refund', [addr(user), u32(id)]);
  }
  settle(user: string, id: number, openPayloadHex: string) {
    return this.invoke(user, 'settle', [u32(id), bytes(openPayloadHex)]);
  }

  async addTrustline(user: string): Promise<TxResult> {
    const { code, issuer } = this.deployments.token;
    const account = await this.server.getAccount(user).catch(() => {
      throw new Error('This wallet has no testnet XLM yet. Fund it with Friendbot first.');
    });
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.deployments.networkPassphrase })
      .addOperation(Operation.changeTrust({ asset: new Asset(code, issuer) }))
      .setTimeout(this.txTimeout())
      .build();
    const res = await this.signAndSend(user, tx);
    return { hash: res.hash };
  }
}

export interface GuardQuote {
  /** The guard's Verdict variant: "Regular", "Weekend", "WeekendClamped", "Held", "StalePrice"… */
  verdict: string;
  /** 7 decimals, USD. */
  price: bigint | null;
  /** Unix seconds. */
  timestamp: bigint | null;
}

/** Public testnet RPC used for reads when the deployment's own RPC stops answering (CORS-open). */
export const TESTNET_FALLBACK_RPC = 'https://soroban-rpc.testnet.stellar.gateway.fm';

/** The fallback for a deployment: its own `rpcFallbackUrl`, else the public one on testnet. */
export function fallbackRpcFor(d: Pick<Deployments, 'rpcUrl' | 'networkPassphrase'> & { rpcFallbackUrl?: string }): string | null {
  if (d.rpcFallbackUrl) return d.rpcFallbackUrl;
  return d.networkPassphrase === Networks.TESTNET && d.rpcUrl !== TESTNET_FALLBACK_RPC ? TESTNET_FALLBACK_RPC : null;
}

/** A failure to reach the RPC (as opposed to the contract saying no). */
export function isNetworkError(e: unknown): boolean {
  if (e instanceof ContractError) return false;
  const msg = e instanceof Error ? e.message : String(e);
  const status = (e as { response?: { status?: number } })?.response?.status;
  return (status !== undefined && (status >= 500 || status === 429)) || /network|fetch|timeout|ECONN|socket|503|502|504|429/i.test(msg);
}

export async function friendbot(address: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`);
  if (!res.ok && res.status !== 400) throw new Error(`Friendbot said ${res.status}`);
}
