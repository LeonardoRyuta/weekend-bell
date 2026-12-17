import { useState } from 'react';
import { useApp } from '../state';
import { marketFloats, minReturnFor } from '../lib/draw';
import { sellProceeds, withSellFee } from '../lib/lmsr';
import { bucketRanges, num, toUsdc, usd } from '../lib/format';
import type { MarketSnapshot, Phase } from '../lib/types';

/** Your shares per range, what each pays if it wins, and sell buttons while trading is open. */
export function PositionPanel({ snap, position, phase }: { snap: MarketSnapshot; position: bigint[] | null; phase: Phase }) {
  const { client, address, run, notify } = useApp();
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  const m = snap.market;
  const ranges = bucketRanges(m);

  if (!address) {
    return (
      <section className="panel position" aria-labelledby="pos-h">
        <h2 id="pos-h">Your position</h2>
        <p className="muted">Connect a wallet to see your shares here.</p>
      </section>
    );
  }
  const held = (position ?? []).map((s, i) => ({ i, s })).filter((x) => x.s > 0n);
  const { b, prior, shares } = marketFloats(m);
  const value = (sell: bigint[]) => withSellFee(sellProceeds(b, prior, shares, sell.map(toUsdc)), m.fee_bps);

  const sell = async (which: number | 'all') => {
    if (!position) return;
    const vec = position.map((s, i) => (which === 'all' || which === i ? s : 0n));
    setBusy(which);
    try {
      const q = await client.quoteSell(m.id, vec);
      await run(
        `Sell for ${usd(toUsdc(q))}`,
        () => client.sell(address, m.id, vec, minReturnFor(q)),
        (r) => `Sold for ${usd(toUsdc(typeof r.value === 'bigint' ? r.value : BigInt(r.value ?? q)))}.`,
      );
    } catch (e) {
      notify({ kind: 'error', text: `Could not get a sell quote. ${(e as Error).message}` });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="panel position" aria-labelledby="pos-h">
      <h2 id="pos-h">Your position</h2>
      {held.length === 0 ? (
        <p className="muted">
          {phase === 'Trading' ? 'No shares yet. Draw your prediction or pick Up, Flat or Down to buy.' : 'This wallet holds no shares in this market.'}
        </p>
      ) : (
        <>
          <table className="pos-table">
            <thead>
              <tr>
                <th scope="col">Range</th>
                <th scope="col">Shares</th>
                <th scope="col">Pays if it wins</th>
                {phase === 'Trading' && <th scope="col">Sell now ≈</th>}
              </tr>
            </thead>
            <tbody>
              {held.map(({ i, s }) => (
                <tr key={i} className={m.status === 'Settled' && m.winning === i ? 'is-win' : ''}>
                  <th scope="row">{ranges[i].priceLabel}</th>
                  <td>{num(toUsdc(s))}</td>
                  <td>{usd(toUsdc(s))}</td>
                  {phase === 'Trading' && (
                    <td>
                      {usd(value(position!.map((x, k) => (k === i ? x : 0n))))}{' '}
                      <button className="link-btn" disabled={busy !== null} onClick={() => void sell(i)}>
                        {busy === i ? 'Selling…' : 'Sell'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {phase === 'Trading' && held.length > 1 && (
            <button className="btn btn-quiet" disabled={busy !== null} onClick={() => void sell('all')}>
              {busy === 'all' ? 'Selling…' : `Sell everything for ≈ ${usd(value(position!))}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
