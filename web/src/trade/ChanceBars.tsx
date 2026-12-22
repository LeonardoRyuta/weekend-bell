import type { MouseEvent } from 'react';
import { bucketRanges, usd } from '../lib/format';
import type { Market } from '../lib/types';
import { chanceLabel, rangeLabel } from './words';

interface Props {
  market: Market;
  odds: number[];
  selected: number[];
  /** Plain click selects one range; shift-click extends from the last one clicked. */
  onPick?: (i: number, extend: boolean) => void;
  /** Settled: the range the price landed in. */
  winning?: number | null;
  /** "Friday close" / "Start". */
  refLabel: string;
}

/** Where 0% (the reference price) sits along the bars, as a fraction 0..1. */
export function refPosition(edges: number[]): number {
  const n = edges.length + 1;
  const k = edges.findIndex((e) => e > 0);
  const i = k < 0 ? n - 1 : k; // bucket holding 0
  const lo = i === 0 ? null : edges[i - 1];
  const hi = i === edges.length ? null : edges[i];
  if (lo === 0) return i / n;
  const frac = lo === null || hi === null ? 0.5 : (0 - lo) / (hi - lo);
  return (i + frac) / n;
}

/**
 * Chance per price range as plain vertical bars: one bar per range, the chance on top, prices
 * along the bottom, a marker at the reference price. Selected bars are brand blue. The outcome
 * table below is the keyboard and screen-reader path, so the bars are a pointer shortcut only.
 */
export function ChanceBars({ market, odds, selected, onPick, winning = null, refLabel }: Props) {
  const ranges = bucketRanges(market);
  const max = Math.max(0.0001, ...odds);
  const refAt = refPosition(market.edges_bps);
  const click = (i: number) => (e: MouseEvent) => onPick?.(i, e.shiftKey);
  const top = odds.reduce((a, p, i) => (p > odds[a] ? i : a), 0);

  return (
    <figure className="bars" aria-label={`Chance by price range. Most likely: ${rangeLabel(ranges[top])}, ${chanceLabel(odds[top])}.`}>
      <div className="bars-plot" aria-hidden="true">
        {ranges.map((r) => {
          const i = r.index;
          const on = selected.includes(i);
          const won = winning === i;
          return (
            <div
              key={i}
              className={`bar${on ? ' is-on' : ''}${won ? ' is-won' : ''}${onPick ? ' is-pickable' : ''}`}
              onClick={onPick ? click(i) : undefined}
              title={`${rangeLabel(r)}: ${chanceLabel(odds[i])}`}
            >
              <span className="bar-val">{chanceLabel(odds[i]).replace(/\.\d%$/, '%')}</span>
              <span className="bar-fill" style={{ height: `${Math.max(1.5, (odds[i] / max) * 100)}%` }} />
            </div>
          );
        })}
        <span className="bars-ref" style={{ left: `${refAt * 100}%` }}>
          <span className="bars-ref-label">{refLabel}</span>
        </span>
      </div>
      <div className="bars-axis" aria-hidden="true">
        {market.edges_bps.map((e, k) => (
          <span key={e} className={`bars-tick${k % 2 ? ' is-odd' : ''}`} style={{ left: `${((k + 1) / ranges.length) * 100}%` }}>
            {usd(ranges[k + 1].loUsd ?? 0, (ranges[k + 1].loUsd ?? 0) >= 1000 ? 0 : 2).replace(/\.00$/, '')}
          </span>
        ))}
      </div>
    </figure>
  );
}
