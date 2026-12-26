// Read-only scan of Stellar MAINNET price oracles for stock and ETF prices while US markets are shut.
// `npm run scan:mainnet` -> docs/mainnet-scan.json (derived rows) and a printed table.
//
// Simulations only (Soroban RPC simulateTransaction with an unfunded dummy source): no keys, no transactions.
// RPC: a public mainnet Soroban RPC from developers.stellar.org/docs/data/apis/rpc/providers; override with SCAN_RPC_URL.
// Pyth is deliberately not read here (its terms forbid committing its data).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  Account, Address, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { ageHours, insideClosure, looksLikeStock, toSeconds } from "./scan-window.ts";

const RPC_URL = process.env.SCAN_RPC_URL ?? "https://mainnet.sorobanrpc.com";
const PASSPHRASE = "Public Global Stellar Network ; September 2015";
const DUMMY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"; // never funded, never signs
const server = new rpc.Server(RPC_URL);
const OUT = join(import.meta.dirname, "..", "docs", "mainnet-scan.json");
const STELLAR_DOCS = "https://developers.stellar.org/docs/data/oracles/oracle-providers";

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const str = (s: string) => nativeToScVal(s, { type: "string" });
const vec = (...v: xdr.ScVal[]) => xdr.ScVal.scvVec(v);
const other = (s: string) => vec(sym("Other"), sym(s));
const stellarAsset = (a: string) => vec(sym("Stellar"), new Address(a).toScVal());
const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" ? JSON.stringify(e) : String(e))
  .split("\n")[0].slice(0, 160);
