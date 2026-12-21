import type { ComponentType } from 'react';
import { OddsSpark } from './OddsSpark';
import { openUsd, refUsd } from '../lib/format';
import type { MarketSnapshot } from '../lib/types';

/** Props of the design lead's BellCurve (components/ui/BellCurve.tsx). */
export interface BellCurveProps {
  odds: number[];
  edgesBps: number[];
  refPrice: number;
  variant?: 'full' | 'mini' | 'rest';
  selected?: number[];
  onSelect?: (next: number[]) => void;
  expected?: number | null;
  settled?: number | null;
  winning?: number | null;
  ghostOdds?: number[] | null;
  ring?: number | string;
  refLabel?: string;
  expectedLabel?: string;
  settledLabel?: string;
  rangeName?: (i: number) => string;
  label: string;
  formatPrice?: (x: number) => string;
  className?: string;
}

// Used when the build has it; the plain odds sparkline otherwise.
const mods = import.meta.glob<{ BellCurve?: ComponentType<BellCurveProps> }>('./ui/BellCurve.tsx', { eager: true });
export const BellCurve = Object.values(mods)[0]?.BellCurve ?? null;

/** A market's odds as the bell curve (or the sparkline fallback). */
export function MarketCurve({
  snap,
  variant,
  label,
  ...rest
}: { snap: MarketSnapshot; variant: 'full' | 'mini'; label: string } & Partial<Omit<BellCurveProps, 'odds' | 'edgesBps' | 'refPrice' | 'variant' | 'label'>>) {
  const m = snap.market;
  const settled = m.status === 'Settled';
  if (BellCurve) {
    return (
      <BellCurve
        odds={snap.odds}
        edgesBps={m.edges_bps}
        refPrice={refUsd(m)}
        variant={variant}
        label={label}
        expected={settled ? undefined : snap.impliedOpen}
        winning={settled ? m.winning : undefined}
        settled={settled ? openUsd(m) : undefined}
        {...rest}
      />
    );
  }
  return variant === 'mini' ? <OddsSpark odds={snap.odds} winning={settled ? m.winning : undefined} /> : <OddsSpark odds={snap.odds} width={360} height={140} winning={settled ? m.winning : undefined} />;
}
