// `npm run grade`: grade settled Weekend Bell markets on the on-chain grader (contracts/wb-grader).
//
//   npm run grade                          grade every settled live market of both bells not graded yet, then print the tallies
//   npm run grade -- --bell v3 --market 2  grade one market (bell: v2 | v3 | a contract id)
//   npm run grade -- --dry                 simulate only, send nothing
//   npm run grade -- --read                print grades and tallies only
//
// `grade` is permissionless: the signer is a fresh friendbot account each run (or GRADER_SECRET if set).
// Testnet only. Reads contract ids from contracts/wb-grader/deployment.testnet.json.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account, BASE_FEE, Contract, Keypair, nativeToScVal, rpc, scValToNative, TransactionBuilder, xdr,
} from "@stellar/stellar-sdk";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dep = JSON.parse(readFileSync(join(ROOT, "contracts/wb-grader/deployment.testnet.json"), "utf8")) as {
  contractId: string; bells: Record<string, string>;
};
const RPC_URL = process.env.WB_RPC_URL ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const server = new rpc.Server(RPC_URL);
const DUMMY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const ERRORS: Record<number, string> = {
  1: "UnknownBell", 2: "NotFound", 3: "NotSettled", 4: "Replay", 5: "ForecastUnavailable", 6: "BadMarket", 7: "BadParams",
};

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const bellOf = (b: string) => dep.bells[b] ?? b;

const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const addr = (a: string) => nativeToScVal(a, { type: "address" });
const sym = (s: string) => nativeToScVal(s, { type: "symbol" });
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

async function simulate(contractId: string, method: string, args: xdr.ScVal[], source = DUMMY) {
  const acct = source === DUMMY ? new Account(DUMMY, "0") : await server.getAccount(source);
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(120).build();
  return { tx, sim: await server.simulateTransaction(tx) };
}

async function view<T>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const { sim } = await simulate(contractId, method, args);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error.split("\n")[0]}`);
  const rv = sim.result?.retval;
  return (rv ? scValToNative(rv) : undefined) as T;
}

function contractError(e: string): string {
  const m = /Error\(Contract, #(\d+)\)/.exec(e);
  return m ? `#${m[1]} ${ERRORS[Number(m[1])] ?? ""}`.trim() : e.split("\n")[0].slice(0, 160);
}

let signer: Keypair | undefined;
async function getSigner(): Promise<Keypair> {
  if (signer) return signer;
  if (process.env.GRADER_SECRET) return (signer = Keypair.fromSecret(process.env.GRADER_SECRET));
  signer = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org?addr=${signer.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot: ${r.status} ${(await r.text()).slice(0, 200)}`);
  for (let i = 0; i < 15; i++) {
    try { await server.getAccount(signer.publicKey()); break; } catch { await new Promise((s) => setTimeout(s, 2000)); }
  }
  console.log(`signer: fresh friendbot account ${signer.publicKey()}`);
  return signer;
}

interface Grade {
  symbol: string; market_id: number; bell_version: number; ref_price: bigint; forecast: bigint; open_price: bigint;
  forecast_bps: bigint; gap_bps: bigint; forecast_err_bps: bigint; close_err_bps: bigint; beat_close: boolean; scored: boolean;
  open_ts_us: bigint;
}
interface Market { status: [string] | string; replay: boolean; symbol: string; open_ts_us: bigint }

const line = (bell: string, g: Grade) =>
  `  ${bell} #${g.market_id} ${g.symbol.padEnd(5)} open ${new Date(Number(g.open_ts_us / 1000n)).toISOString().slice(0, 10)}  ` +
  `forecast ${g.forecast_bps >= 0n ? "+" : ""}${g.forecast_bps} bps, actual ${g.gap_bps >= 0n ? "+" : ""}${g.gap_bps} bps  ` +
  `err: forecast ${g.forecast_err_bps} / Friday close ${g.close_err_bps} bps  ` +
  (g.scored ? (g.beat_close ? "forecast beat close" : "close beat or tied forecast") : "NOT SCORED (no trades)");

async function gradeOne(bellName: string, id: number, dry: boolean): Promise<void> {
  const bell = bellOf(bellName);
  const existing = await view<Grade | undefined>(dep.contractId, "grade_of", addr(bell), u32(id));
  if (existing) { console.log(`${line(bellName, existing)}  (already graded)`); return; }
  const source = dry ? DUMMY : (await getSigner()).publicKey();
  const { tx, sim } = await simulate(dep.contractId, "grade", [addr(bell), u32(id)], source);
  if (rpc.Api.isSimulationError(sim)) { console.log(`  ${bellName} #${id}: refused ${contractError(sim.error)}`); return; }
  const g = scValToNative(sim.result!.retval) as Grade;
  if (dry) { console.log(`${line(bellName, g)}  (dry run)`); return; }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(signer!);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`send ${bellName} #${id}: ${sent.errorResult?.toXDR("base64")}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 });
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`tx ${sent.hash} ${res.status}`);
  console.log(`${line(bellName, g)}\n    grade tx ${sent.hash}`);
}

async function settledMarkets(bellName: string): Promise<number[]> {
  const bell = bellOf(bellName);
  const n = await view<number>(bell, "market_count");
  const out: number[] = [];
  for (let id = 0; id < n; id++) {
    const m = await view<Market>(bell, "get_market", u32(id));
    const status = Array.isArray(m.status) ? m.status[0] : m.status;
    if (status === "Settled" && !m.replay) out.push(id);
  }
  return out;
}

async function tallies(): Promise<void> {
  const symbols = await view<string[]>(dep.contractId, "symbols");
  console.log(`\ngrader ${dep.contractId}`);
  for (const s of symbols ?? []) {
    console.log(`  record(${s}) ${show(await view(dep.contractId, "record", sym(s)))}`);
  }
  console.log(`  scorecard() ${show(await view(dep.contractId, "scorecard"))}`);
}

async function main() {
  const dry = flag("dry");
  if (flag("read")) {
    for (const s of (await view<string[]>(dep.contractId, "symbols")) ?? []) {
      for (const g of await view<(Grade & { bell: string })[]>(dep.contractId, "grades", sym(s))) {
        const name = Object.entries(dep.bells).find(([, c]) => c === g.bell)?.[0] ?? g.bell;
        console.log(line(name, g));
      }
    }
  } else if (opt("market") !== undefined) {
    await gradeOne(opt("bell") ?? "v3", Number(opt("market")), dry);
  } else {
    for (const name of Object.keys(dep.bells)) {
      const ids = await settledMarkets(name);
      console.log(`${name} ${bellOf(name)}: settled live markets ${ids.length ? ids.join(", ") : "none"}`);
      for (const id of ids) await gradeOne(name, id, dry);
    }
  }
  await tallies();
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