/** Names for the contract errors the scan meets (Band: StandardReferenceError in its contract spec). */
const explain = (oracle: string, msg: string) =>
  oracle === "Band Protocol" && /Error\(Contract, #1\)/.test(msg) ? `NoRefDataError (${msg})` : msg;

async function view<T = unknown>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = new TransactionBuilder(new Account(DUMMY, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(60).build();
  for (let i = 1; ; i++) {
    try {
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
      const rv = sim.result?.retval;
      return (rv ? scValToNative(rv) : undefined) as T;
    } catch (e) {
      const msg = errText(e);
      if (i >= 4 || msg.startsWith("HostError")) throw new Error(msg, { cause: e }); // a contract answer, not a network hiccup
      await new Promise((r) => setTimeout(r, 1500 * 2 ** (i - 1)));
    }
  }
}

interface Row {
  oracle: string; contract: string; source: string; asset: string; role: "stock" | "control" | "search";
  listed: boolean; price: string | null; decimals: number | null; timestamp: string | null;
  ageHours: number | null; insideClosure: boolean | null; note: string | null; error: string | null;
}
const rows: Row[] = [];
const nowMs = Date.now();
const fmt = (raw: bigint, dec: number) => {
  const neg = raw < 0n, a = neg ? -raw : raw, d = 10n ** BigInt(dec);
  const frac = (a % d).toString().padStart(dec, "0").slice(0, 6).replace(/0+$/, "");
  return `${neg ? "-" : ""}${a / d}${frac ? `.${frac}` : ""}`;
};
function push(base: Omit<Row, "price" | "decimals" | "timestamp" | "ageHours" | "insideClosure" | "error" | "note">,
  got?: { raw: bigint; dec: number; ts: number } | { error: string } | { note: string }) {
  const r: Row = { ...base, price: null, decimals: null, timestamp: null, ageHours: null, insideClosure: null, note: null, error: null };
  if (got && "raw" in got) {
    const ts = toSeconds(got.ts);
    Object.assign(r, { price: fmt(got.raw, got.dec), decimals: got.dec, timestamp: new Date(ts * 1000).toISOString(),
      ageHours: ageHours(ts, nowMs), insideClosure: insideClosure(ts) });
  } else if (got && "error" in got) r.error = explain(base.oracle, got.error);
  else if (got && "note" in got) r.note = got.note;
  rows.push(r);
  console.log(`  ${r.asset.padEnd(14)} ${r.role.padEnd(8)} listed=${r.listed ? "yes" : "no "} ${r.price ?? ""} ${r.timestamp ?? ""} ${r.ageHours ?? ""}${r.ageHours !== null ? "h" : ""} ${r.error ?? r.note ?? ""}`);
}

/** A SEP-40 oracle (Reflector, RedStone's SEP-40 wrapper): list assets(), read stocks found plus controls. */
async function sep40(oracle: string, contract: string, source: string, controls: string[]) {
  console.log(`\n${oracle} ${contract}`);
  let assets: [string, string][]; // scValToNative of Asset: ["Other", "BTC"] or ["Stellar", "C..."]
  let dec: number;
  try {
    assets = await view(contract, "assets");
    dec = Number(await view(contract, "decimals"));
  } catch (e) { push({ oracle, contract, source, asset: "assets()", role: "search", listed: false }, { error: errText(e) }); return; }
  // Name each asset: a symbol, or a Stellar token's SAC symbol ("CODE:ISSUER") via its symbol() view.
  const named: { name: string; arg: xdr.ScVal }[] = [], unnamed: string[] = [];
  for (const a of assets) {
    if (a[0] === "Other") named.push({ name: a[1], arg: other(a[1]) });
    else {
      let name = a[1];
      try { name = String(await view(a[1], "symbol")); } catch { unnamed.push(a[1]); }
      named.push({ name, arg: stellarAsset(a[1]) });
    }
  }
  const all = named.map((n) => n.name);
  console.log(`  ${all.length} assets: ${all.join(" ")}`);
  const stocks = named.filter((n) => looksLikeStock(n.name.split(":")[0]));
  if (!stocks.length) {
    push({ oracle, contract, source, asset: "stocks/ETFs", role: "search", listed: false },
      { note: `none of ${all.length} assets is a stock or ETF: ${all.join(", ")}` +
        (unnamed.length ? ` (${unnamed.length} token contracts answer no symbol(), so are listed by address)` : "") });
  }
  const pick = [...stocks.map((s) => ({ ...s, role: "stock" as const })),
    ...controls.map((c) => named.find((n) => n.name === c || n.name.split(":")[0] === c)).filter((n) => n !== undefined)
      .map((n) => ({ ...n, role: "control" as const }))];
  for (const p of pick) {
    try {
      const pd = await view<{ price: bigint; timestamp: bigint } | undefined>(contract, "lastprice", p.arg);
      push({ oracle, contract, source, asset: p.name, role: p.role, listed: true },
        pd ? { raw: BigInt(pd.price), dec, ts: Number(pd.timestamp) } : { note: "lastprice returned None" });
    } catch (e) { push({ oracle, contract, source, asset: p.name, role: p.role, listed: true }, { error: errText(e) }); }
  }
}

/** RedStone's multi-feed adapter: read_price_data_for_feed(feed_id). Prices carry 8 decimals; timestamps are ms. */
async function redstoneAdapter(contract: string, source: string, feeds: { id: string; role: Row["role"] }[]) {
  const oracle = "RedStone adapter";
  console.log(`\n${oracle} ${contract}`);
  for (const f of feeds) {
    try {
      const pd = await view<{ price: bigint; package_timestamp: bigint; write_timestamp: bigint }>(contract, "read_price_data_for_feed", str(f.id));
      push({ oracle, contract, source, asset: f.id, role: f.role, listed: true }, { raw: BigInt(pd.price), dec: 8, ts: Number(pd.package_timestamp) });
      if (f.role === "stock") rows[rows.length - 1].note = await unchangedSince(contract, f.id, BigInt(pd.price));
    } catch (e) { push({ oracle, contract, source, asset: f.id, role: f.role, listed: false }, { error: errText(e) }); }
  }
}

/** From the adapter's stored history: since when the latest price has been the same value (a re-stamped print). */
async function unchangedSince(contract: string, feed: string, price: bigint) {
  try {
    const h = await view<{ price: bigint; package_timestamp: bigint }[]>(contract, "read_price_history", str(feed), nativeToScVal(10, { type: "u32" }));
    const sorted = [...h].sort((x, y) => Number(x.package_timestamp - y.package_timestamp));
    let i = sorted.length - 1;
    while (i > 0 && BigInt(sorted[i - 1].price) === price) i--;
    const first = new Date(toSeconds(Number(sorted[i].package_timestamp)) * 1000).toISOString();
    return `read_price_history(${feed}, 10): the same value since ${first} (${sorted.length - i} of ${sorted.length} stored prints)`;
  } catch (e) { return `read_price_history failed: ${errText(e)}`; }
}

/** Band's standard reference: get_reference_data([(base, "USD")]), 18-decimal rate, base timestamp in seconds. */
async function band(contract: string, source: string, bases: { id: string; role: Row["role"] }[]) {
  const oracle = "Band Protocol";
  console.log(`\n${oracle} ${contract}`);
  for (const b of bases) {
    try {
      const out = await view<{ rate: bigint; last_updated_base: bigint }[]>(contract, "get_reference_data", vec(vec(sym(b.id), sym("USD"))));
      push({ oracle, contract, source, asset: `${b.id}/USD`, role: b.role, listed: true }, { raw: BigInt(out[0].rate), dec: 18, ts: Number(out[0].last_updated_base) });
    } catch (e) { push({ oracle, contract, source, asset: `${b.id}/USD`, role: b.role, listed: false }, { error: errText(e) }); }
  }
}

/** Chainlink's Stellar proxy: latest_round(feed_id, 18). Feed ids from Chainlink's published Stellar feed list. */
async function chainlink(contract: string, source: string) {
  const oracle = "Chainlink";
  console.log(`\n${oracle} ${contract}`);
  const list = "https://docs.chain.link/files/json/feeds-stellar-mainnet.json";
  let feeds: { name: string; proxyAddress: string; docs?: { assetClass?: string; baseAsset?: string } }[];
  try { feeds = await (await fetch(list)).json() as typeof feeds; } catch (e) {
    push({ oracle, contract, source, asset: "feed list", role: "search", listed: false }, { error: errText(e) }); return;
  }
  const stocks = feeds.filter((f) => looksLikeStock(f.docs?.baseAsset ?? f.name.split(" ")[0]) || /equit|stock|etf/i.test(f.docs?.assetClass ?? ""));
  if (!stocks.length) {
    push({ oracle, contract, source, asset: "stocks/ETFs", role: "search", listed: false },
      { note: `none of ${feeds.length} published Stellar feeds is a stock or ETF: ${feeds.map((f) => f.name).join(", ")}` });
  }
  const pick = [...stocks.map((f) => ({ f, role: "stock" as const })), ...feeds.filter((f) => f.name === "BTC / USD").map((f) => ({ f, role: "control" as const }))];
  for (const { f, role } of pick) {
    try {
      const id = xdr.ScVal.scvBytes(Buffer.from(f.proxyAddress.replace(/^0x/, ""), "hex"));
      const r = await view<{ answer: bigint; timestamp: bigint }>(contract, "latest_round", id, nativeToScVal(18, { type: "u32" }));
      push({ oracle, contract, source, asset: f.name.replace(/ /g, ""), role, listed: true }, { raw: BigInt(r.answer), dec: 18, ts: Number(r.timestamp) });
    } catch (e) { push({ oracle, contract, source, asset: f.name, role, listed: true }, { error: errText(e) }); }
  }
}

async function main() {
  console.log(`Mainnet oracle scan via ${RPC_URL} at ${new Date(nowMs).toISOString()} (read-only simulations)`);
  const latest = await server.getLatestLedger();
  await sep40("Reflector (Stellar DEX)", "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M", STELLAR_DOCS, ["native"]);
  await sep40("Reflector (CEX & DEX)", "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
    "https://github.com/reflector-network/reflector-contract (README)", ["BTC"]);
  await sep40("Reflector (fiat FX)", "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC", STELLAR_DOCS, ["EUR"]);
  await sep40("RedStone SEP-40", "CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF",
    "https://github.com/redstone-finance/redstone-oracles-monorepo (stellar-connector/deployments, redstone_sep_40-id.mainnet)", ["native"]);
  await redstoneAdapter("CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG",
    "https://github.com/redstone-finance/redstone-oracles-monorepo (relayer-manifests-non-evm/stellarMultiFeed.json)",
    [{ id: "SPXU", role: "stock" }, { id: "TSLA", role: "search" }, { id: "BTC", role: "control" }]);
  await band("CCQXWMZVM3KRTXTUPTN53YHL272QGKF32L7XEDNZ2S6OSUFK3NFBGG5M", STELLAR_DOCS,
    [...["TSLA", "AAPL", "NVDA", "SPY", "QQQ"].map((id) => ({ id, role: "stock" as const })), { id: "XLM", role: "control" }]);
  await chainlink("CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ", "https://docs.chain.link/data-feeds/stellar");
  const out = {
    scannedAt: new Date(nowMs).toISOString(), ledger: latest.sequence, rpc: RPC_URL, network: PASSPHRASE,
    closure: { lastClose: "2026-12-24T18:00:00Z (Thu 24 Dec early close; Fri 25 Dec holiday)", nextOpen: "2026-12-28T14:30:00Z" },
    notScanned: [
      { oracle: "DIA", why: "no mainnet contract listed on developers.stellar.org oracle-providers (testnet only)" },
      { oracle: "Pyth", why: "excluded on purpose: its terms do not allow committing its data" },
    ],
    rows,
  };
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(`\nwrote ${rows.length} rows to docs/mainnet-scan.json (ledger ${latest.sequence})`);
}

main().catch((e: unknown) => { console.error(errText(e)); process.exit(1); });
