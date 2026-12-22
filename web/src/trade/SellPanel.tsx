import { useApp } from '../state';
import { marketFloats, minReturnFor } from '../lib/draw';
import { sellProceeds, withSellFee } from '../lib/lmsr';
import { bucketRanges, toUsdc, usd } from '../lib/format';
import type { Market } from '../lib/types';
import { displayName } from '../copy';
import { useTx } from '../status/TxStatus';
import { recordTrade } from '../bets/ledger';
import { selectionLabel } from './words';

/** The Sell tab: each range you hold, what it pays if right, and what selling gets you now. */
export function SellPanel({ market: m, position }: { market: Market; position: bigint[] }) {
  const { client, address, notify } = useApp();
  const { runTx, busy } = useTx();
  const ranges = bucketRanges(m);
  const name = displayName(m.symbol);
  // Adjacent ranges holding the same shares read as one bet ("$589.85+"), sold together.
  const groups: { idx: number[]; s: bigint }[] = [];
  position.forEach((s, i) => {
    if (s <= 0n) return;
    const g = groups[groups.length - 1];
    if (g && g.s === s && g.idx[g.idx.length - 1] === i - 1) g.idx.push(i);
    else groups.push({ idx: [i], s });
  });
  const { b, prior, shares } = marketFloats(m);
  const value = (sell: bigint[]) => withSellFee(sellProceeds(b, prior, shares, sell.map(toUsdc)), m.fee_bps);
  const selling = busy(`sell:${m.id}`);
  const total = value(position);

  const sell = async (which: number[] | 'all') => {
    if (!address) return;
    const vec = position.map((s, i) => (which === 'all' || which.includes(i) ? s : 0n));
    let q: bigint;
    try {
      q = await client.quoteSell(m.id, vec);
    } catch {
      notify({ kind: 'error', text: 'Couldn’t get a sell price. Nothing was sold.' });
      return;
    }
    const what = which === 'all' ? `your ${name} bet` : `${selectionLabel(ranges, which)} on ${name}`;
    const got = (r: { value?: bigint | number }) => toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? q));
    await runTx({
      verb: 'Sell',
      what,
      key: `sell:${m.id}`,
      run: () => client.sell(address, m.id, vec, minReturnFor(q)),
      done: (r) => `Sold ${what} for ${usd(got(r))}.`,
      onDone: (r) => recordTrade(client.contractId, address, m.id, -got(r)),
    });
  };

  return (
    <div className="tp-sell">
      <ul className="tp-held">
        {groups.map(({ idx, s }) => {
          const v = value(position.map((x, k) => (idx.includes(k) ? x : 0n)));
          const label = selectionLabel(ranges, idx);
          return (
            <li key={idx[0]}>
              <span>
                <strong>{label}</strong>
                <span className="muted">Payout if right {usd(toUsdc(s))}</span>
              </span>
              {groups.length > 1 && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={selling} onClick={() => void sell(idx)} aria-label={`Sell ${label} for about ${usd(v)}`}>
                  Sell {usd(v)}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="tp-payout">
        <span className="tp-label">You get now</span>
        <span className="tp-payout-num">≈ {usd(total)}</span>
      </div>
      <button type="button" className="btn btn-primary btn-lg btn-block tp-go" disabled={selling} onClick={() => void sell('all')}>
        {selling ? 'Selling…' : groups.length > 1 ? `Sell all ${usd(total)}` : `Sell ${usd(total)}`}
      </button>
      <p className="tp-fine">Price includes a {m.fee_bps / 100}% fee.</p>
    </div>
  );
}
