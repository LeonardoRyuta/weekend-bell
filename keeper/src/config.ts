// Shared configuration: network constants, paths, deployments file, CLI identities.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, Networks } from "@stellar/stellar-sdk";

const here = dirname(fileURLToPath(import.meta.url));
export const KEEPER_DIR = resolve(here, "..");
export const ROOT = resolve(KEEPER_DIR, "..");
export const FIXTURES_DIR = join(ROOT, "fixtures", "pyth");
export const LIVE_FIXTURES_DIR = join(FIXTURES_DIR, "live");
// WB_DEPLOYMENTS_FILE redirects to a scratch file (then web/public is not touched)
export let DEPLOYMENTS_FILE = process.env.WB_DEPLOYMENTS_FILE ?? join(ROOT, "deployments", "testnet.json");
export let WEB_DEPLOYMENTS_FILE: string | undefined = process.env.WB_DEPLOYMENTS_FILE ? undefined : join(ROOT, "web", "public", "deployments.json");
export const DEMO_DIR = join(ROOT, ".demo");

export const DEMO_KEYS_FILE = join(DEMO_DIR, "keys.json");

/**
 * Select which deployment the commands act on:
 *  - testnet (default): deployments/testnet.json, CLI identities
 *  - sandbox:           deployments/sandbox.json (shared synthetic sandbox), CLI identities
 *  - demo:              .demo/deployment.json, throwaway keys from .demo/keys.json (no CLI needed)
 */
export function selectDeployment(name: string) {
  if (name === "testnet") return;
  if (name === "sandbox") {
    setDeploymentsFiles(join(ROOT, "deployments", "sandbox.json"), join(ROOT, "web", "public", "deployments.sandbox.json"));
  } else if (name === "demo") {
    if (!existsSync(DEMO_KEYS_FILE)) throw new Error("no .demo/keys.json: run `npm run demo` first");
    setDeploymentsFiles(join(DEMO_DIR, "deployment.json"), join(ROOT, "web", "public", "deployments.demo.json"));
    const keys = JSON.parse(readFileSync(DEMO_KEYS_FILE, "utf8")) as Record<string, { secret: string }>;
    for (const [n, k] of Object.entries(keys)) registerKeypair(n, Keypair.fromSecret(k.secret));
  } else throw new Error(`unknown deployment ${name} (testnet | sandbox | demo)`);
}

/** Point reads/writes of the deployments file elsewhere (used by `demo`). */
export function setDeploymentsFiles(file: string, webCopy?: string) {
  DEPLOYMENTS_FILE = file;
  WEB_DEPLOYMENTS_FILE = webCopy;
}
export const CONTRACT_DIR = join(ROOT, "contracts", "weekend-bell");

export const NETWORK = "testnet";
export const RPC_URL = process.env.WB_RPC_URL ?? "https://soroban-testnet.stellar.org";
export const HORIZON_URL = process.env.WB_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const PYTH_VERIFIER_TESTNET = "CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52";

/** Stellar CLI binary: `stellar` on PATH unless STELLAR_CLI is set. Only operator commands need it. */
export const STELLAR_CLI = process.env.STELLAR_CLI ?? "stellar";

export function cliAvailable(): boolean {
  try { execFileSync(STELLAR_CLI, ["--version"], { stdio: "pipe" }); return true; } catch { return false; }
}

export const TOKEN_CODE = "USDC";
export const TOKEN_DECIMALS = 7;
export const ONE = 10_000_000n; // 1 token in base units

export const FEEDS: Record<string, number> = { TSLA: 1435, QQQ: 1363, VOO: 1472 };
export const DEFAULT_EDGES_BPS = [-600, -400, -250, -150, -50, 50, 150, 250, 400, 600];
/** v3: 12 buckets with an edge at 0 bps, so "up or down" is a sum of buckets. */
export const V3_EDGES_BPS = [-600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600];

export const IDENTITIES = ["wb-admin", "wb-funder", "wb-alice", "wb-bob", "wb-carol"] as const;
export const BOTS = ["wb-alice", "wb-bob", "wb-carol"] as const;

/** A wallet run by the keeper (labelled in deployments so nobody mistakes it for an outside trader). */
export interface BotLabel { address: string; label: string; strategy: string }

export interface Deployments {
  network: string;
  rpcUrl: string;
  horizonUrl?: string;
  networkPassphrase: string;
  contractId: string;
  wasmHash: string;
  token: { contractId: string; code: string; issuer: string; decimals?: number };
  pythVerifier: string;
  admin: string;
  funder?: string;
  deployedAt: string;
  deployTx?: string;
  uploadTx?: string;
  faucet?: string;
  faucetUrl?: string;
  /** "pyth" (real verifier) or "synthetic" (mock verifier, sandbox/demo) */
  oracle?: string;
  oracleNote?: string;
  /** keeper-run wallets; their trades are labelled in the UI and docs */
  bots?: BotLabel[];
  /** rolling sandbox only */
  rolling?: boolean;
  schedule?: RollingSchedule;
  edgesBps?: number[];
  symbols?: { symbol: string; feedId: number }[];
}

