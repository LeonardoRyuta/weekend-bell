// What each symbol is called on screen and where its practice price comes from.
// Practice rounds settle on Hyperliquid's 24/7 perps (the close of the 1-minute candle at the round's
// end). They are never called QQQ or VOO: those are the live weekend symbols, priced by Pyth.
// deployments.sandbox.json may carry the same facts per symbol ({ symbol, name, hlCoin | coin }); the
// file wins over this table. Pure; tested in symbols.test.ts.

import type { Deployments } from './types';

export interface SymbolInfo {
  /** Consumer name: "Tesla", "Nasdaq 100". */
  name: string;
  /** Hyperliquid coin for practice prices ("xyz:TSLA"), when it has one. */
  hlCoin?: string;
  /** Plain note on what the practice price is ("Tesla perp", "tracks Nasdaq-100"). */
  note?: string;
}

const KNOWN: Record<string, SymbolInfo> = {
  TSLA: { name: 'Tesla', hlCoin: 'xyz:TSLA', note: 'Tesla perp' },
  US100: { name: 'Nasdaq 100', hlCoin: 'xyz:XYZ100', note: 'tracks Nasdaq-100' },
  US500: { name: 'S&P 500', hlCoin: 'xyz:SP500', note: 'tracks S&P 500' },
};

type RawSymbol = { symbol?: unknown; name?: unknown; label?: unknown; hlCoin?: unknown; coin?: unknown; hl?: unknown; note?: unknown; source?: unknown };

const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);

/** Symbol facts from the deployment file, falling back to the table above. */
export function symbolInfo(symbol: string, d?: Pick<Deployments, 'symbols'>): SymbolInfo {
  const base = KNOWN[symbol.toUpperCase()] ?? { name: symbol };
  const list = Array.isArray(d?.symbols) ? (d!.symbols as RawSymbol[]) : [];
  const raw = list.find((s) => str(s?.symbol)?.toUpperCase() === symbol.toUpperCase());
  if (!raw) return base;
  const src = raw.source && typeof raw.source === 'object' ? (raw.source as RawSymbol) : {};
  const hl = str(raw.hlCoin) ?? str(raw.coin) ?? str(raw.hl) ?? str(src.coin) ?? str(src.hlCoin);
  return {
    // A file name that is just the ticker ("US100") loses to the friendlier table name.
    name: [str(raw.name), str(raw.label)].find((n) => n && n.toUpperCase() !== symbol.toUpperCase() && !n.includes('(')) ?? base.name,
    hlCoin: hl ?? base.hlCoin,
    note: str(raw.note) ?? base.note,
  };
}

/** Symbols the deployment lists, in its order. */
export function deploymentSymbols(d?: Pick<Deployments, 'symbols'>): string[] {
  const list = Array.isArray(d?.symbols) ? (d!.symbols as RawSymbol[]) : [];
  return list.map((s) => str(s?.symbol)).filter((s): s is string => !!s);
}

/** Consumer name for a known symbol, or undefined. */
export const knownName = (symbol: string): string | undefined => KNOWN[symbol.toUpperCase()]?.name;
