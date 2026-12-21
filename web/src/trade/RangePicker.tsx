import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { bucketRanges, refUsd, toUsdc, usd, type BucketRange } from '../lib/format';
import { bucketForGap } from '../lib/lmsr';
import type { MarketSnapshot } from '../lib/types';
import { allPresets, type PresetId } from './presets';
import { spanBetween } from './span';
import type { Copy } from '../copy';

interface Props {
  snap: MarketSnapshot;
  copy: Copy;
  selected: number[];
  preset: PresetId | null;
  onSelect: (buckets: number[], preset: PresetId | null) => void;
  position: bigint[] | null;
  pending: bigint[] | null;
  /** Odds before the last buy, shown as a ghost bar for a moment. */
  ghost?: number[] | null;
}

/** Is range i below, around, or above the reference price? */
export function sideOf(edges: number[], i: number): 'down' | 'flat' | 'up' {
  const lo = i === 0 ? -Infinity : edges[i - 1];
  const hi = i === edges.length ? Infinity : edges[i];
  if (hi <= 0) return lo >= -50 ? 'flat' : 'down';
  if (lo >= 0) return hi <= 50 ? 'flat' : 'up';
  return 'flat';
}

const TONE = { up: 'rise', down: 'fall', flat: 'flat' } as const;

/** "$114.07 to $116.26", "$103.10 or less", "$116.26 or more". */
export function rangeWords(r: BucketRange): string {
  if (r.loUsd === null && r.hiUsd !== null) return `${usd(r.hiUsd)} or less`;
  if (r.hiUsd === null && r.loUsd !== null) return `${usd(r.loUsd)} or more`;
  return `${usd(r.loUsd ?? 0)} to ${usd(r.hiUsd ?? 0)}`;
}

/** "▲ 4.0% to 6.0%" from the range's gap label, with a glyph and U+2212 minus. */
function moveWords(r: BucketRange, side: 'down' | 'flat' | 'up'): string {
  const glyph = side === 'up' ? '▲ ' : side === 'down' ? '▼ ' : '';
  return `${glyph}${r.label.replace(/^below /, 'under ').replace(/ or more$/, ' or more')}`;
}

/**
 * The exact rows under the curve: tap one range, then another to cover everything between, or
 * drag across them with a mouse. Presets pick common shapes. Every range you pick gets the same
 * number of shares, so you win the same amount whichever of them it lands in.
 */
