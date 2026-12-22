// Weekend Guard client (SDK, no Stellar CLI): Pyth refresh, weekend-mark snapshots, verdicts.
// Same calls as contracts/weekend-guard/scripts/guard-keeper.mjs, usable from the live tick with env keys.
// The signed Pyth message goes straight into the transaction; it is never written to disk or printed.
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { pythKey } from "./config.ts";
import { PYTH_URL } from "./pyth.ts";
import { invoke, simulateRaw, sv, view } from "./soroban.ts";
import { GuardDeployment } from "./commands/ttl.ts";

/** Exactly the guard keeper's request: the guard's parser accepts these properties, one message for all feeds. */
const GUARD_PROPERTIES = ["price", "exponent", "publisherCount", "marketSession"];

export class PythHttpError extends Error {
  constructor(public status: number) { super(`Pyth HTTP ${status}`); }
}

/** Newest signed message (leEcdsa hex) carrying every feed id. Throws PythHttpError on HTTP errors. */
export async function fetchGuardUpdate(feedIds: number[], key = pythKey()): Promise<string> {
  const r = await fetch(`${PYTH_URL}/v1/latest_price`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      priceFeedIds: feedIds, properties: GUARD_PROPERTIES, formats: ["leEcdsa"],
      channel: "fixed_rate@200ms", jsonBinaryEncoding: "hex", parsed: false,
    }),
  });
  if (!r.ok) throw new PythHttpError(r.status);
  const j = (await r.json()) as { leEcdsa?: { data?: string } };
  if (!j.leEcdsa?.data) throw new Error("Pyth response has no leEcdsa payload");
  return j.leEcdsa.data;
}

/**
 * Is the Pyth key usable right now? true = a latest_price request succeeded, false = rejected (401/403/402),
 * null = no key configured. Network trouble or 5xx counts as true-but-unverified: we can't tell, so we keep trying.
 */
export async function pythKeyState(feedId = 1435): Promise<{ ok: boolean | null; detail: string }> {
  const key = process.env.PYTH_API_KEY?.trim();
  if (!key) return { ok: null, detail: "no PYTH_API_KEY" };
  try {
    await fetchGuardUpdate([feedId], key);
    return { ok: true, detail: "latest_price 200" };
  } catch (e) {
    if (e instanceof PythHttpError && [401, 402, 403].includes(e.status)) return { ok: false, detail: `key rejected (HTTP ${e.status})` };
    return { ok: true, detail: `unverified: ${e instanceof Error ? e.message : String(e)}` };
  }
}

const variant = (v: unknown) => (Array.isArray(v) ? String(v[0]) : v && typeof v === "object" ? Object.keys(v)[0] : String(v));

export interface Observation { price: bigint; timestamp: bigint; ts_us: bigint; publishers: number }
export interface Snapshot { price: bigint; raw: bigint; timestamp: bigint; source_ts: bigint; window: bigint }

export class WeekendGuard {
  constructor(public dep: GuardDeployment) {}
  get id() { return this.dep.guard.contractId; }
  get tokens() { return this.dep.assets; }

  async pythPrice(token: string): Promise<Observation | undefined> {
    return (await view<Observation | null>(this.id, "pyth_price", sv.addr(token))) ?? undefined;
  }
  async markSnapshot(token: string): Promise<Snapshot | undefined> {
    return (await view<Snapshot | null>(this.id, "mark_snapshot", sv.addr(token))) ?? undefined;
  }
  /** `Some(window_start)` (unix s) inside the weekend window, else undefined. */
  async weekendWindow(): Promise<bigint | undefined> {
    const w = await view<bigint | null>(this.id, "weekend_window");
    return w === null || w === undefined ? undefined : BigInt(w);
  }
  async quote(token: string): Promise<{ verdict: string; price?: bigint; timestamp?: bigint }> {
    const asset = xdr.ScVal.scvVec([sv.sym("Stellar"), sv.addr(token)]);
    const [v, p] = await view<[unknown, { price: bigint; timestamp: bigint } | null]>(this.id, "quote", asset);
    return { verdict: variant(v), price: p?.price, timestamp: p?.timestamp };
  }
  /** Oldest stored Pyth price across the guard's tokens (seconds), or undefined if any token has none. */
  async oldestPythTs(): Promise<bigint | undefined> {
    const obs = await Promise.all(this.tokens.map((a) => this.pythPrice(a.token)));
    if (obs.some((o) => !o)) return undefined;
    return obs.reduce((a, o) => (BigInt(o!.timestamp) < a ? BigInt(o!.timestamp) : a), BigInt(Number.MAX_SAFE_INTEGER));
  }

  /** Fetch the newest Pyth message for every feed and store it (`refresh`). Dry run: simulate only. */
  async refreshPyth(signer: Keypair, dryRun = false) {
    const hex = await fetchGuardUpdate(this.tokens.map((a) => a.feedId));
    if (dryRun) {
      await simulateRaw(this.id, "refresh", [sv.bytes(hex)], signer.publicKey());
      return { stored: -1, hash: "(simulated)" };
    }
    const r = await invoke<number>(this.id, "refresh", [sv.bytes(hex)], signer);
    return { stored: Number(r.value), hash: r.hash };
  }

  /** `refresh_mark(token)`: one weekend-mark snapshot (weekend window only, at most every min_interval). */
  async refreshMark(signer: Keypair, token: string, dryRun = false) {
    if (dryRun) {
      await simulateRaw(this.id, "refresh_mark", [sv.addr(token)], signer.publicKey());
      return { hash: "(simulated)" };
    }
    const r = await invoke<{ price: bigint; timestamp: bigint }>(this.id, "refresh_mark", [sv.addr(token)], signer);
    return { hash: r.hash, price: r.value?.price };
  }
}