/** How the rolling sandbox cycles (written to deployments/sandbox.json for the web app). */
export interface RollingSchedule {
  /** keeper run minutes (cron syntax, UTC; informational: the runner loop, not GitHub cron, fires them) */
  cron: string;
  /** what runs the cycles */
  driver: string;
  /** a new round starts every cycleSecs, at slot boundaries (:00 and :30 UTC) */
  cycleSecs: number;
  /** a round's life: it opens and settles roundSecs after the slot it started at */
  roundSecs: number;
  /** trading closes this many seconds before the round's open */
  closeBeforeOpenSecs: number;
  /** a round is only created if at least this much trading time is left */
  minTradingSecs: number;
  /** the keeper's cycle starts this long after each slot */
  runDelaySecs: number;
  note: string;
}

export function readDeployments(): Deployments {
  if (!existsSync(DEPLOYMENTS_FILE)) {
    throw new Error(`No ${DEPLOYMENTS_FILE}. Run \`npm run deploy\` first.`);
  }
  return JSON.parse(readFileSync(DEPLOYMENTS_FILE, "utf8"));
}

export function readDeploymentsPartial(): Partial<Deployments> {
  return existsSync(DEPLOYMENTS_FILE) ? JSON.parse(readFileSync(DEPLOYMENTS_FILE, "utf8")) : {};
}

export function writeDeployments(d: Partial<Deployments>) {
  for (const f of [DEPLOYMENTS_FILE, WEB_DEPLOYMENTS_FILE].filter((x): x is string => !!x)) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify(d, null, 2) + "\n");
  }
}

// ---- identities (secrets stay in the Stellar CLI keystore, read at runtime) ----
const kpCache = new Map<string, Keypair>();

/** Use an in-memory keypair for an identity name instead of the Stellar CLI keystore (used by `demo`). */
export function registerKeypair(name: string, kp: Keypair) {
  kpCache.set(cliName(name), kp);
}

export function cliName(name: string) {
  return name.startsWith("wb-") ? name : `wb-${name}`;
}

export function keypair(name: string): Keypair {
  const n = cliName(name);
  const cached = kpCache.get(n);
  if (cached) return cached;
  const fromEnv = process.env[envKeyName(n)]?.trim();
  if (fromEnv) {
    const kp = Keypair.fromSecret(fromEnv);
    kpCache.set(n, kp);
    return kp;
  }
  let secret: string;
  try {
    secret = execFileSync(STELLAR_CLI, ["keys", "show", n], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    throw new Error((e as NodeJS.ErrnoException)?.code === "ENOENT"
      ? `Stellar CLI not found ("${STELLAR_CLI}"); install it or set STELLAR_CLI. For the demo deployment use --deployment demo.`
      : `Stellar CLI identity ${n} not found (stellar keys generate ${n} --network testnet --fund)`, { cause: e });
  }
  const kp = Keypair.fromSecret(secret);
  kpCache.set(n, kp);
  return kp;
}

/** CI: the secret for identity `wb-sbx-admin` can come from env WB_SECRET_SBX_ADMIN instead of the Stellar CLI. */
export function envKeyName(name: string) {
  return `WB_SECRET_${cliName(name).slice(3).replace(/-/g, "_").toUpperCase()}`;
}

export function address(name: string): string {
  return keypair(name).publicKey();
}

export function identityExists(name: string): boolean {
  if (kpCache.has(cliName(name)) || process.env[envKeyName(name)]) return true;
  try {
    execFileSync(STELLAR_CLI, ["keys", "address", cliName(name)], { encoding: "utf8", stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

export function generateIdentity(name: string) {
  execFileSync(STELLAR_CLI, ["keys", "generate", cliName(name), "--network", NETWORK], {
    stdio: "inherit",
  });
}

/** Returns the CLI identity name for a G-address if it is one of ours. */
export function identityForAddress(g: string): string | undefined {
  for (const n of IDENTITIES) {
    try {
      if (address(n) === g) return n;
    } catch {
      /* identity missing */
    }
  }
  return undefined;
}

/** Pyth Pro keys in order of preference: PYTH_API_KEY, then the optional fallback PYTH_API_KEY_2 (never printed). */
export function pythKeys(): string[] {
  const keys = [process.env.PYTH_API_KEY, process.env.PYTH_API_KEY_2].map((k) => k?.trim()).filter((k): k is string => !!k);
  return [...new Set(keys)];
}

export function pythKey(): string {
  const k = pythKeys()[0];
  if (!k) throw new Error("PYTH_API_KEY is not set (export PYTH_API_KEY=$(cat <keyfile>))");
  return k;
}

export function hasPythKey() {
  return pythKeys().length > 0;
}