export function RangePicker({ snap, copy, selected, preset, onSelect, position, pending, ghost }: Props) {
  const m = snap.market;
  const ranges = bucketRanges(m);
  const n = ranges.length;
  const ref = refUsd(m);
  const markBucket = bucketForGap(((snap.impliedOpen - ref) / ref) * 10_000, m.edges_bps);
  const presets = allPresets(m.edges_bps, copy.presets);
  const active = presets.find((p) => p.id === preset);
  const maxOdds = Math.max(...snap.odds, ...(ghost ?? []));

  const [anchor, setAnchor] = useState<number | null>(null);
  const drag = useRef<{ from: number; moved: boolean } | null>(null);
  useEffect(() => setAnchor(null), [preset]);

  const rowAt = (e: PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-bucket]');
    return el ? Number((el as HTMLElement).dataset.bucket) : null;
  };
  const tap = (i: number) => {
    if (anchor !== null && anchor !== i && selected.length === 1) {
      onSelect(spanBetween(anchor, i), null);
      setAnchor(null);
    } else {
      onSelect([i], null);
      setAnchor(i);
    }
  };
  const down = (e: PointerEvent<HTMLOListElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const i = rowAt(e);
    if (i !== null) drag.current = { from: i, moved: false };
  };
  const move = (e: PointerEvent<HTMLOListElement>) => {
    const d = drag.current;
    if (!d || !(e.buttons & 1)) return;
    const i = rowAt(e);
    if (i === null || (i === d.from && !d.moved)) return;
    d.moved = true;
    onSelect(spanBetween(d.from, i), null);
    setAnchor(null);
  };
  const up = () => {
    if (drag.current?.moved) setTimeout(() => (drag.current = null), 0);
    else drag.current = null;
  };

  const contiguous = selected.length > 0 && selected.every((x, k) => k === 0 || x === selected[k - 1] + 1);
  const hint = active
    ? active.definition
    : anchor !== null && selected.length === 1
      ? 'Tap another range to cover everything between the two.'
      : selected.length > 1
        ? 'Every range you pick pays the same amount.'
        : 'Tap a range, then another to cover everything between. With a mouse you can drag.';

  return (
    <div className="picker">
      <div className="range-chips" role="group" aria-label="Quick picks">
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            className="range-chip"
            aria-pressed={preset === p.id}
            disabled={p.buckets.length === 0}
            onClick={() => onSelect(p.buckets, p.id)}
            title={p.definition}
          >
            {p.label}
          </button>
        ))}
      </div>
      <p className="field-hint" aria-live="polite">
        {hint}
      </p>

      <ol
        className="range-list"
        aria-label={`${copy.rangeHead}, highest first`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {[...ranges].reverse().map((r) => {
          const i = r.index;
          const p = snap.odds[i];
          const on = selected.includes(i);
          const mine = position ? toUsdc(position[i] ?? 0n) : 0;
          const add = pending ? toUsdc(pending[i] ?? 0n) : 0;
          const side = sideOf(m.edges_bps, i);
          const words = rangeWords(r);
          const name = `${words}, ${(p * 100).toFixed(1)}% chance${mine > 0 ? `, you hold ${usd(mine)}` : ''}${markBucket === i ? ', the crowd expects this range' : ''}`;
          return (
            <li key={i} data-bucket={i} className={`range-row ${TONE[side]}${on ? ' is-on' : ''}${markBucket === i ? ' is-mark' : ''}${anchor === i ? ' is-anchor' : ''}`}>
              <button
                type="button"
                aria-pressed={on}
                aria-label={name}
                onClick={() => {
                  if (drag.current?.moved) return;
                  tap(i);
                }}
              >
                <span className="range-price fig">
                  {markBucket === i && <span aria-hidden="true">◆ </span>}
                  {words}
                  {markBucket === i && <span className="range-note"> expected</span>}
                </span>
                <span className="range-move fig">{moveWords(r, side)}</span>
                <span className="range-odds">
                  {ghost && <span className="odds-ghost" style={{ ['--w' as string]: `${(ghost[i] / maxOdds) * 100}%` }} />}
                  <span className="odds-bar" style={{ ['--w' as string]: `${(p / maxOdds) * 100}%` }} />
                  <span className="fig">{(p * 100).toFixed(1)}%</span>
                </span>
                <span className="range-mine fig">
                  {mine > 0 && usd(mine)}
                  {add > 0 && <span className="pending"> +{usd(add)}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="picker-bounds">
        <label className="field">
          <span className="field-label">From</span>
          <select
            className="select"
            value={contiguous ? selected[0] : ''}
            onChange={(e) => {
              const lo = Number(e.target.value);
              const hi = contiguous ? Math.max(lo, selected[selected.length - 1]) : lo;
              onSelect(spanBetween(lo, hi), null);
            }}
          >
            {!contiguous && <option value="">Pick…</option>}
            {ranges.map((r) => (
              <option key={r.index} value={r.index}>
                {r.loUsd === null ? 'the bottom' : usd(r.loUsd)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Up to</span>
          <select
            className="select"
            value={contiguous ? selected[selected.length - 1] : ''}
            onChange={(e) => {
              const hi = Number(e.target.value);
              const lo = contiguous ? Math.min(hi, selected[0]) : hi;
              onSelect(spanBetween(lo, hi), null);
            }}
          >
            {!contiguous && <option value="">Pick…</option>}
            {ranges.map((r) => (
              <option key={r.index} value={r.index}>
                {r.hiUsd === null ? 'the top' : usd(r.hiUsd)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {selected.length >= n && <p className="field-error">Picking every range pays the same whatever happens, so it can only lose the fee. Drop at least one.</p>}
    </div>
  );
}
