// What this browser has paid and collected per market, so "My bets" can say "paid $10" and keep
// a short history after a collect removes the position from the contract. Keyed by contract and
// address. The contract's own events fill in "paid" when this browser has no record.

export interface LedgerEntry {
  /** Net paid in: buys minus sells (USDC). */
  paid: number;
  /** Collected or refunded (USDC), once done. */
  collected?: number;
  /** When it was collected (ms). */
  collectedAt?: number;
  /** Kept so history can be shown without reading the market again. */
  symbol?: string;
  where?: string;
  /** The collect transaction, for the receipt link. */
  hash?: string;
}

export type Ledger = Record<string, LedgerEntry>;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const keyOf = (contractId: string, address: string) => `weekend-bell.bets.v1:${contractId}:${address}`;
const storage = (): Store | null => (typeof window !== 'undefined' ? window.localStorage : null);

export function readLedger(contractId: string, address: string, store: Store | null = storage()): Ledger {
  try {
    const raw = store?.getItem(keyOf(contractId, address));
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' ? (v as Ledger) : {};
  } catch {
    return {};
  }
}

function write(contractId: string, address: string, l: Ledger, store: Store | null) {
  try {
    store?.setItem(keyOf(contractId, address), JSON.stringify(l));
  } catch {
    /* storage full or blocked: history is a nicety */
  }
}

/** Adds a buy (positive) or a sell (negative) to the net paid for a market. */
export function recordTrade(contractId: string, address: string, marketId: number, amount: number, meta: Pick<LedgerEntry, 'symbol' | 'where'> = {}, store: Store | null = storage()): void {
  const l = readLedger(contractId, address, store);
  const e = l[marketId] ?? { paid: 0 };
  l[marketId] = { ...e, ...meta, paid: Math.round((e.paid + amount) * 1e7) / 1e7 };
  write(contractId, address, l, store);
}

export function recordCollect(contractId: string, address: string, marketId: number, amount: number, meta: Pick<LedgerEntry, 'symbol' | 'where' | 'hash'> = {}, now = Date.now(), store: Store | null = storage()): void {
  const l = readLedger(contractId, address, store);
  const e = l[marketId] ?? { paid: 0 };
  l[marketId] = { ...e, ...meta, collected: amount, collectedAt: now };
  write(contractId, address, l, store);
}
