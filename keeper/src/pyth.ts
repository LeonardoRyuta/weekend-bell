// Pyth Pro (Lazer) client, signed-message parser and fixture store.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FEEDS, FIXTURES_DIR, LIVE_FIXTURES_DIR, pythKey, pythKeys } from "./config.ts";

export const PYTH_URL = process.env.PYTH_URL ?? "https://pyth-lazer.dourolabs.app";
export const PROPERTIES = [
  "price", "bestBidPrice", "bestAskPrice", "exponent", "publisherCount",
  "marketSession", "feedUpdateTimestamp", "confidence",
];
export const CHANNEL = "fixed_rate@200ms";

export interface PythResponse {
  parsed?: { timestampUs: string; priceFeeds: Record<string, unknown>[] };
  leEcdsa?: { encoding: string; data: string };
}

/** Fixture-style record (same shape as fixtures/pyth/*.json entries). */
export interface PythRecord {
  symbol: string;
  feed_id: number;
  kind: string;
  timestamp_us: number;
  channel: string;
  properties: string[];
  parsed: Record<string, unknown>;
  payload_hex: string;
}

/** HTTP statuses that mean "this key is not accepted" (expired trial, revoked, unpaid): try the next key. */
export const KEY_REJECTED = [401, 402, 403];
let preferredKey = 0;

/** Which configured key (1-based) the last successful request used; for logs and the status, never the key itself. */
export const activePythKey = () => preferredKey + 1;
/** Tests: forget which key worked last. */
export const resetPythKeyPreference = () => { preferredKey = 0; };

/**
 * POST to Pyth Pro with the first key it accepts: PYTH_API_KEY, then PYTH_API_KEY_2. A 401/402/403 moves on to
 * the next key, and the key that worked is tried first from then on. Other responses are returned as they are.
 */
