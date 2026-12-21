import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { between, heightAt, knots, rangeAt, rangeSpans, runs, smoothArea, smoothLine, tapSelect, xForBps } from './curve';
import { useReducedMotion } from './motion';

/**
 * The market's odds as one bell-shaped silhouette over a price axis. The signature element:
 * the opening bell and the bell curve are the same shape.
 *
 * - The area over each range is its chance (see curve.ts for the axis).
 * - Left of the reference price (Friday's close, or a practice round's start) is the "fall"
 *   side, hatched orange; right is "rise", washed blue. Glyphs and words carry it too.
 * - The crowd's expected price is the clapper: a dot under the baseline and a needle up to
 *   the curve.
 * - Your picked ranges fill bronze; after settlement the winning range does, and the settle
 *   price drops in as a bronze line.
 *
 * variant "full" is interactive when onSelect is given: tap a range, tap another to span to
 * it, or drag across; arrows move, Enter/Space picks, Shift+arrow extends, Escape clears.
 * The exact numbers live in the range list beside it; this is the picture.
 */
export interface BellCurveProps {
  odds: number[];
  edgesBps: number[];
  /** Price at 0 bps (Friday's close or the round's start price). */
  refPrice: number;
  /** Accessible name: a sentence that says what the curve shows. */
  label: string;
  variant?: 'full' | 'mini' | 'rest';
  selected?: number[];
  onSelect?: (next: number[]) => void;
  /** The crowd's expected price (the weekend mark). */
  expected?: number | null;
  /** The settle (opening) price, once known. */
  settled?: number | null;
  winning?: number | null;
  /** Odds before your last buy: drawn as a ghost for 1.2 s. Pass a new array per buy. */
  ghostOdds?: number[] | null;
  /** Change this value (e.g. a counter) to make the curve ring once. */
  ring?: number | string;
  refLabel?: string;
  expectedLabel?: string;
  settledLabel?: string;
  /** Plain-words name for range i (for screen readers), e.g. "$109.68 to $110.23". */
  rangeName?: (i: number) => string;
  formatPrice?: (x: number) => string;
  className?: string;
}

const W = 1000;
const FULL_H = 240;
const MINI = { w: 120, h: 30 };
const TOP_PAD = 0.1;

