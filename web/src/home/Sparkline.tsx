import { useId } from 'react';
import type { Point } from '../lib/forecastHistory';

/**
 * One line against a dashed reference line (the start price or Friday's close), no axes. The last
 * point gets a dot. Colour follows the side of the line the last point is on.
 */
export function Sparkline({ points, line, height = 72, label }: { points: Point[]; line: number; height?: number; label: string }) {
  const id = useId();
  const w = 320;
  const h = height;
  const pad = 6;
  if (points.length < 2) {
    return (
      <svg className="spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
        <line x1="0" x2={w} y1={h / 2} y2={h / 2} className="spark-ref" />
      </svg>
    );
  }
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const vs = points.map((p) => p.v).concat(line);
  let lo = Math.min(...vs);
  let hi = Math.max(...vs);
  if (hi - lo < line * 0.0005) {
    lo -= line * 0.00025;
    hi += line * 0.00025;
  }
  const x = (t: number) => (t1 > t0 ? ((t - t0) / (t1 - t0)) * (w - pad * 2) + pad : w / 2);
  const y = (v: number) => h - pad - ((v - lo) / (hi - lo)) * (h - pad * 2);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const last = points[points.length - 1];
  const dir = last.v > line ? 'up' : last.v < line ? 'down' : 'flat';
  return (
    <svg className={`spark spark-${dir}`} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.18" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1="0" x2={w} y1={y(line)} y2={y(line)} className="spark-ref" />
      <path d={`${d}L${x(last.t).toFixed(1)},${h}L${x(points[0].t).toFixed(1)},${h}Z`} fill={`url(#g${id})`} stroke="none" />
      <path d={d} className="spark-line" vectorEffect="non-scaling-stroke" />
      <circle cx={x(last.t)} cy={y(last.v)} r="3.5" className="spark-dot" />
    </svg>
  );
}