export async function pythPost(path: string, body: object, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const keys = pythKeys();
  if (!keys.length) pythKey(); // throws "PYTH_API_KEY is not set"
  if (preferredKey >= keys.length) preferredKey = 0;
  let last: Response | undefined;
  for (let k = 0; k < keys.length; k++) {
    const i = (preferredKey + k) % keys.length;
    const r = await fetchImpl(`${PYTH_URL}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${keys[i]}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!KEY_REJECTED.includes(r.status)) {
      if (i !== preferredKey) console.log(`  pyth: key ${preferredKey + 1} rejected, using key ${i + 1}`);
      preferredKey = i;
      return r;
    }
    last = r;
  }
  return last!;
}

export class PythKeyRejected extends Error {
  constructor(path: string, public status: number) { super(`Pyth ${path} HTTP ${status}: every configured key was rejected`); }
}

async function post(path: string, body: object): Promise<PythResponse | null> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await pythPost(path, body);
      if (r.status === 404) return null;
      // no retry: waiting does not revive a rejected key
      if (KEY_REJECTED.includes(r.status)) throw new PythKeyRejected(path, r.status);
      if (!r.ok) throw new Error(`Pyth ${path} HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return (await r.json()) as PythResponse;
    } catch (e) {
      if (e instanceof PythKeyRejected || /PYTH_API_KEY is not set/.test(String(e))) throw e;
      lastErr = e;
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function body(feedId: number) {
  return {
    priceFeedIds: [feedId], properties: PROPERTIES, formats: ["leEcdsa"], channel: CHANNEL,
    jsonBinaryEncoding: "hex", parsed: true,
  };
}

function toRecord(symbol: string, feedId: number, kind: string, j: PythResponse): PythRecord {
  if (!j.leEcdsa?.data) throw new Error("Pyth response has no leEcdsa payload");
  const msg = decodeSigned(Buffer.from(j.leEcdsa.data, "hex"));
  return {
    symbol, feed_id: feedId, kind, timestamp_us: Number(msg.payload.timestampUs), channel: CHANNEL,
    properties: PROPERTIES, parsed: j.parsed?.priceFeeds?.[0] ?? {}, payload_hex: j.leEcdsa.data,
  };
}

export function feedIdOf(symbol: string): number {
  const f = FEEDS[symbol.toUpperCase()];
  if (!f) throw new Error(`Unknown symbol ${symbol} (known: ${Object.keys(FEEDS).join(",")})`);
  return f;
}

/** Signed message at an exact 200 ms timestamp (µs). Returns null when Pyth has none. */
export async function fetchPriceAt(symbol: string, tsUs: bigint, kind = "fetched"): Promise<PythRecord | null> {
  const fid = feedIdOf(symbol);
  const j = await post("/v1/price", { timestamp: Number(tsUs), ...body(fid) });
  return j ? toRecord(symbol.toUpperCase(), fid, kind, j) : null;
}

export async function fetchLatest(symbol: string): Promise<PythRecord> {
  const fid = feedIdOf(symbol);
  const j = await post("/v1/latest_price", body(fid));
  if (!j) throw new Error("latest_price returned 404");
  return toRecord(symbol.toUpperCase(), fid, "latest", j);
}

// ---------------- signed message parsing ----------------
export const LE_ECDSA_MAGIC = 0x4d47bde4; // bytes e4 bd 47 4d
export const PAYLOAD_MAGIC = 0x93c7d375;  // bytes 75 d3 c7 93

export interface FeedData {
  feedId: number;
  price?: bigint;
  bestBidPrice?: bigint;
  bestAskPrice?: bigint;
  exponent?: number;
  publisherCount?: number;
  marketSession?: number;
  feedUpdateTimestamp?: bigint | null;
  confidence?: bigint;
}
export interface Payload { timestampUs: bigint; channel: number; feeds: FeedData[] }
export const SESSION_NAMES = ["regular", "preMarket", "postMarket", "overNight", "closed"];

export function decodeSigned(buf: Buffer): { signature: Buffer; payload: Payload; payloadBytes: Buffer } {
  if (buf.readUInt32LE(0) !== LE_ECDSA_MAGIC) throw new Error("bad leEcdsa magic");
  const signature = buf.subarray(4, 69);
  const len = buf.readUInt16LE(69);
  const payloadBytes = buf.subarray(71, 71 + len);
  if (payloadBytes.length !== len) throw new Error("truncated payload");
  return { signature, payload: decodePayload(payloadBytes), payloadBytes };
}

export function decodePayload(p: Buffer): Payload {
  let o = 0;
  if (p.readUInt32LE(o) !== PAYLOAD_MAGIC) throw new Error("bad payload magic");
  o += 4;
  const timestampUs = p.readBigUInt64LE(o); o += 8;
  const channel = p.readUInt8(o++);
  const n = p.readUInt8(o++);
  const feeds: FeedData[] = [];
  for (let i = 0; i < n; i++) {
    const f: FeedData = { feedId: p.readUInt32LE(o) }; o += 4;
    const np = p.readUInt8(o++);
    for (let j = 0; j < np; j++) {
      const id = p.readUInt8(o++);
      switch (id) {
        case 0: f.price = p.readBigInt64LE(o); o += 8; break;
        case 1: f.bestBidPrice = p.readBigInt64LE(o); o += 8; break;
        case 2: f.bestAskPrice = p.readBigInt64LE(o); o += 8; break;
        case 3: f.publisherCount = p.readUInt16LE(o); o += 2; break;
        case 4: f.exponent = p.readInt16LE(o); o += 2; break;
        case 5: f.confidence = p.readBigUInt64LE(o); o += 8; break;
        case 9: f.marketSession = p.readInt16LE(o); o += 2; break;
        case 12: {
          const flag = p.readUInt8(o++);
          if (flag) { f.feedUpdateTimestamp = p.readBigUInt64LE(o); o += 8; } else f.feedUpdateTimestamp = null;
          break;
        }
        default: throw new Error(`unknown property id ${id}`);
      }
    }
    feeds.push(f);
  }
  return { timestampUs, channel, feeds };
}

export function describe(rec: PythRecord): string {
  const { payload } = decodeSigned(Buffer.from(rec.payload_hex, "hex"));
  const f = payload.feeds[0];
  const px = f.price !== undefined && f.exponent !== undefined ? Number(f.price) * 10 ** f.exponent : NaN;
  return `${rec.symbol} feed ${f.feedId} ts ${payload.timestampUs} ch ${payload.channel} ` +
    `session ${SESSION_NAMES[f.marketSession ?? -1] ?? f.marketSession} price ${Number.isNaN(px) ? "none" : px.toFixed(5)} pubs ${f.publisherCount}`;
}

/** Is this a usable regular-session message with a real price? */
export function isRegularWithPrice(rec: PythRecord): boolean {
  const f = decodeSigned(Buffer.from(rec.payload_hex, "hex")).payload.feeds[0];
  return f.marketSession === 0 && !!f.price && f.price > 0n;
}

// ---------------- fixtures ----------------
export interface FixtureMeta {
  name: string; symbol: string; feed_id: number; ref_date: string; open_date: string;
  ref_ts_us: number; open_ts_us: number; ref_price: number; open_price: number;
  exponent: number; gap_bps: number; open_session: string;
}
export interface Fixture { reference: PythRecord; open: PythRecord; premarket?: PythRecord; meta: FixtureMeta }

export function loadFixture(name: string): Fixture {
  const n = name.endsWith(".json") ? name : `${name}.json`;
  const f = existsSync(n) ? n : join(FIXTURES_DIR, n);
  return JSON.parse(readFileSync(f, "utf8"));
}

export function fixtureIndex(): FixtureMeta[] {
  const idx = join(FIXTURES_DIR, "index.json");
  if (existsSync(idx)) return JSON.parse(readFileSync(idx, "utf8"));
  if (!existsSync(FIXTURES_DIR)) return []; // fixtures are local-only (Pyth terms): fresh clones have none
  // index not written yet: scan files
  return readdirSync(FIXTURES_DIR)
    .filter((f) => f.endsWith(".json") && !f.startsWith("_") && f !== "index.json")
    .map((f) => JSON.parse(readFileSync(join(FIXTURES_DIR, f), "utf8")).meta)
    .filter(Boolean);
}

/** Look for an archived (fixture or live) message for symbol at exact timestamp. */
export function findArchived(symbol: string, tsUs: bigint): PythRecord | undefined {
  const dirs = [FIXTURES_DIR, LIVE_FIXTURES_DIR].filter(existsSync);
  for (const dir of dirs) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".json") || f === "index.json" || !f.toUpperCase().startsWith(symbol.toUpperCase() + "_")) continue;
      const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
      const recs: PythRecord[] = j.payload_hex ? [j] : (Object.values(j) as Partial<PythRecord>[]).filter((v): v is PythRecord => !!v?.payload_hex);
      const hit = recs.find((r) => BigInt(r.timestamp_us) === tsUs);
      if (hit) return hit;
    }
  }
  return undefined;
}

