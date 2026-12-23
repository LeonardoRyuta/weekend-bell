import { useEffect, useId, useRef, useState } from 'react';
import { usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import type { Point } from '../lib/forecastHistory';

export interface ChartMarker {
  at: number;
  label: string;
}

interface Props {
  points: Point[];
  /** The line that decides the bet: the start price or Friday's close (dollars). */
  line: number;
  lineLabel: string;
  /** Time span of the x axis (ms). Defaults to the points' own span. */
  from?: number;
  to?: number;
  /** Vertical markers ("Bets close", "Result"). */
  markers?: ChartMarker[];
  /** Colour by the viewer's side instead of by where the price is. */
  tone?: 'up' | 'down' | null;
  height?: number;
  label: string;
}

/** The element's width, kept up to date (so text in the SVG is never stretched). */
function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => el.clientWidth > 0 && setW(el.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

/**
 * A price line against the line that decides the bet, with a few price labels on the right, time
 * labels below and markers for when bets close and the result is taken. Colour: green above the
 * line, red below (or the viewer's side when given).
 */
export function PriceChart({ points, line, lineLabel, from, to, markers = [], tone = null, height = 220, label }: Props) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const { ref, w: W } = useWidth(640);
  // Phones: a shorter chart keeps the buttons above the fold.
  const H = W < 480 ? Math.min(height, 160) : height;
  const padL = 8;
  const padR = 64;
  const padT = 14;
  const padB = 22;
  const t0 = from ?? points[0]?.t ?? 0;
  const t1 = Math.max(to ?? points[points.length - 1]?.t ?? t0 + 1, t0 + 1);
  const vs = points.map((p) => p.v).concat(line);
  let lo = Math.min(...vs);
  let hi = Math.max(...vs);
  const minSpan = line * 0.0012;
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const padV = (hi - lo) * 0.12;
  lo -= padV;
  hi += padV;
  const x = (t: number) => padL + ((Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const last = points[points.length - 1];
  const dir = tone ?? (last ? (last.v >= line ? 'up' : 'down') : 'flat');
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const ly = y(line);
  // Two quiet grid prices, away from the line label.
  const grid = [hi - (hi - lo) * 0.12, lo + (hi - lo) * 0.12].filter((v) => Math.abs(y(v) - ly) > 18);
  const digits = line < 20 ? 3 : 2;
  const ticks = [t0, (t0 + t1) / 2, t1];

  return (
    <div ref={ref} className="pc-wrap" style={{ height: H }}>
    <svg className={`pc pc-${dir}`} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id={`pa${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`pk${id}`}>
          <rect x="0" y="0" width={W - padR + 1} height={H} />
        </clipPath>
      </defs>
      {grid.map((v) => (
        <g key={v}>
          <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} className="pc-grid" />
          <text x={W - padR + 6} y={y(v) + 4} className="pc-ax">
            {usd(v, digits)}
          </text>
        </g>
      ))}
      {markers.map((m) => (
        <g key={m.label}>
          <line x1={x(m.at)} x2={x(m.at)} y1={padT - 4} y2={H - padB} className="pc-marker" />
          <text x={x(m.at) - 4} y={padT + 6} className="pc-marker-t" textAnchor="end">
            {m.label}
          </text>
        </g>
      ))}
      <line x1={padL} x2={W - padR} y1={ly} y2={ly} className="pc-line" />
      <rect x={W - padR + 2} y={ly - 10} width={padR - 4} height={20} rx="4" className="pc-line-tag" />
      <text x={W - padR + 6} y={ly + 4} className="pc-line-t">
        {usd(line, digits)}
      </text>
      <text x={padL + 2} y={ly - 6} className="pc-line-l">
        {lineLabel}
      </text>
      {points.length >= 2 && (
        <g clipPath={`url(#pk${id})`}>
          <path d={`${d}L${x(last.t).toFixed(1)},${H - padB}L${x(points[0].t).toFixed(1)},${H - padB}Z`} fill={`url(#pa${id})`} stroke="none" />
          <path d={d} className="pc-path" vectorEffect="non-scaling-stroke" />
        </g>
      )}
      {last && (
        <>
          <circle cx={x(last.t)} cy={y(last.v)} r="4" className="pc-dot" />
          <circle cx={x(last.t)} cy={y(last.v)} r="9" className="pc-pulse" />
        </>
      )}
      {ticks.map((t, i) => (
        <text key={i} x={x(t)} y={H - 6} className="pc-ax" textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}>
          {localTime(t)}
        </text>
      ))}
    </svg>
    </div>
  );
}
