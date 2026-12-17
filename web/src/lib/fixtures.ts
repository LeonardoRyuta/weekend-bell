// Real signed Pyth messages archived in ../fixtures/pyth. Only the small `meta` block is
// bundled up front; the signed open message is loaded on demand when someone settles.

export interface FixtureMeta {
  name: string;
  symbol: string;
  feed_id: number;
  ref_date: string;
  open_date: string;
  ref_ts_us: number;
  open_ts_us: number;
  ref_price: number;
  open_price: number;
  exponent: number;
  gap_bps: number;
  open_session: string;
}

interface SignedMessage {
  timestamp_us: number;
  payload_hex: string;
}

const metas = import.meta.glob<FixtureMeta>('../../../fixtures/pyth/[A-Z]*_*.json', { eager: true, import: 'meta' });
// Full files are served as static assets and fetched only when needed.
const urls = import.meta.glob<string>('../../../fixtures/pyth/[A-Z]*_*.json', { query: '?url', import: 'default' });

async function loadFile(name: string): Promise<{ open: SignedMessage; reference: SignedMessage }> {
  const p = Object.keys(urls).find((k) => k.endsWith(`/${name}.json`));
  if (!p) throw new Error(`No archived Pyth message for ${name}`);
  const res = await fetch(await urls[p]());
  if (!res.ok) throw new Error(`Could not load the archived Pyth message ${name}`);
  return res.json();
}

export const FIXTURES: FixtureMeta[] = Object.values(metas)
  .filter((m) => m && m.open_session === 'regular' && m.ref_price > 0 && m.open_price > 0)
  .sort((a, b) => a.open_ts_us - b.open_ts_us);

/** The archived fixture for a market, matched on symbol and the exact open timestamp. */
export function findFixture(symbol: string, openTsUs: bigint): FixtureMeta | undefined {
  return FIXTURES.find((f) => f.symbol === symbol && BigInt(f.open_ts_us) === openTsUs);
}

export async function loadOpenPayload(name: string): Promise<string> {
  return (await loadFile(name)).open.payload_hex;
}

export async function loadRefPayload(name: string): Promise<string> {
  return (await loadFile(name)).reference.payload_hex;
}

/** Realised gaps for a symbol (bps), oldest first: used for the mock prior and history strip. */
export function gapHistory(symbol: string): number[] {
  return FIXTURES.filter((f) => f.symbol === symbol).map((f) => f.gap_bps);
}
