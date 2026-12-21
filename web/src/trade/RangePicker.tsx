import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { bucketRanges, num, refUsd, toUsdc, usd } from '../lib/format';
import { bucketForGap } from '../lib/lmsr';
import type { MarketSnapshot } from '../lib/types';
import { allPresets, type PresetId } from './presets';
import { spanBetween } from './span';
import { useApp } from '../state';
import { isRolling, practiceText } from '../lib/rolling';

interface Props {
  snap: MarketSnapshot;
  selected: number[];
  preset: PresetId | null;
  onSelect: (buckets: number[], preset: PresetId | null) => void;
  position: bigint[] | null;
  pending: bigint[] | null;
}

/** Is bucket i below, around, or above Friday's close? */
export function sideOf(edges: number[], i: number): 'down' | 'flat' | 'up' {
  const lo = i === 0 ? -Infinity : edges[i - 1];
  const hi = i === edges.length ? Infinity : edges[i];
  if (hi <= 0) return lo >= -50 ? 'flat' : 'down';
  if (lo >= 0) return hi <= 50 ? 'flat' : 'up';
  return 'flat';
}

/**
 * Pick a range: drag across the ladder (or tap one range, then another), or use a preset.
 * Every range you pick gets the same number of shares, so you win the same amount
 * whichever of them Monday opens in.
 */
export function RangePicker({ snap, selected, preset, onSelect, position, pending }: Props) {
  const m = snap.market;
  const ranges = bucketRanges(m);
  const n = ranges.length;
  const ref = refUsd(m);
  const markBucket = bucketForGap(((snap.impliedOpen - ref) / ref) * 10_000, m.edges_bps);
  const presets = allPresets(m.edges_bps);
  const active = presets.find((p) => p.id === preset);
  const maxOdds = Math.max(...snap.odds);

  // Tap-tap: the first tap sets an anchor; the second covers everything between.
  const [anchor, setAnchor] = useState<number | null>(null);
  const drag = useRef<{ from: number; moved: boolean } | null>(null);
  const list = useRef<HTMLOListElement>(null);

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
    if (i === null) return;
    drag.current = { from: i, moved: false };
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
    // A drag that moved has already selected; a plain click falls through to onClick.
    if (drag.current?.moved) setTimeout(() => (drag.current = null), 0);
    else drag.current = null;
  };

  const words = isRolling(useApp().client.deployments) ? practiceText : (x: string) => x;
  const lowOptions = ranges.map((r) => ({ i: r.index, label: r.loUsd === null ? 'No lower limit' : usd(r.loUsd) }));
  const highOptions = ranges.map((r) => ({ i: r.index, label: r.hiUsd === null ? 'No upper limit' : usd(r.hiUsd) }));
  const contiguous = selected.length > 0 && selected.every((x, k) => k === 0 || x === selected[k - 1] + 1);

  return (
    <div className="picker">
      <div className="picker-presets" role="group" aria-label="Quick picks">
        {presets.map((p) => (
          <button
            key={p.id}
            className={`chip-btn chip-btn-${p.id}`}
            aria-pressed={preset === p.id}
            disabled={p.buckets.length === 0}
            onClick={() => onSelect(p.buckets, p.id)}
            title={words(p.definition)}
          >
            {words(p.label)}
            {!p.exact && p.buckets.length > 0 && <span aria-hidden="true">*</span>}
          </button>
        ))}
      </div>
      <p className="muted small picker-def" aria-live="polite">
        {active
          ? words(active.definition)
          : selected.length > 0
            ? words('Every range you pick pays the same amount if Monday opens in it.')
            : 'Drag across the ladder, or tap one range and then another to cover everything between.'}
        {!active && presets.some((p) => !p.exact) && (
          <span className="picker-star"> * Closest match: this market has no range edge exactly at that level.</span>
        )}
      </p>

      <ol
        ref={list}
        className="picker-list"
        aria-label="Opening price ranges, highest first"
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
          return (
            <li key={i} data-bucket={i} className={`pick is-${sideOf(m.edges_bps, i)} ${on ? 'is-on' : ''} ${anchor === i ? 'is-anchor' : ''}`}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => {
                  if (drag.current?.moved) return;
                  tap(i);
                }}
              >
                <span className="pick-price">
                  {r.priceLabel}
                  {markBucket === i && <span className="tag tag-mark">weekend mark</span>}
                </span>
                <span className="pick-gap muted">{r.label}</span>
                <span className="pick-odds">
                  <span className="obar" style={{ width: `${(p / maxOdds) * 100}%` }} />
                  <span className="opct">{(p * 100).toFixed(1)}%</span>
                </span>
                <span className="pick-mine">
                  {mine > 0 && <span title="Shares you hold: each pays $1 if this range wins">{num(mine)}</span>}
                  {add > 0 && <span className="pending"> +{num(add)}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="picker-bounds">
        <label className="field">
          <span>{words('Opens at or above')}</span>
          <select
            value={contiguous ? selected[0] : ''}
            onChange={(e) => {
              const lo = Number(e.target.value);
              const hi = contiguous ? Math.max(lo, selected[selected.length - 1]) : lo;
              onSelect(spanBetween(lo, hi), null);
            }}
          >
            {!contiguous && <option value="">Pick…</option>}
            {lowOptions.map((o) => (
              <option key={o.i} value={o.i}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>and below</span>
          <select
            value={contiguous ? selected[selected.length - 1] : ''}
            onChange={(e) => {
              const hi = Number(e.target.value);
              const lo = contiguous ? Math.min(hi, selected[0]) : hi;
              onSelect(spanBetween(lo, hi), null);
            }}
          >
            {!contiguous && <option value="">Pick…</option>}
            {highOptions.map((o) => (
              <option key={o.i} value={o.i}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {selected.length >= n && <p className="small note">Picking every range pays the same whatever happens, so it can only lose the fee. Drop at least one.</p>}
    </div>
  );
}
