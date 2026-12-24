// Pure logic of `npm run pool:create` (tools/pool-create.ts): arguments, the pool and guard settings, the depth
// rule and the copy-paste snippets. No network calls here, so it is unit tested (tools/pool-config.test.ts).
import { parseArgs } from "node:util";

/** Live testnet instances pool:create only reads from, never writes to. */
export const LIVE = {
  bell: "CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D", // Weekend Bell v3
  guardV21: "CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5", // Weekend Guard v2.1 (Blend's oracle)
  guardV1: "CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT",
  blendPool: "CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ",
  sandbox: "CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q",
} as const;
const LIVE_IDS = new Set<string>(Object.values(LIVE));

/** Pyth Pro feed ids of the symbols Weekend Bell v3 trades (keeper/src/config.ts FEEDS). */
export const SYMBOL_FEEDS: Record<string, number> = { TSLA: 1435, QQQ: 1363, VOO: 1472 };
/** The live guards' test stock tokens (contracts/weekend-guard/deployment.testnet.json), read for the latest Pyth price. */
export const LIVE_TOKENS: Record<string, string> = {
  TSLA: "CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG",
  QQQ: "CBLHIELTISSFXXBH255DCUCJZELMU453ZGDF2XL4DES6AMLIRYYV35J5",
  VOO: "CB3SYRETVKHQPSNKDYKMVUTWPU3OWAYWNEA557YOIJVDOWCX3H2EFDA6",
};

/** Blend reserve factors use 7 decimals: 10_000_000 = 100%. */
export const FACTOR_ONE = 10_000_000;
/** The test USDC reserve: 95% liability factor (as the live pool CDSZ2MMA... and the demo pools). */
export const USDC_L_FACTOR = 9_500_000;
/** Weekend Bell's live markets: one 3% guard step (`max_move_bps`). */
export const STEP_BPS = 300;
const BPS = 10_000n;

export type ReferenceSource = "auto" | "pyth" | "chain" | "none";

export interface PoolOptions {
  symbol: string;
  feedId: number;
  /** The stock reserve's collateral factor, percent (Blend's `c_factor`). */
  ltvPct: number;
  /** Supply cap of the stock reserve in whole tokens, or "auto": the largest the forecast's capacity backs. */
  cap: number | "auto";
  /** Test USDC the lender supplies. */
  supply: number;
  /** Cost-of-corruption safety factor (1 = the push must cost at least what it could extract). */
  safety: number;
  /** The mark source: the live Weekend Bell v3 unless given. */
  bell: string;
  /** Where the Friday reference (a signed Pyth message) comes from. */
  reference: ReferenceSource;
  dry: boolean;
  fresh: boolean;
}

export const USAGE = `npm run pool:create -- [--symbol TSLA|QQQ|VOO] [--ltv 50] [--cap auto|<tokens>] [--supply 10000]
                         [--safety 1] [--bell <C...>] [--reference auto|pyth|chain|none] [--dry] [--fresh]`;

const num = (name: string, v: string, lo: number, hi: number) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`--${name} must be a number from ${lo} to ${hi} (got "${v}")`);
  return n;
};

/** Parses and checks the command line. Throws with a readable message on a bad value. */
export function parsePoolArgs(argv: string[]): PoolOptions {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    symbol: { type: "string", default: "TSLA" },
    ltv: { type: "string", default: "50" },
    cap: { type: "string", default: "auto" },
    supply: { type: "string", default: "10000" },
    safety: { type: "string", default: "1" },
    bell: { type: "string", default: LIVE.bell },
    reference: { type: "string", default: "auto" },
    dry: { type: "boolean", default: false },
    fresh: { type: "boolean", default: false },
  } });
  const symbol = values.symbol.toUpperCase();
  const feedId = SYMBOL_FEEDS[symbol];
  if (feedId === undefined) throw new Error(`--symbol must be one Weekend Bell trades: ${Object.keys(SYMBOL_FEEDS).join(", ")} (got "${values.symbol}")`);
  if (!/^C[A-Z2-7]{55}$/.test(values.bell)) throw new Error(`--bell must be a contract id (C..., 56 characters)`);
  const reference = values.reference as ReferenceSource;
  if (!["auto", "pyth", "chain", "none"].includes(reference)) throw new Error(`--reference must be auto, pyth, chain or none`);
  return {
    symbol, feedId,
    ltvPct: num("ltv", values.ltv, 1, 95),
    cap: values.cap === "auto" ? "auto" : Math.floor(num("cap", values.cap, 1, 1e9)),
    supply: num("supply", values.supply, 1, 1_000_000),
    safety: num("safety", values.safety, 1, 100),
    bell: values.bell, reference, dry: values.dry, fresh: values.fresh,
  };
}

/** Refuses to write to a live instance: pool:create creates its own contracts and only reads the live ones. */
export function assertNotLive(contractId: string, what: string) {
  if (LIVE_IDS.has(contractId)) throw new Error(`refusing to write to live instance ${contractId} (${what})`);
}

/**
 * Blend's factors for a collateral factor of `ltvPct`: the stock reserve's `c_factor`, the USDC reserve's
 * `l_factor` and the loan-to-value the guard's check uses (c × l, bps), as Blend's borrow limit does.
 */
