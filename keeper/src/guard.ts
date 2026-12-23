// Weekend Guard client (SDK, no Stellar CLI): Pyth refresh, weekend-mark snapshots, verdicts.
// Same calls as contracts/weekend-guard/scripts/guard-keeper.mjs, usable from the live tick with env keys.
// The signed Pyth message goes straight into the transaction; it is never written to disk or printed.
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { pythKeys } from "./config.ts";
import { KEY_REJECTED, activePythKey, pythPost } from "./pyth.ts";
import { invoke, simulateRaw, sv, view } from "./soroban.ts";
import { GuardDeployment } from "./commands/ttl.ts";

/** Exactly the guard keeper's request: the guard's parser accepts these properties, one message for all feeds. */
const GUARD_PROPERTIES = ["price", "exponent", "publisherCount", "marketSession"];

export class PythHttpError extends Error {
  constructor(public status: number) { super(`Pyth HTTP ${status}`); }
}

/**
 * Newest signed message (leEcdsa hex) carrying every feed id, with the first key Pyth accepts (PYTH_API_KEY, then
 * PYTH_API_KEY_2). Throws PythHttpError on HTTP errors.
 */
export async function fetchGuardUpdate(feedIds: number[], fetchImpl: typeof fetch = fetch): Promise<string> {
  const r = await pythPost("/v1/latest_price", {
    priceFeedIds: feedIds, properties: GUARD_PROPERTIES, formats: ["leEcdsa"],
    channel: "fixed_rate@200ms", jsonBinaryEncoding: "hex", parsed: false,
  }, fetchImpl);
  if (!r.ok) throw new PythHttpError(r.status);
  const j = (await r.json()) as { leEcdsa?: { data?: string } };
  if (!j.leEcdsa?.data) throw new Error("Pyth response has no leEcdsa payload");
  return j.leEcdsa.data;
}

/**
 * Is a Pyth key usable right now? true = a latest_price request succeeded with one of the configured keys,
 * false = every key was rejected (401/402/403), null = no key configured. Network trouble or 5xx counts as
 * true-but-unverified: we can't tell, so we keep trying. The detail names the key by number, never the key.
 */
export async function pythKeyState(feedId = 1435, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean | null; detail: string }> {
  const n = pythKeys().length;
  if (!n) return { ok: null, detail: "no PYTH_API_KEY" };
  const which = () => (n > 1 ? `key ${activePythKey()} of ${n}` : "key 1");
  try {
    await fetchGuardUpdate([feedId], fetchImpl);
    return { ok: true, detail: `latest_price 200 (${which()})` };
  } catch (e) {
    if (e instanceof PythHttpError && KEY_REJECTED.includes(e.status)) return { ok: false, detail: `${n > 1 ? `all ${n} keys` : "key"} rejected (HTTP ${e.status})` };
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
  /**
   * The mark `refresh_mark` would read right now: the guard's mark oracle (`mark_oracle()`) asked `lastprice` with
   * the asset's `mark_asset`, exactly as the contract does. undefined = no asset config or no published mark.
   */
  async markSource(token: string): Promise<{ price: bigint; timestamp: bigint } | undefined> {
    const [oracle, cfg] = await Promise.all([
      view<string>(this.id, "mark_oracle"),
      view<{ mark_asset: [string, string] } | null>(this.id, "asset_config", sv.addr(token)),
    ]);
    if (!cfg?.mark_asset) return undefined;
    const [kind, v] = cfg.mark_asset;
    const asset = xdr.ScVal.scvVec([sv.sym(kind), kind === "Stellar" ? sv.addr(v) : sv.sym(v)]);
    const p = await view<{ price: bigint; timestamp: bigint } | null>(oracle, "lastprice", asset);
    return p ? { price: BigInt(p.price), timestamp: BigInt(p.timestamp) } : undefined;
  }
  /** `mark_twap()` (Guard v2.1: seconds the weekend mark is averaged over); 300 when the guard has no such view (v1, v2). */
  async markTwap(): Promise<number> {
    try {
      const v = await view<bigint | number | null>(this.id, "mark_twap");
      return v === null || v === undefined ? 300 : Number(v);
    } catch { return 300; }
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
