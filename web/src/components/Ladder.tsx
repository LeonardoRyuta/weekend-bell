import { bucketForGap } from '../lib/lmsr';
import { bucketRanges, refUsd, toUsdc, usd } from '../lib/format';
import type { MarketSnapshot } from '../lib/types';
import { rangeWords, sideOf } from '../trade/RangePicker';
import type { Copy } from '../copy';

const TONE = { up: 'rise', down: 'fall', flat: 'flat' } as const;

/** The final (or current) odds per range, highest first, with what a $1 bet pays and what you hold. */
export function Ladder({ snap, position, copy }: { snap: MarketSnapshot; position: bigint[] | null; pending?: bigint[] | null; copy: Copy }) {
  const m = snap.market;
  const ranges = bucketRanges(m);
  const ref = refUsd(m);
  const markBucket = bucketForGap(((snap.impliedOpen - ref) / ref) * 10_000, m.edges_bps);
  const settled = m.status === 'Settled';
  const maxOdds = Math.max(...snap.odds);

  return (
    <section className="ladder" aria-labelledby="ladder-h">
      <h2 id="ladder-h">{settled ? 'The odds when trading stopped' : 'The odds right now'}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{copy.rangeHead}</th>
            <th scope="col">Chance</th>
            <th scope="col" title="What a $1 bet on this range pays if it wins, at these odds">
              $1 pays
            </th>
            <th scope="col">{settled ? 'You held' : 'You hold'}</th>
          </tr>
        </thead>
        <tbody>
          {[...ranges].reverse().map((r) => {
            const i = r.index;
            const p = snap.odds[i];
            const mine = position ? toUsdc(position[i] ?? 0n) : 0;
            const win = settled && m.winning === i;
            return (
              <tr key={i} className={`range-row ${TONE[sideOf(m.edges_bps, i)]}${win ? ' is-win' : ''}${!settled && markBucket === i ? ' is-mark' : ''}`}>
                <th scope="row" className="fig">
                  {rangeWords(r)}
                  {win && <span className="range-note won"> {copy.wonHere.toLowerCase()}</span>}
                </th>
                <td className="range-odds">
                  <span className="odds-bar" style={{ ['--w' as string]: `${(p / maxOdds) * 100}%` }} />
                  <span className="fig">{(p * 100).toFixed(1)}%</span>
                </td>
                <td className="fig">{p > 0.0005 ? usd(1 / p) : '–'}</td>
                <td className="fig">{mine > 0 ? usd(mine) : <span className="muted">–</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
