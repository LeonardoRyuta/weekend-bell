import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { useApp, useNow } from '../state';
import { OFFICIAL_PYTH_VERIFIER, oracleKind } from '../lib/oracle';
import { bucketRanges, contractUrl, countdown, nyStamp, openDate, openUsd, refUsd, toUsdc, txUrl, usd } from '../lib/format';
import type { MarketSnapshot, Phase } from '../lib/types';
import { localTime } from '../lib/rolling';
import { copyFor, displayName, marketMode } from '../copy';
import { roundTimes, type Schedule } from '../trade/schedule';
import { describeBuckets, whereNoun } from '../trade/ticket';
import { rangeWords } from '../trade/RangePicker';
import { useCollect } from '../bets/useCollect';
import { useBets } from '../bets/BetsProvider';
import { useTx } from '../status/TxStatus';
import { Change } from './Change';

// The design lead's BellRing (components/ui/BellRing.tsx): one damped swing when `ring` changes.
const rings = import.meta.glob<{ BellRing?: ComponentType<{ ring: unknown; children: ReactNode }> }>('./ui/BellRing.tsx', { eager: true });
const BellRing = Object.values(rings)[0]?.BellRing ?? (({ children }: { ring: unknown; children: ReactNode }) => <>{children}</>);

function VoidedPanel({ snap, position }: { snap: MarketSnapshot; position: bigint[] | null }) {
  const { client, address, connect } = useApp();
  const { collect } = useCollect();
  const { busy } = useTx();
  const m = snap.market;
  const c = copyFor(marketMode(client, m));
  const [frozen, setFrozen] = useState<number[] | null>(null);
  useEffect(() => {
    void client.voidPrices(m.id).then(setFrozen);
  }, [client, m.id]);
  const ranges = bucketRanges(m);
  const held = (position ?? []).map((s, i) => ({ i, s })).filter((x) => x.s > 0n);
  const value = frozen && position ? Math.floor(position.reduce((a, s, i) => a + toUsdc(s) * frozen[i], 0) * 100) / 100 : null;

  return (
    <section className="settle" aria-labelledby="settle-h">
      <h2 id="settle-h">This {c.noun} was called off.</h2>
      <p>
        No valid price arrived within 72 hours, so the {c.noun} stopped at its last odds. Everyone who holds a range gets it
        back at those odds.
      </p>
      {!address ? (
        <button className="btn btn-calm" onClick={() => void connect()}>
          Sign in to check for a refund
        </button>
      ) : held.length === 0 ? (
        <p className="muted">You have nothing in this {c.noun}.</p>
      ) : (
        <>
          <p>
            You held {describeBuckets(ranges, held.map((h) => h.i))}.{' '}
            {value !== null ? (
              <>
                Your refund is <span className="fig">{usd(value)}</span>.
              </>
            ) : (
              'Reading the last odds…'
            )}
          </p>
          <button
            className="btn btn-act"
            disabled={busy(`collect:${m.id}`) || value === 0}
            onClick={() => void collect({ marketId: m.id, symbol: m.symbol, amount: value ?? 0, kind: 'refund' })}
          >
            {busy(`collect:${m.id}`) ? 'Refunding…' : value !== null ? `Refund ${usd(value)}` : 'Refund'}
          </button>
        </>
      )}
    </section>
  );
}