export function reserveFactors(ltvPct: number) {
  const stockC = Math.round(ltvPct * FACTOR_ONE / 100);
  const ltvBps = Math.floor(stockC * USDC_L_FACTOR / FACTOR_ONE / (FACTOR_ONE / 10_000));
  return { stockC, usdcL: USDC_L_FACTOR, ltvBps };
}

/** Guard v2.2 `rules::coc_capacity`: the most borrowing a forecast backs when one step costs `cost` (7 decimals). */
export function capacityFrom(cost: bigint, stepBps = STEP_BPS, safetyBps = 10_000) {
  if (cost <= 0n || stepBps <= 0 || safetyBps <= 0) return 0n;
  return cost * BPS * BPS / (BigInt(stepBps) * BigInt(safetyBps));
}

/** Guard v2.2 `rules::coc_required`: what one step could extract (rounded up). */
export function requiredFor(secured: bigint, ltvBps: number, stepBps = STEP_BPS, safetyBps = 10_000) {
  const den = BPS * BPS * BPS;
  return (secured * BigInt(ltvBps) * BigInt(stepBps) * BigInt(safetyBps) + den - 1n) / den;
}

/**
 * Supply cap (whole tokens) for the stock reserve: `cap` if given, else the largest cap whose borrowing
 * (cap × price × LTV) fits `capacity` (at least 1 token). Without a capacity (no open market), 10 tokens.
 */
export function chooseCap(cap: number | "auto", capacity: bigint | undefined, price: bigint, ltvBps: number) {
  if (cap !== "auto") return { cap, why: "given with --cap" };
  if (capacity === undefined || price <= 0n) return { cap: 10, why: "no open live market to size it from yet: 10 tokens" };
  // borrowing = cap × price × ltv / 10_000 ≤ capacity  (7-decimal USD both sides)
  const n = capacity * BPS / (price * BigInt(ltvBps));
  return { cap: Math.max(1, Number(n)), why: n >= 1n ? "the most the forecast's capacity backs" : "capacity is under one token's borrowing: 1 token" };
}

/** Collateral value the pool accepts (`CocConfig.secured`): the supply cap at the reference price, 7 decimals. */
export const securedFor = (capTokens: number, price: bigint) => BigInt(capTokens) * price;

/** Guard config fields as the live guard reports them (`config()`), for copying into a new guard. */
export interface GuardConfig {
  max_age: bigint; mark_max_age: bigint; ref_max_age: bigint; band_bps: number; policy: unknown; max_move_bps: number;
  min_interval: bigint; fri_close: bigint; mon_open: bigint; min_publishers: number; resolution: number;
}

/** The copy-paste snippets for reading the guarded price of `token` from `guard`. */
export function snippets(guard: string, token: string, symbol: string) {
  const rust = `// Cargo.toml: soroban-sdk = "30" (or use the sep-40-oracle crate's PriceFeedClient: same types)
use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData { pub price: i128, pub timestamp: u64 }
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset { Stellar(Address), Other(Symbol) }

#[contractclient(name = "Sep40Client")]
pub trait Sep40 { fn lastprice(env: Env, asset: Asset) -> Option<PriceData>; }

/// wb${symbol} in USD, 7 decimals; None = no price you should lend on: pause new borrows.
pub fn stock_price(env: &Env) -> Option<PriceData> {
    let guard = Address::from_str(env, "${guard}");
    let token = Address::from_str(env, "${token}");
    let p = Sep40Client::new(env, &guard).lastprice(&Asset::Stellar(token))?;
    // Blend's rule: refuse a price older than 24 h (weekends and holidays are held, with their true timestamp)
    if env.ledger().timestamp().saturating_sub(p.timestamp) > 24 * 3600 { return None; }
    Some(p)
}`;
  const ts = `// npm i @stellar/stellar-sdk
import { Address, Contract, Networks, TransactionBuilder, Account, rpc, scValToNative, xdr, nativeToScVal } from "@stellar/stellar-sdk";
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const asset = xdr.ScVal.scvVec([nativeToScVal("Stellar", { type: "symbol" }), new Address("${token}").toScVal()]);
const tx = new TransactionBuilder(new Account("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7", "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
  .addOperation(new Contract("${guard}").call("lastprice", asset)).setTimeout(30).build();
const sim = await server.simulateTransaction(tx);            // a read: nothing is signed or sent
const p = rpc.Api.isSimulationSuccess(sim) && sim.result ? scValToNative(sim.result.retval) : null;
console.log(p ? { usd: Number(p.price) / 1e7, at: new Date(Number(p.timestamp) * 1000) } : "no price: pause");`;
  const cli = `stellar contract invoke --network testnet --source-account GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU --send=no \\
  --id ${guard} -- lastprice --asset '{"Stellar":"${token}"}'`;
  return { rust, ts, cli };
}

/** Dollars from a 7-decimal amount, for printing. */
export const usd = (v: bigint | undefined | null) => (v === undefined || v === null ? "none" : `$${(Number(v) / 1e7).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
