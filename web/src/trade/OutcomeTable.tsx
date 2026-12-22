import { useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { bucketRanges, toUsdc, usd } from '../lib/format';
import type { Market } from '../lib/types';
import type { PickHow } from './selection';
import { centsLabel, chanceLabel, moveLabel, rangeLabel } from './words';

interface Props {
  market: Market;
  odds: number[];
  selected: number[];
  onPick: (i: number, how: PickHow) => void;
  /** "Buy 31¢" on a row: pick just that range and go to the trade panel. */
  onBuy?: (i: number) => void;
  position: bigint[] | null;
  /** Settled: the range the price landed in (gets a Won tag). */
  winning?: number | null;
  /** False once trading has closed: no buy buttons, no picking. */
  trading: boolean;
}

/** How many ranges at each end start folded away. */
const TAIL = 2;

/**
 * The outcome table, highest prices first: price range (with the move as a subline), chance, and
 * the price of $1 of payout on the buy button. Click a row to pick it; shift-click or drag to
 * cover neighbours; the dot adds or removes one range.
 */
export function OutcomeTable({ market, odds, selected, onPick, onBuy, position, winning = null, trading }: Props) {
  const ranges = bucketRanges(market);
  const n = ranges.length;
  const held = (i: number) => (position ? toUsdc(position[i] ?? 0n) : 0);
  const tail = (i: number) => n >= 9 && (i < TAIL || i >= n - TAIL);
  const needsTail = ranges.some((r) => tail(r.index) && (selected.includes(r.index) || held(r.index) > 0 || winning === r.index));
  const [showAll, setShowAll] = useState(false);
  const open = showAll || needsTail || n < 9;
  const drag = useRef<{ from: number; moved: boolean } | null>(null);

  const rowAt = (e: PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-bucket]');
    return el ? Number((el as HTMLElement).dataset.bucket) : null;
  };
  const down = (e: PointerEvent<HTMLTableSectionElement>) => {
    if (!trading || e.pointerType !== 'mouse' || e.button !== 0 || e.shiftKey) return;
    const i = rowAt(e);
    if (i !== null) drag.current = { from: i, moved: false };
  };
  const move = (e: PointerEvent<HTMLTableSectionElement>) => {
    const d = drag.current;
    if (!d || !(e.buttons & 1)) return;
    const i = rowAt(e);
    if (i === null || (i === d.from && !d.moved)) return;
    if (!d.moved) onPick(d.from, 'single');
    d.moved = true;
    onPick(i, 'extend');
  };
  const up = () => {
    if (drag.current?.moved) setTimeout(() => (drag.current = null), 0);
    else drag.current = null;
  };
  const rowClick = (i: number) => (e: MouseEvent) => {
    if (!trading || drag.current?.moved) return;
    if ((e.target as HTMLElement).closest('button')) return;
    onPick(i, e.shiftKey ? 'extend' : e.metaKey || e.ctrlKey ? 'toggle' : 'single');
  };

  const rows = [...ranges].reverse().filter((r) => open || !tail(r.index));
  const hidden = n - rows.length;

  return (
    <div className="outcomes">
      <table className="table outcomes-table">
        <thead>
          <tr>
            {trading && (
              <th scope="col" className="oc-dot-h">
                <span className="sr-only">Pick</span>
              </th>
            )}
            <th scope="col">Price range</th>
            <th scope="col" className="num">
              Chance
            </th>
            <th scope="col" className="num">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          {rows.map((r) => {
            const i = r.index;
            const on = selected.includes(i);
            const mine = held(i);
            const label = rangeLabel(r);
            return (
              <tr key={i} data-bucket={i} className={`oc-row${on ? ' is-on' : ''}${winning === i ? ' is-won' : ''}${trading ? ' is-pickable' : ''}`} onClick={rowClick(i)}>
                {trading && (
                  <td className="oc-dot-cell">
                    <button
                      type="button"
                      className="oc-dot"
                      aria-pressed={on}
                      aria-label={`${on ? 'Remove' : 'Add'} ${label}`}
                      onClick={() => onPick(i, 'toggle')}
                    />
                  </td>
                )}
                <td>
                  <span className="oc-range">
                    {label}
                    {winning === i && <span className="tag-won">Won</span>}
                  </span>
                  <span className="oc-move">
                    {moveLabel(r)}
                    {mine > 0 && <span className="oc-mine"> · You hold {usd(mine)}</span>}
                  </span>
                </td>
                <td className="num oc-chance">{chanceLabel(odds[i])}</td>
                <td className="num oc-act">
                  {trading && onBuy ? (
                    <button
                      type="button"
                      className={`btn btn-sm ${on ? 'btn-primary' : 'btn-secondary'} oc-buy`}
                      aria-label={`Buy ${label} at ${centsLabel(odds[i], market.fee_bps)}`}
                      onClick={() => onBuy(i)}
                    >
                      Buy {centsLabel(odds[i], market.fee_bps)}
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(hidden > 0 || (showAll && !needsTail)) && n >= 9 && (
        <button type="button" className="btn btn-ghost btn-sm oc-more" aria-expanded={open} onClick={() => setShowAll((s) => !s)}>
          {open ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
    </div>
  );
}