const usd0 = (x: number) => x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function BellCurve({
  odds,
  edgesBps,
  refPrice,
  label,
  variant = 'full',
  selected = [],
  onSelect,
  expected,
  settled,
  winning,
  ghostOdds,
  ring,
  refLabel = 'Friday',
  expectedLabel = 'expected',
  settledLabel = 'opened',
  rangeName,
  formatPrice = usd0,
  className = '',
}: BellCurveProps) {
  const uid = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const spans = useMemo(() => rangeSpans(edgesBps), [edgesBps]);
  const n = spans.length;
  const safeOdds = odds.length === n ? odds : Array(n).fill(1 / n);
  const restOdds = useMemo(() => {
    // A calm, symmetric bell for empty states.
    const mid = (n - 1) / 2;
    return Array.from({ length: n }, (_, i) => Math.exp(-((i - mid) ** 2) / (2 * (n / 5) ** 2)));
  }, [n]);
  const pts = useMemo(() => knots(variant === 'rest' ? restOdds : safeOdds, spans), [variant, restOdds, safeOdds, spans]);

  const mini = variant !== 'full';
  const w = mini ? MINI.w : W;
  const h = mini ? MINI.h : FULL_H;
  const top = h * TOP_PAD;
  const area = smoothArea(pts, w, h, top);
  const line = smoothLine(pts, w, h, top);

  const bpsOf = (price: number) => (refPrice > 0 ? (price / refPrice - 1) * 10_000 : 0);
  const xRef = xForBps(0, edgesBps, spans);
  const xExp = expected != null && refPrice > 0 ? xForBps(bpsOf(expected), edgesBps, spans) : null;
  const xSet = settled != null && refPrice > 0 ? xForBps(bpsOf(settled), edgesBps, spans) : null;
  const yAt = (x: number) => h - heightAt(x, pts) * (h - top);

  // Ghost of the silhouette before your buy: shown 1.2 s, then fades (or just goes).
  // The timer outlives the prop: callers often clear ghostOdds themselves after 1.2 s, and that
  // must not cancel the removal.
  const [ghost, setGhost] = useState<string | null>(null);
  const ghostTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!ghostOdds || ghostOdds.length !== n || variant !== 'full') return;
    setGhost(smoothLine(knots(ghostOdds, spans), w, h, top));
    window.clearTimeout(ghostTimer.current);
    ghostTimer.current = window.setTimeout(() => setGhost(null), reduce ? 1200 : 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ghostOdds]);
  useEffect(() => () => window.clearTimeout(ghostTimer.current), []);

  // Ring once when `ring` changes (not on first render).
  const [ringing, setRinging] = useState(false);
  const firstRing = useRef(true);
  useEffect(() => {
    if (firstRing.current) {
      firstRing.current = false;
      return;
    }
    if (ring === undefined || reduce) return;
    setRinging(true);
  }, [ring, reduce]);

  // Pointer: tap or drag across ranges.
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ start: number; before: number[]; moved: boolean; id: number } | null>(null);
  const interactive = variant === 'full' && !!onSelect;
  const rangeFromEvent = (e: PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return rangeAt(Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width)), spans);
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const i = rangeFromEvent(e);
    drag.current = { start: i, before: selected, moved: false, id: e.pointerId };
    setFocus(i);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const i = rangeFromEvent(e);
    if (i !== d.start || d.moved) {
      if (!d.moved) {
        d.moved = true;
        // Only capture once it's a drag, so a tap still focuses the option under it.
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setFocus(i);
      onSelect!(between(d.start, i));
    }
  };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved && e.type === 'pointerup') onSelect!(tapSelect(d.before, d.start));
  };

  // Keyboard: roving focus over the ranges.
  const [focus, setFocus] = useState(() => Math.floor(n / 2));
  const optRefs = useRef<(SVGRectElement | null)[]>([]);
  const moveFocus = (i: number) => {
    const k = Math.max(0, Math.min(n - 1, i));
    setFocus(k);
    optRefs.current[k]?.focus();
    return k;
  };
  const key = (e: KeyboardEvent) => {
    if (!interactive) return;
    const anchor = selected.length ? (focus === selected[0] ? selected[selected.length - 1] : selected[0]) : focus;
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const k = moveFocus(focus + (e.key === 'ArrowLeft' ? -1 : 1));
        if (e.shiftKey) onSelect!(between(anchor, k));
        break;
      }
      case 'Home':
        moveFocus(0);
        break;
      case 'End':
        moveFocus(n - 1);
        break;
      case 'Enter':
      case ' ':
        onSelect!(tapSelect(selected, focus));
        break;
      case 'Escape':
        if (!selected.length) return;
        onSelect!([]);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const fill = (i: number) => spans[i];
  const sel = runs(selected);
  const won = winning != null && winning >= 0 && winning < n ? winning : null;
  const pctLeft = (x: number) => `${(x * 100).toFixed(3)}%`;
  const edgeAlign = (x: number) => (x < 0.12 ? 'is-start' : x > 0.88 ? 'is-end' : '');

  // Axis labels: edges spaced at least ~11% apart, none crowding the reference label.
  const ticks: { bps: number; x: number; k: number }[] = [];
  if (!mini) {
    for (const bps of edgesBps) {
      const x = xForBps(bps, edgesBps, spans);
      if (bps === 0 || Math.abs(x - xRef) < 0.12 || x < 0.04 || x > 0.96) continue;
      if (ticks.length && x - ticks[ticks.length - 1].x < 0.11) continue;
      ticks.push({ bps, x, k: ticks.length });
    }
  }

  const svgEl = (
    <svg
      ref={svg}
      className="bc-svg"
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      width={mini ? MINI.w : undefined}
      height={mini ? MINI.h + 6 : undefined}
      aria-hidden={interactive ? undefined : true}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      style={mini ? { overflow: 'visible' } : undefined}
    >
      <defs>
        <pattern id={`h${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" className="bc-hatch" />
        </pattern>
        <clipPath id={`a${uid}`}>
          <path d={area} />
        </clipPath>
      </defs>
      <g className={`bc-body ${ringing ? 'is-ringing' : ''}`} onAnimationEnd={() => setRinging(false)}>
        <g clipPath={`url(#a${uid})`}>
          <rect x={0} y={0} width={xRef * w} height={h} className="bc-fall" />
          <rect x={0} y={0} width={xRef * w} height={h} fill={`url(#h${uid})`} />
          <rect x={xRef * w} y={0} width={(1 - xRef) * w} height={h} className="bc-rise" />
          {won === null &&
            sel.map(([a, b]) => <rect key={`s${a}`} x={fill(a).x0 * w} y={0} width={(fill(b).x1 - fill(a).x0) * w} height={h} className="bc-mine" />)}
          {won !== null && <rect x={fill(won).x0 * w} y={0} width={(fill(won).x1 - fill(won).x0) * w} height={h} className="bc-won" />}
        </g>
        {ghost && <path d={ghost} className={`bc-ghost ${reduce ? '' : 'is-fading'}`} vectorEffect="non-scaling-stroke" />}
        <path d={line} className="bc-line" vectorEffect="non-scaling-stroke" />
      </g>
      <line x1={0} x2={w} y1={h} y2={h} className="bc-axis" vectorEffect="non-scaling-stroke" />
      {variant !== 'rest' && <line x1={xRef * w} x2={xRef * w} y1={mini ? top : top * 0.2} y2={h} className="bc-ref" vectorEffect="non-scaling-stroke" />}
      {xExp !== null && variant !== 'rest' && xSet === null && (
        <g className="bc-needle">
          <line x1={xExp * w} x2={xExp * w} y1={yAt(xExp)} y2={h} vectorEffect="non-scaling-stroke" />
        </g>
      )}
      {xSet !== null && <line x1={xSet * w} x2={xSet * w} y1={mini ? 0 : top * 0.2} y2={h} className={`bc-settle ${reduce ? '' : 'is-dropping'}`} vectorEffect="non-scaling-stroke" />}
      {interactive && (
        <g role="listbox" aria-multiselectable="true" aria-label={label} aria-orientation="horizontal" onKeyDown={key}>
          {spans.map((s, i) => (
            <rect
              key={i}
              ref={(el) => {
                optRefs.current[i] = el;
              }}
              role="option"
              aria-selected={selected.includes(i)}
              aria-label={`${rangeName ? rangeName(i) : `Range ${i + 1}`}, ${(safeOdds[i] * 100).toFixed(1)}% chance`}
              tabIndex={i === focus ? 0 : -1}
              x={s.x0 * w}
              y={0}
              width={(s.x1 - s.x0) * w}
              height={h}
              className="bc-hit"
              vectorEffect="non-scaling-stroke"
              onFocus={() => setFocus(i)}
            />
          ))}
        </g>
      )}
    </svg>
  );

  if (mini) {
    return (
      <span className={`bc bc-${variant} ${className}`} role={variant === 'mini' ? 'img' : undefined} aria-label={variant === 'mini' ? label : undefined} aria-hidden={variant === 'rest' ? true : undefined}>
        {svgEl}
        {xExp !== null && xSet === null && variant === 'mini' && <span className="bc-clapper" style={{ left: pctLeft(xExp) }} />}
      </span>
    );
  }

  return (
    <figure className={`bc bc-full ${interactive ? 'is-interactive' : ''} ${className}`} aria-label={interactive ? undefined : label} role={interactive ? undefined : 'img'}>
      <div className="bc-marks" aria-hidden="true">
        {xSet !== null ? (
          <span className={`bc-mark bc-mark-settle ${edgeAlign(xSet)}`} style={{ left: pctLeft(xSet) }}>
            {settledLabel} <b className="fig">{formatPrice(settled!)}</b>
          </span>
        ) : (
          xExp !== null && (
            <span className={`bc-mark bc-mark-exp ${edgeAlign(xExp)}`} style={{ left: pctLeft(xExp) }}>
              {expectedLabel} <b className="fig">{formatPrice(expected!)}</b>
            </span>
          )
        )}
      </div>
      <div className="bc-plot">
        {svgEl}
        {xExp !== null && xSet === null && <span className="bc-clapper" style={{ left: pctLeft(xExp) }} aria-hidden="true" />}
      </div>
      <div className="bc-axis-labels" aria-hidden="true">
        <span className={`bc-tick bc-tick-ref ${edgeAlign(xRef)}`} style={{ left: pctLeft(xRef) }}>
          {refLabel} <b className="fig">{formatPrice(refPrice)}</b>
        </span>
        {ticks.map((t) => (
          <span key={t.bps} className={`bc-tick fig ${t.k % 2 ? 'is-minor' : ''} ${edgeAlign(t.x)}`} style={{ left: pctLeft(t.x) }}>
            {formatPrice(refPrice * (1 + t.bps / 10_000))}
          </span>
        ))}
      </div>
    </figure>
  );
}
