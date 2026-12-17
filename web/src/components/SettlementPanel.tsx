import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { findFixture, loadOpenPayload } from '../lib/fixtures';
import { bucketRanges, contractUrl, nyStamp, openDate, openUsd, refUsd, signedPct, toUsdc, txUrl, usd } from '../lib/format';
import type { MarketSnapshot, Phase } from '../lib/types';

const PYTH_TESTNET = 'CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52';

export function SettlementPanel({ snap, phase, position }: { snap: MarketSnapshot; phase: Phase; position: bigint[] | null }) {
  const { client, address, connect, run } = useApp();
  const m = snap.market;
  const [settleHash, setSettleHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ranges = bucketRanges(m);
  const fixture = findFixture(m.symbol, m.open_ts_us);
  const bellPassed = openDate(m).getTime() <= Date.now();
  const verifier = client.deployments?.pythVerifier ?? PYTH_TESTNET;

  useEffect(() => {
    if (phase === 'Settled') void client.settleTxHash(m.id).then(setSettleHash);
  }, [client, m.id, phase]);

  const withWallet = async (fn: (user: string) => Promise<unknown>) => {
    const user = address ?? (await connect());
    if (!user) return;
    setBusy(true);
    try {
      await fn(user);
    } finally {
      setBusy(false);
    }
  };

  if (phase === 'Closed') {
    return (
      <section className="panel settle" aria-labelledby="settle-h">
        <h2 id="settle-h">Trading is closed. Waiting for the bell.</h2>
        <p>
          This market settles on the Pyth price signed at exactly {nyStamp(openDate(m)).replace(' ET', '')}:00.000 New York time,
          regular session. Only one message in the world matches that feed, channel, timestamp and session, and the contract checks
          its signature with Pyth&rsquo;s verifier on Stellar. Anyone can submit it.
        </p>
        {bellPassed && fixture ? (
          <>
            <p className="muted small">
              The signed message for this open is archived in the repo ({fixture.name}). Submitting it settles the market for
              everyone.
            </p>
            <button
              className="btn btn-brass"
              disabled={busy}
              onClick={() =>
                void withWallet(async (user) => {
                  const hex = await loadOpenPayload(fixture.name);
                  await run('Settle with the signed Pyth open', () => client.settle(user, m.id, hex));
                })
              }
            >
              {busy ? 'Settling…' : 'Settle with the signed Pyth open'}
            </button>
          </>
        ) : (
          <p className="muted small">
            {bellPassed ? 'The keeper submits the signed opening message shortly after the bell.' : 'The keeper submits the signed opening message right after the bell.'}
          </p>
        )}
      </section>
    );
  }

  if (phase === 'Voided') {
    return (
      <section className="panel settle" aria-labelledby="settle-h">
        <h2 id="settle-h">This market was voided</h2>
        <p>No valid opening message arrived within 72 hours of the planned open, so every trader can take back what they paid, minus fees.</p>
        <button className="btn btn-brass" disabled={busy} onClick={() => void withWallet((u) => run('Refund', () => client.refund(u, m.id)))}>
          {busy ? 'Refunding…' : 'Refund my payment'}
        </button>
      </section>
    );
  }

  // Settled
  const ref = refUsd(m);
  const open = openUsd(m);
  const gap = ((open - ref) / ref) * 10_000;
  const win = ranges[m.winning];
  const claimable = position ? position[m.winning] ?? 0n : 0n;

  return (
    <section className="panel settle settled" aria-labelledby="settle-h">
      <div className="settle-open">
        <span className="muted small">Opened at</span>
        <span className="display settle-price">{usd(open)}</span>
        <span className={gap >= 0 ? 'up' : 'down'}>
          {signedPct(gap)} from Friday&rsquo;s {usd(ref)}
        </span>
      </div>
      <div className="settle-body">
        <h2 id="settle-h">
          Winning range: {win.priceLabel} <span className="muted">({win.label})</span>
        </h2>
        <p className="muted">
          Pyth price signed at {nyStamp(openDate(m)).replace(' ET', '')}:00.000 ET, regular session, checked on-chain by Pyth&rsquo;s
          Stellar verifier before the contract accepted it. Each winning share pays 1 test USDC.
        </p>
        <ul className="proof">
          <li>
            {settleHash && client.mode === 'testnet' ? (
              <a href={txUrl(settleHash)} target="_blank" rel="noreferrer">
                Settlement transaction on stellar.expert
              </a>
            ) : settleHash ? (
              <span>Simulated settlement {settleHash.slice(0, 12)}…</span>
            ) : (
              <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
                Settlement is in the contract&rsquo;s history on stellar.expert
              </a>
            )}
          </li>
          <li>
            <a href={contractUrl(verifier)} target="_blank" rel="noreferrer">
              Pyth verifier contract
            </a>
          </li>
        </ul>
        {address ? (
          claimable > 0n ? (
            <button className="btn btn-brass" disabled={busy} onClick={() => void withWallet((u) => run(`Claim ${usd(toUsdc(claimable))}`, () => client.claim(u, m.id)))}>
              {busy ? 'Claiming…' : `Claim ${usd(toUsdc(claimable))}`}
            </button>
          ) : (
            <p className="muted small">Nothing to claim for this wallet.</p>
          )
        ) : (
          <button className="btn btn-quiet" onClick={() => void connect()}>
            Connect to check for winnings
          </button>
        )}
      </div>
    </section>
  );
}
