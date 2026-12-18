import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { PythCredit } from './PythCredit';
import { OFFICIAL_PYTH_VERIFIER, SYNTHETIC_ORACLE_LABEL, oracleKind } from '../lib/oracle';
import { bucketRanges, contractUrl, num, nyStamp, openDate, openUsd, refUsd, signedPct, toUsdc, txUrl, usd } from '../lib/format';
import type { MarketSnapshot, Phase } from '../lib/types';


function VoidedPanel({ snap, position, busy, onRefund }: { snap: MarketSnapshot; position: bigint[] | null; busy: boolean; onRefund: () => void }) {
  const { client, address, connect } = useApp();
  const m = snap.market;
  const [frozen, setFrozen] = useState<number[] | null>(null);
  useEffect(() => {
    void client.voidPrices(m.id).then(setFrozen);
  }, [client, m.id]);
  const ranges = bucketRanges(m);
  const held = (position ?? []).map((s, i) => ({ i, s })).filter((x) => x.s > 0n);
  const value = frozen && position ? position.reduce((a, s, i) => a + toUsdc(s) * frozen[i], 0) : null;

  return (
    <section className="panel settle" aria-labelledby="settle-h">
      <h2 id="settle-h">This market was voided</h2>
      <p>
        No valid opening price arrived within 72 hours, so the market stopped at its final odds. Each share is refunded at
        the price it had then: refund value = Σ shares × frozen odds.
      </p>
      {!address ? (
        <button className="btn btn-quiet" onClick={() => void connect()}>
          Connect to check for a refund
        </button>
      ) : held.length === 0 ? (
        <p className="muted small">This wallet holds no shares in this market.</p>
      ) : (
        <>
          <table className="pos-table">
            <thead>
              <tr>
                <th scope="col">Range</th>
                <th scope="col">Shares</th>
                <th scope="col">Frozen odds</th>
                <th scope="col">Refund</th>
              </tr>
            </thead>
            <tbody>
              {held.map(({ i, s }) => (
                <tr key={i}>
                  <th scope="row">{ranges[i].priceLabel}</th>
                  <td>{num(toUsdc(s))}</td>
                  <td>{frozen ? `${(frozen[i] * 100).toFixed(2)}%` : '…'}</td>
                  <td>{frozen ? usd(toUsdc(s) * frozen[i]) : '…'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn btn-brass settle-action" disabled={busy || value === 0} onClick={onRefund}>
            {busy ? 'Refunding…' : value !== null ? `Refund ${usd(Math.floor(value * 1e7) / 1e7)}` : 'Refund'}
          </button>
          {!frozen && <p className="muted small">Frozen odds could not be read; the contract still pays at the frozen odds.</p>}
        </>
      )}
    </section>
  );
}

export function SettlementPanel({ snap, phase, position }: { snap: MarketSnapshot; phase: Phase; position: bigint[] | null }) {
  const { client, address, connect, run } = useApp();
  const m = snap.market;
  const [settleHash, setSettleHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ranges = bucketRanges(m);
  const bellPassed = openDate(m).getTime() <= Date.now();
  const verifier = client.deployments?.pythVerifier ?? OFFICIAL_PYTH_VERIFIER;
  const synthetic = oracleKind(client) === 'synthetic';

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
        {synthetic ? (
          <p>
            <strong className="synthetic-oracle">{SYNTHETIC_ORACLE_LABEL}.</strong> This deployment settles on a price signed by
            a mock verifier at {nyStamp(openDate(m)).replace(' ET', '')}:00.000 New York time. It shows the contract mechanics
            only; the price is not Pyth data.
          </p>
        ) : (
        <p>
          This market settles on the Pyth price signed at exactly {nyStamp(openDate(m)).replace(' ET', '')}:00.000 New York time,
          regular session{m.min_publishers ? `, with at least ${m.min_publishers} publishers` : ''}. Only one message in the world matches that feed, channel, timestamp and session, and the contract checks
          its signature with Pyth&rsquo;s verifier on Stellar. Anyone can submit it.
        </p>
        )}
        {bellPassed && client.mode === 'mock' ? (
          <>
            <p className="muted small">In mock mode settlement is simulated with the synthetic opening price.</p>
            <button
              className="btn btn-brass"
              disabled={busy}
              onClick={() => void withWallet((user) => run('Settle (simulated)', () => client.settle(user, m.id, '')))}
            >
              {busy ? 'Settling…' : 'Settle (simulated)'}
            </button>
          </>
        ) : (
          <p className="muted small">
            {bellPassed
              ? synthetic
                ? 'The keeper submits the mock-signed opening message shortly after the bell.'
                : 'The keeper submits the signed opening message shortly after the bell. Anyone with a Pyth Pro key can submit it too.'
              : 'The keeper submits the signed opening message right after the bell.'}
          </p>
        )}
      </section>
    );
  }

  if (phase === 'Voided') {
    return <VoidedPanel snap={snap} position={position} busy={busy} onRefund={() => void withWallet((u) => run('Refund', () => client.refund(u, m.id), (r) => `Refunded ${usd(toUsdc(BigInt(r.value ?? 0)))}.`))} />;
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
        <span className="muted small">{synthetic ? 'Opened at (synthetic)' : 'Opened at'}</span>
        <span className="display settle-price">{usd(open)}</span>
        <span className={gap >= 0 ? 'up' : 'down'}>
          {signedPct(gap)} from Friday&rsquo;s {usd(ref)}
        </span>
        <PythCredit what="Verified price" />
      </div>
      <div className="settle-body">
        <h2 id="settle-h">
          Winning range: {win.priceLabel} <span className="muted">({win.label})</span>
        </h2>
        {synthetic ? (
          <p className="muted">
            <strong className="synthetic-oracle">{SYNTHETIC_ORACLE_LABEL}.</strong> Price signed by a mock verifier for{' '}
            {nyStamp(openDate(m)).replace(' ET', '')}:00.000 ET and checked on-chain by that mock verifier. Each winning share pays
            1 test USDC.
          </p>
        ) : (
          <p className="muted">
            {client.mode === 'mock' ? 'In the real app: the ' : ''}Pyth price signed at {nyStamp(openDate(m)).replace(' ET', '')}:00.000 ET, regular session, checked on-chain by Pyth&rsquo;s
            Stellar verifier before the contract accepted it. Each winning share pays 1 test USDC.
          </p>
        )}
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
              {synthetic ? 'Mock verifier contract (not Pyth)' : 'Pyth verifier contract'}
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