export function saveLive(rec: PythRecord): string {
  mkdirSync(LIVE_FIXTURES_DIR, { recursive: true });
  const file = join(LIVE_FIXTURES_DIR, `${rec.symbol}_${rec.timestamp_us}.json`);
  writeFileSync(file, JSON.stringify(rec, null, 1) + "\n");
  return file;
}

/**
 * Reference message: start at `tsUs`, step back 200 ms (up to `maxBackMs`) until the message is
 * regular session with a price. Returns the record and how far we stepped back.
 */
export async function fetchReference(symbol: string, tsUs: bigint, maxBackMs = 5000) {
  for (let back = 0; back <= maxBackMs; back += 200) {
    const t = tsUs - BigInt(back) * 1000n;
    const rec = findArchived(symbol, t) ?? (await fetchPriceAt(symbol, t, "reference"));
    if (rec && isRegularWithPrice(rec)) return { rec: { ...rec, kind: "reference" }, steppedBackMs: back };
    if (rec) console.log(`  ${symbol} @${t}: not usable (${describe(rec)}), stepping back 200ms`);
    else console.log(`  ${symbol} @${t}: no message, stepping back 200ms`);
  }
  throw new Error(`${symbol}: no regular-session reference within ${maxBackMs}ms before ${tsUs}`);
}
