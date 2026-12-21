import { bucketForGap } from '../lib/lmsr';
import { bucketRanges, num, refUsd, toUsdc } from '../lib/format';
import type { MarketSnapshot } from '../lib/types';
import { sideOf } from '../trade/RangePicker';
import { useApp } from '../state';
import { isRolling } from '../lib/rolling';

/** The opening ranges, highest at the top, with the market's odds and what a share pays. */
export function Ladder({ snap, position, pending }: { snap: MarketSnapshot; position: bigint[] | null; pending: bigint[] | null }) {
  const m = snap.market;
  const ranges = bucketRanges(m);
  const ref = refUsd(m);
  const markBucket = bucketForGap(((snap.impliedOpen - ref) / ref) * 10_000, m.edges_bps);
  const settled = m.status === 'Settled';
  const maxOdds = Math.max(...snap.odds);
  const rolling = isRolling(useApp().client.deployments);

  return (
    <section className="panel ladder" aria-labelledby="ladder-h">
      <h2 id="ladder-h">Odds ladder</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{rolling ? 'Settle price' : 'Monday open'}</th>
            <th scope="col">Gap</th>
            <th scope="col" className="ladder-odds-h">
              Market odds
            </th>
            <th scope="col" title="What one dollar returns if this range wins, at the current price">
              Return
            </th>
            <th scope="col">Your shares</th>
          </tr>
        </thead>
        <tbody>
          {[...ranges].reverse().map((r) => {
            const i = r.index;
            const p = snap.odds[i];
            const mine = position ? toUsdc(position[i] ?? 0n) : 0;
            const add = pending ? toUsdc(pending[i] ?? 0n) : 0;
            const cls = [
              settled && m.winning === i ? 'is-win' : '',
              !settled && markBucket === i ? 'is-mark' : '',
              `is-${sideOf(m.edges_bps, i)}`,
            ].join(' ');
            return (
              <tr key={i} className={cls}>
                <th scope="row">
                  {r.priceLabel}
                  {settled && m.winning === i && <span className="tag">{rolling ? 'settled here' : 'opened here'}</span>}
                  {!settled && markBucket === i && <span className="tag tag-mark">weekend mark</span>}
                </th>
                <td className="muted">{r.label}</td>
                <td className="ladder-odds">
                  <span className="obar" style={{ width: `${(p / maxOdds) * 100}%` }} />
                  <span className="opct">{(p * 100).toFixed(1)}%</span>
                </td>
                <td>{p > 0 ? `${num(1 / p, 1)}×` : '–'}</td>
                <td>
                  {mine > 0 ? num(mine) : ''}
                  {add > 0 && <span className="pending"> +{num(add)}</span>}
                  {mine === 0 && add === 0 && <span className="muted">·</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
