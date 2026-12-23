// The staircase on #/fake: the raw feed jumps to the pushed forecast at once; Weekend Guard climbs
// at most 3% per refresh and stops at its band around Friday's close. Pure SVG from guardPath.
import { useEffect, useRef, useState } from 'react';
import { usd } from '../lib/format';
import type { Step } from './fakeSim';

const H = 220;
const PAD = { l: 8, r: 104, t: 16, b: 26 };

/** The figure's width in CSS pixels, so labels keep their size on a phone. */
function useWidth(fallback: number) {
  const el = useRef<HTMLElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const node = el.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return [el, w] as const;
}

export function FakeStairs({ path, target, ref, bandBps }: { path: Step[]; target: number; ref: number; bandBps: number }) {
  const [el, W] = useWidth(640);
  if (path.length < 2 || !(ref > 0)) return null;
  const up = target >= path[0].price;
  const edge = ref * (1 + ((up ? 1 : -1) * bandBps) / 10_000);
  const last = path[path.length - 1];
  const tEnd = last.min + 5;
  const vals = [path[0].price, target, edge, ...path.map((s) => s.price), ...path.map((s) => s.tried ?? s.price)];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const x = (min: number) => PAD.l + ((W - PAD.l - PAD.r) * min) / tEnd;
  const y = (p: number) => PAD.t + ((H - PAD.t - PAD.b) * (hi - p)) / span;
  // Guard: a step-after line through every served price, flat after a refusal.
  let d = `M${x(0)},${y(path[0].price)}`;
  for (let i = 1; i < path.length; i++) d += ` H${x(path[i].min)} V${y(path[i].price)}`;
  d += ` H${x(tEnd)}`;
  const refused = path.find((s) => s.refused);
  const served = path.filter((s, i) => i > 0 && !s.refused);
  return (
    <figure className="fake-stairs" ref={el}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Raw feed jumps to ${usd(target)}; Weekend Guard steps ${served.map((s) => usd(s.price)).join(', ')}${refused ? `, then refuses ${usd(refused.tried ?? refused.price)}` : ''}`}>
        <line className="fs-band" x1={PAD.l} x2={W - PAD.r} y1={y(edge)} y2={y(edge)} />
        <text className="fs-label fs-band-label" x={W - PAD.r + 6} y={y(edge) + 4}>
          {up ? '+' : '−'}
          {bandBps / 100}% band
        </text>
        <path className="fs-raw" pathLength={1} d={`M${x(0)},${y(path[0].price)} V${y(target)} H${x(tEnd)}`} />
        <text className="fs-label fs-raw-label" x={W - PAD.r + 6} y={y(target) + 4}>
          Raw {usd(target)}
        </text>
        <path className="fs-guard" pathLength={1} d={d} style={{ animationDuration: `${0.6 * path.length}s` }} />
        {served.map((s, i) => (
          <g key={s.min} className="fs-in" style={{ animationDelay: `${0.6 * (i + 1)}s` }}>
            <circle className="fs-dot" cx={x(s.min)} cy={y(s.price)} r={4} />
            <text className="fs-label fs-step" x={x(s.min) + 6} y={y(s.price) + (up ? 16 : -8)}>
              {usd(s.price)}
            </text>
          </g>
        ))}
        {refused && (
          <g className="fs-refused fs-in" style={{ animationDelay: `${0.6 * path.length}s` }}>
            <line x1={x(refused.min) - 6} x2={x(refused.min) + 6} y1={y(refused.tried ?? refused.price) - 6} y2={y(refused.tried ?? refused.price) + 6} />
            <line x1={x(refused.min) - 6} x2={x(refused.min) + 6} y1={y(refused.tried ?? refused.price) + 6} y2={y(refused.tried ?? refused.price) - 6} />
            <text className="fs-label" x={x(refused.min) + 10} y={y(refused.tried ?? refused.price) + 4}>
              {usd(refused.tried ?? refused.price)} refused
            </text>
          </g>
        )}
        {!refused && (
          <text className="fs-label fs-guard-label" x={W - PAD.r + 6} y={y(last.price) + (Math.abs(y(last.price) - y(target)) < 16 ? 18 : 4)}>
            Guard {usd(last.price)}
          </text>
        )}
        {path.map((s) => (
          <text key={`t${s.min}`} className="fs-axis" x={x(s.min)} y={H - 6} textAnchor="middle">
            {s.min === 0 ? 'Now' : `+${s.min}m`}
          </text>
        ))}
      </svg>
    </figure>
  );
}
