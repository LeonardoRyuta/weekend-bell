import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { normalise } from '../lib/lmsr';
import { signedPct, usd } from '../lib/format';

/** Set bucket i to v and rescale the others so the total stays 1. */
export function setOne(p: number[], i: number, v: number): number[] {
  const target = Math.min(0.95, Math.max(0.001, v));
  const rest = p.reduce((a, x, k) => (k === i ? a : a + x), 0);
  const next = p.map((x, k) => (k === i ? target : rest > 0 ? (x / rest) * (1 - target) : (1 - target) / (p.length - 1)));
  return normalise(next, 0.001);
}

const W = 1100;
const H = 300;
const TOP = 30;

interface Props {
  odds: number[];
  belief: number[];
  onChange: (next: number[]) => void;
  oddsAfter?: number[] | null;
  edgesBps: number[];
  refPrice: number;
  winning?: number;
  disabled?: boolean;
}

/**
 * Draw your prediction: drag across the columns to set how likely you think each
 * opening range is. Hollow outlines are the market's odds; brass is where you think the
 * market is too low (that is what you buy).
 */
export function DrawCanvas({ odds, belief, onChange, oddsAfter, edgesBps, refPrice, winning, disabled }: Props) {
  const N = edgesBps.length + 1;
  const COL = W / N;
  // The range around Friday's close: the one holding 0 bps, or none when 0 is an edge.
  const flatCol = edgesBps.includes(0) ? -1 : edgesBps.filter((e) => e < 0).length;
  const svg = useRef<SVGSVGElement>(null);
  const last = useRef<{ i: number; v: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focus, setFocus] = useState(Math.floor((edgesBps.length + 1) / 2));
  const [frozenMax, setFrozenMax] = useState<number | null>(null);

  const p = useMemo(() => normalise(belief, 0), [belief]);
  const autoMax = Math.max(0.24, ...odds.map((x) => x * 1.25), ...p.map((x) => x * 1.15));
  const yMax = frozenMax ?? autoMax;
  const y = (v: number) => H - (Math.min(v, yMax) / yMax) * (H - TOP);
  const shown = dragging ? belief : p;

  const pointAt = (e: PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const yy = ((e.clientY - r.top) / r.height) * H;
    const i = Math.min(N - 1, Math.max(0, Math.floor(x / COL)));
    const v = Math.max(0, Math.min(yMax, ((H - yy) / (H - TOP)) * yMax));
    return { i, v };
  };

  const paint = (pt: { i: number; v: number }, base: number[]) => {
    const next = [...base];
    const prev = last.current;
    if (prev && prev.i !== pt.i) {
      // Fill every column the pointer skipped, so fast drags still draw a smooth curve.
      const step = pt.i > prev.i ? 1 : -1;
      for (let k = prev.i; k !== pt.i + step; k += step) {
        const t = (k - prev.i) / (pt.i - prev.i);
        next[k] = prev.v + (pt.v - prev.v) * t;
      }
    } else {
      next[pt.i] = pt.v;
    }
    last.current = pt;
    return next;
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setFrozenMax(yMax);
    setDragging(true);
    last.current = null;
    const pt = pointAt(e);
    setFocus(pt.i);
    // While dragging we edit raw heights in probability units (no renormalising under the finger).
    onChange(paint(pt, p));
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    const pt = pointAt(e);
    setFocus(pt.i);
    onChange(paint(pt, belief));
  };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    // Include the release point, so a quick drag with few move events still draws a line.
    const final = e.type === 'pointerup' ? paint(pointAt(e), belief) : belief;
    setDragging(false);
    setFrozenMax(null);
    last.current = null;
    onChange(normalise(final, 0.001));
  };

  const key = (e: KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      setFocus((f) => Math.max(0, Math.min(N - 1, f + (e.key === 'ArrowLeft' ? -1 : 1))));
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      onChange(setOne(p, focus, p[focus] + (e.key === 'ArrowUp' ? 0.02 : -0.02)));
    } else return;
    e.preventDefault();
  };

  const label = (i: number) => {
    const lo = i === 0 ? null : edgesBps[i - 1];
    const hi = i === N - 1 ? null : edgesBps[i];
    return lo === null ? `below ${signedPct(hi!, 1)}` : hi === null ? `${signedPct(lo, 1)} or more` : `${signedPct(lo, 1)} to ${signedPct(hi, 1)}`;
  };

  return (
    <div className={`draw ${disabled ? 'draw-off' : ''} ${dragging ? 'draw-active' : ''}`}>
      <div className="draw-pcts" aria-hidden="true">
        {p.map((v, i) => (
          <span key={i} className={i === focus ? 'is-focus' : ''}>
            <b className={v > odds[i] + 0.005 ? 'gain' : ''}>{(v * 100).toFixed(v < 0.1 ? 1 : 0)}%</b>
            <i>{(odds[i] * 100).toFixed(odds[i] < 0.1 ? 1 : 0)}%</i>
          </span>
        ))}
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="draw-svg"
        role="application"
        aria-roledescription="prediction drawing"
        aria-label={`Your prediction. Bucket ${label(focus)}: you ${(p[focus] * 100).toFixed(1)}%, market ${(odds[focus] * 100).toFixed(1)}%. Use left and right arrows to pick a range, up and down to change it.`}
        tabIndex={disabled ? -1 : 0}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key}
      >
        {[0.1, 0.2, 0.3, 0.4, 0.5].filter((g) => g < yMax).map((g) => (
          <g key={g}>
            <line x1={0} x2={W} y1={y(g)} y2={y(g)} className="draw-grid" />
          </g>
        ))}
        {flatCol >= 0 ? (
          <rect x={flatCol * COL} y={0} width={COL} height={H} className="draw-flat" />
        ) : (
          <line x1={(edgesBps.indexOf(0) + 1) * COL} x2={(edgesBps.indexOf(0) + 1) * COL} y1={0} y2={H} className="draw-zero" />
        )}
        {shown.map((v, i) => {
          const m = odds[i];
          const x = i * COL + 9;
          const w = COL - 18;
          const mine = Math.max(v, 0);
          const excess = mine > m;
          return (
            <g key={i} className={`col ${i === focus ? 'col-focus' : ''} ${winning === i ? 'col-win' : ''}`}>
              {winning === i && <rect x={i * COL + 2} y={0} width={COL - 4} height={H} className="draw-winband" />}
              <rect x={x} y={y(Math.min(mine, m))} width={w} height={H - y(Math.min(mine, m))} className="bar-mine" />
              {excess && <rect x={x} y={y(mine)} width={w} height={y(m) - y(mine)} className="bar-excess" />}
              {!excess && <rect x={x} y={y(mine)} width={w} height={0} className="bar-cap" />}
              <rect x={x} y={y(m)} width={w} height={H - y(m)} className="bar-market" />
              {oddsAfter && Math.abs(oddsAfter[i] - m) > 0.002 && (
                <line x1={x - 4} x2={x + w + 4} y1={y(oddsAfter[i])} y2={y(oddsAfter[i])} className="bar-after" />
              )}
            </g>
          );
        })}
      </svg>
      <div className="draw-axis" aria-hidden="true">
        {edgesBps.map((e, k) => (
          <span key={e} className={`axis-tick ${k % 2 ? 'axis-odd' : ''}`} style={{ left: `${((k + 1) / N) * 100}%` }}>
            <b>{signedPct(e, e % 100 === 0 ? 0 : 1)}</b>
            <i>{usd(refPrice * (1 + e / 10_000), 0)}</i>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Accessible fallback: one slider per range. */
export function BeliefSliders({ belief, onChange, edgesBps, disabled }: { belief: number[]; onChange: (b: number[]) => void; edgesBps: number[]; disabled?: boolean }) {
  const N = edgesBps.length + 1;
  const p = normalise(belief, 0);
  const label = (i: number) => {
    const lo = i === 0 ? null : edgesBps[i - 1];
    const hi = i === N - 1 ? null : edgesBps[i];
    return lo === null ? `Below ${signedPct(hi!, 1)}` : hi === null ? `${signedPct(lo, 1)} or more` : `${signedPct(lo, 1)} to ${signedPct(hi, 1)}`;
  };
  return (
    <details className="sliders">
      <summary>Set your prediction with sliders instead</summary>
      <div className="sliders-grid">
        {p.map((v, i) => (
          <label key={i}>
            <span>{label(i)}</span>
            <input
              type="range"
              min={0}
              max={60}
              step={0.5}
              value={(v * 100).toFixed(1)}
              disabled={disabled}
              onChange={(e) => {
                onChange(setOne(p, i, Number(e.target.value) / 100));
              }}
            />
            <output>{(v * 100).toFixed(1)}%</output>
          </label>
        ))}
      </div>
    </details>
  );
}
