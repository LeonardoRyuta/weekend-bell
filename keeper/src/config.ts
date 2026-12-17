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

export const STELLAR_CLI =
  process.env.STELLAR_CLI ?? "~/tools/stellar-cli-30.0.1/stellar.exe";

export const TOKEN_CODE = "USDC";
export const TOKEN_DECIMALS = 7;
export const ONE = 10_000_000n; // 1 token in base units

export const FEEDS: Record<string, number> = { TSLA: 1435, QQQ: 1363, VOO: 1472 };
export const DEFAULT_EDGES_BPS = [-600, -400, -250, -150, -50, 50, 150, 250, 400, 600];

export const IDENTITIES = ["wb-admin", "wb-funder", "wb-alice", "wb-bob", "wb-carol"] as const;
export const BOTS = ["wb-alice", "wb-bob", "wb-carol"] as const;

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
  const secret = execFileSync(STELLAR_CLI, ["keys", "show", n], { encoding: "utf8" }).trim();
  const kp = Keypair.fromSecret(secret);
  kpCache.set(n, kp);
  return kp;
}

export function address(name: string): string {
  return keypair(name).publicKey();
}

export function identityExists(name: string): boolean {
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

export function pythKey(): string {
  const k = process.env.PYTH_API_KEY?.trim();
  if (!k) throw new Error("PYTH_API_KEY is not set (export PYTH_API_KEY=$(cat <keyfile>))");
  return k;
}

export function hasPythKey() {
  return !!process.env.PYTH_API_KEY?.trim();
}