export function SettlementPanel({ snap, phase, position }: { snap: MarketSnapshot; phase: Phase; position: bigint[] | null }) {
  const { client, address, connect } = useApp();
  const { runTx, busy } = useTx();
  const { collect } = useCollect();
  const { here } = useBets();
  const m = snap.market;
  const mode = marketMode(client, m);
  const c = copyFor(mode);
  const practice = mode === 'practice';
  const name = displayName(m.symbol);
  const [settleHash, setSettleHash] = useState<string | null>(null);
  const [ring, setRing] = useState(0);
  const [collected, setCollected] = useState<number | null>(null);
  const now = useNow(1000);
  const times = roundTimes(snap, client.deployments?.schedule as Schedule | undefined);
  const verifier = client.deployments?.pythVerifier ?? OFFICIAL_PYTH_VERIFIER;
  const pyth = oracleKind(client) === 'pyth';
  const bet = here.find((b) => b.marketId === m.id);
  const lastPhase = useRef(phase);

  useEffect(() => {
    if (phase === 'Settled') void client.settleTxHash(m.id).then(setSettleHash);
    // The bell rings once when the result lands while you watch.
    if (lastPhase.current !== 'Settled' && phase === 'Settled') setRing((n) => n + 1);
    lastPhase.current = phase;
  }, [client, m.id, phase]);

  if (phase === 'Voided') return <VoidedPanel snap={snap} position={position} />;

  if (phase === 'Closed') {
    const taken = times.priceAt <= now;
    const at = practice ? `${localTime(times.priceAt)} your time` : `${nyStamp(openDate(m), false)} (${localTime(times.priceAt)} your time)`;
    return (
      <section className="settle" aria-labelledby="settle-h">
        <h2 id="settle-h">
          {taken
            ? practice
              ? `Price taken at ${localTime(times.priceAt)}. The result lands within a minute or two.`
              : 'The bell has rung. Waiting for the verified price.'
            : `Trading is closed. The price is taken at ${at}, in ${countdown(times.priceAt - now)}.`}
        </h2>
        {bet && (
          <p>
            You picked {whereNoun(bet.where)}. If it {c.verb} there you get <span className="fig won">{usd(bet.payMax)}</span>.
          </p>
        )}
        {pyth ? (
          <p className="muted">
            It settles on Pyth&rsquo;s price at exactly {nyStamp(openDate(m), false).replace(' ET', '')}:00.000 New York time. The contract
            checks it with Pyth&rsquo;s verifier on Stellar before it pays anyone, and anyone can submit it.
          </p>
        ) : null}
        {taken && client.mode === 'mock' && (
          <button
            className="btn btn-act"
            disabled={busy(`settle:${m.id}`)}
            onClick={() =>
              void (async () => {
                const user = address ?? (await connect());
                if (user) await runTx({ verb: 'Settle', what: `${name} (simulated)`, key: `settle:${m.id}`, run: () => client.settle(user, m.id, '') });
              })()
            }
          >
            Settle it now (simulated)
          </button>
        )}
      </section>
    );
  }

  // Settled
  const ref = refUsd(m);
  const open = openUsd(m);
  const win = bucketRanges(m)[m.winning];
  const claimable = position ? (position[m.winning] ?? 0n) : 0n;
  const heldAny = !!position && position.some((x) => x > 0n);
  const key = `collect:${m.id}`;
  const paid = bet?.paid ?? null;

  let headline: ReactNode;
  if (collected !== null) headline = <>Collected {usd(collected)}. It&rsquo;s in your account.</>;
  else if (claimable > 0n) headline = <>You won {usd(toUsdc(claimable))}.</>;
  else if (heldAny && bet)
    headline = (
      <>
        Your {paid ? `${usd(paid)} ` : ''}bet on {whereNoun(bet.where)} didn&rsquo;t land. It {c.verbPast} at {usd(open)}.
      </>
    );
  else
    headline = (
      <>
        It {c.verbPast} at <span className="fig">{usd(open)}</span>. The {rangeWords(win)} range won.
      </>
    );

  return (
    <section className={`settle settled${claimable > 0n || collected !== null ? ' is-won' : heldAny ? ' is-lost' : ''}`} aria-labelledby="settle-h">
      <BellRing ring={ring}>
        <p className="settle-price fig">
          {usd(open)} <Change from={ref} to={open} />
        </p>
      </BellRing>
      <h2 id="settle-h" aria-live="polite">
        {headline}
      </h2>
      {!address ? (
        <button className="btn btn-act" onClick={() => void connect()}>
          Sign in to collect if you won
        </button>
      ) : claimable > 0n && collected === null ? (
        <p>
          <button
            className="btn btn-act"
            disabled={busy(key)}
            onClick={() =>
              void collect({ marketId: m.id, symbol: m.symbol, amount: toUsdc(claimable), kind: 'won', where: bet?.where }).then((r) => {
                if (r) {
                  setCollected(typeof r.value === 'bigint' ? toUsdc(r.value) : toUsdc(claimable));
                  setRing((n) => n + 1);
                }
              })
            }
          >
            {busy(key) ? 'Collecting…' : `Collect ${usd(toUsdc(claimable))}`}
          </button>
        </p>
      ) : heldAny && claimable === 0n ? (
        <p>
          That&rsquo;s how it goes. <a href="#/">See what&rsquo;s trading now</a>
          {practice ? ' and try the next round.' : '.'}
        </p>
      ) : collected !== null ? (
        <p>
          <a href="#/">See what&rsquo;s trading now</a>
        </p>
      ) : null}
      <details className="details">
        <summary>How we know this price</summary>
        <p className="muted">
          {pyth
            ? `Pyth's price signed at ${nyStamp(openDate(m), false).replace(' ET', '')}:00.000 ET, regular session, checked on-chain by Pyth's Stellar verifier before the contract accepted it.`
            : practice
              ? `A test key gave the price for ${localTime(times.priceAt)} your time, and a stand-in verifier checked it on-chain. Practice only, not Pyth.`
              : 'Simulated in this browser with an invented price.'}{' '}
          Each share in the winning range pays $1.
        </p>
        {client.mode === 'testnet' && (
          <ul className="proof">
            <li>
              {settleHash ? (
                <a href={txUrl(settleHash)} target="_blank" rel="noreferrer">
                  The settlement transaction
                </a>
              ) : (
                <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
                  The contract&rsquo;s history
                </a>
              )}
            </li>
            <li>
              <a href={contractUrl(verifier)} target="_blank" rel="noreferrer">
                {pyth ? 'Pyth’s verifier contract' : 'The practice verifier (not Pyth)'}
              </a>
            </li>
          </ul>
        )}
      </details>
    </section>
  );
}
