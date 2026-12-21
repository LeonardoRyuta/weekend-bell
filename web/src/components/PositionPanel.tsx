import { useApp } from '../state';
import { marketFloats, minReturnFor } from '../lib/draw';
import { sellProceeds, withSellFee } from '../lib/lmsr';
import { bucketRanges, toUsdc, usd } from '../lib/format';
import type { MarketSnapshot, Phase } from '../lib/types';
import type { Copy } from '../copy';
import { displayName } from '../copy';
import { describeBuckets, whereNoun } from '../trade/ticket';
import { rangeWords } from '../trade/RangePicker';
import { useTx } from '../status/TxStatus';
import { recordTrade } from '../bets/ledger';

/** Your bet on this market in sentences, with "Sell" while trading is open. */
export function PositionPanel({ snap, position, phase, copy }: { snap: MarketSnapshot; position: bigint[] | null; phase: Phase; copy: Copy }) {
  const { client, address, notify } = useApp();
  const { runTx, busy } = useTx();
  const m = snap.market;
  const ranges = bucketRanges(m);
  const name = displayName(m.symbol);

  if (!address) return null;
  const held = (position ?? []).map((s, i) => ({ i, s })).filter((x) => x.s > 0n);
  if (held.length === 0) return null;

  const { b, prior, shares } = marketFloats(m);
  const value = (sell: bigint[]) => withSellFee(sellProceeds(b, prior, shares, sell.map(toUsdc)), m.fee_bps);
  const pays = held.map((h) => toUsdc(h.s));
  const same = Math.max(...pays) - Math.min(...pays) < 0.005;
  const where = describeBuckets(
    ranges,
    held.map((h) => h.i),
  );

  const sell = async (which: number | 'all') => {
    if (!position) return;
    const vec = position.map((s, i) => (which === 'all' || which === i ? s : 0n));
    let q: bigint;
    try {
      q = await client.quoteSell(m.id, vec);
    } catch {
      notify({ kind: 'error', text: 'Couldn’t get a sell price. Nothing was sold. Try again in a moment.' });
      return;
    }
    const what = which === 'all' ? `your bet on ${name}` : `${rangeWords(ranges[which])} on ${name}`;
    await runTx({
      verb: 'Sell',
      what,
      key: `sell:${m.id}`,
      run: () => client.sell(address, m.id, vec, minReturnFor(q)),
      done: (r) => `Sold ${what} for ${usd(toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? q)))}.`,
      onDone: (r) => recordTrade(client.contractId, address, m.id, -toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? q))),
    });
  };
  const selling = busy(`sell:${m.id}`);

  return (
    <section className="position" aria-labelledby="pos-h">
      <h2 id="pos-h">Your bet here</h2>
      <p>
        You hold {whereNoun(where)}. If it {copy.verb} there you get{' '}
        <span className="fig won">{same ? usd(pays[0]) : `${usd(Math.min(...pays))} to ${usd(Math.max(...pays))}`}</span>
        {same ? '' : ', depending on the range'}.
      </p>
      {phase === 'Trading' && (
        <>
          <p>
            Selling now gets you about <span className="fig">{usd(value(position!))}</span>.{' '}
            <button className="btn btn-calm btn-sm" disabled={selling} onClick={() => void sell('all')}>
              {selling ? 'Selling…' : `Sell all for about ${usd(value(position!))}`}
            </button>
          </p>
          {held.length > 1 && (
            <details className="details">
              <summary>Sell one range</summary>
              <ul className="sell-list">
                {held.map(({ i, s }) => {
                  const v = value(position!.map((x, k) => (k === i ? x : 0n)));
                  return (
                    <li key={i}>
                      <span className="fig">{rangeWords(ranges[i])}</span> pays <span className="fig">{usd(toUsdc(s))}</span>.{' '}
                      <button className="btn-text" disabled={selling} onClick={() => void sell(i)} aria-label={`Sell ${rangeWords(ranges[i])} for about ${usd(v)}`}>
                        Sell for about {usd(v)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
