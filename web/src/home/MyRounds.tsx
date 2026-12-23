// Above the hero: the rounds you hold that are past "bets closed" (the last minutes, with a live
// winning / losing line and a countdown to the result), then the result when it lands: "Tesla ended
// $393.10 ▲. Your Higher won $18.91" with Collect and a share card.

import { useState } from 'react';
import { useApp, useNow } from '../state';
import { useBets } from '../bets/BetsProvider';
import { useCollect } from '../bets/useCollect';
import type { Bet } from '../bets/aggregate';
import { legsShort } from '../bets/position';
import { YourBet, type MarkPrice } from '../bets/YourBet';
import { useHlLive } from '../lib/hlStore';
import { useMarkets } from '../lib/useMarkets';
import { symbolInfo } from '../lib/symbols';
import { nyStamp, usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import { useTx } from '../status/TxStatus';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { downloadCard, shareLink, shareText, type ShareInput } from '../share/shareCard';

const SEEN_KEY = 'weekend-bell.results-seen.v1';
/** How long a result stays on Home after its round ends. */
const RESULT_MS = 60 * 60_000;

function readSeen(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};

const when = (b: Bet) => (b.mode === 'practice' ? localTime(b.endsAt) : nyStamp(new Date(b.endsAt), false));

export function MyRounds() {
  const { client } = useApp();
  const { here } = useBets();
  const now = useNow(1000);
  const [seen, setSeen] = useState<string[]>(readSeen);
  const key = (b: Bet) => `${client.contractId}:${b.marketId}`;
  const watching = here.filter((b) => b.state === 'waiting');
  const results = here
    .filter((b) => (b.state === 'won' || b.state === 'lost') && b.endsAt > now - RESULT_MS && b.settledAt !== null && !seen.includes(key(b)))
    .sort((a, b) => b.endsAt - a.endsAt)
    .slice(0, 3);
  if (!watching.length && !results.length) return null;
  const dismiss = (b: Bet) => {
    const next = [...seen, key(b)].slice(-200);
    setSeen(next);
    try {
      window.localStorage.setItem(SEEN_KEY, JSON.stringify(next));
    } catch {
      /* fine */
    }
  };
  return (
    <div className="myr">
      {results.map((b) => (
        <ResultBanner key={`r${b.marketId}`} bet={b} onDismiss={() => dismiss(b)} />
      ))}
      {watching.map((b) => (
        <Watch key={`w${b.marketId}`} bet={b} now={now} />
      ))}
    </div>
  );
}

/** Bets closed, result coming: the live line and the countdown. */
function Watch({ bet, now }: { bet: Bet; now: number }) {
  const { client } = useApp();
  const { markets } = useMarkets();
  const practice = bet.mode === 'practice';
  const coin = practice ? symbolInfo(bet.symbol, client.deployments).hlCoin : undefined;
  const hl = useHlLive(coin);
  const snap = markets?.find((s) => s.market.id === bet.marketId);
  const mark: MarkPrice = coin ? { price: hl.price, basis: 'live' } : { price: snap?.impliedOpen ?? null, basis: 'forecast' };
  const left = bet.endsAt - now;
  return (
    <section className="card myr-card myr-watch" aria-label={`${bet.name} result coming`}>
      <header className="myr-head">
        <Avatar symbol={bet.symbol} size="sm" />
        <strong>
          {bet.name} at {when(bet)}
        </strong>
        <span className="badge badge-muted">Bets closed</span>
        <span className="clock-chip num">
          <Icon name="clock" size={14} />
          {left > 0 ? (
            <>
              Result in <b>{mmss(left)}</b>
            </>
          ) : (
            <b>Result landing…</b>
          )}
        </span>
        {mark.price !== null && <span className="myr-price num">{usd(mark.price)}</span>}
      </header>
      <YourBet bet={bet} mark={mark} practice={practice} closed />
    </section>
  );
}

function ResultBanner({ bet, onDismiss }: { bet: Bet; onDismiss: () => void }) {
  const { notify } = useApp();
  const { collect } = useCollect();
  const { busy } = useTx();
  const won = bet.state === 'won';
  const ended = bet.settledAt ?? 0;
  const up = ended >= bet.ref;
  const paid = bet.paid !== null && bet.paid > 0.004 ? bet.paid : null;
  const pick = legsShort(bet.legs) || 'Your bet';
  const share: ShareInput = {
    name: bet.name,
    when: when(bet),
    pick: bet.legs.length === 1 ? bet.legs[0].long : pick,
    result: won ? 'won' : 'lost',
    amount: won ? bet.collect : paid,
    start: bet.ref,
    ended,
    practice: bet.mode === 'practice',
  };
  const collecting = busy(`collect:${bet.marketId}`);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${shareText(share)} ${shareLink(bet.marketId)}`);
      notify({ kind: 'ok', text: 'Copied the result and a link to the round.' });
    } catch {
      notify({ kind: 'error', text: 'Couldn’t copy. Your browser blocked the clipboard.' });
    }
  };
  return (
    <section className={`card myr-card myr-result ${won ? 'myr-won' : 'myr-lost'}`} aria-label={`${bet.name} result`}>
      <div className="myr-result-main">
        <span className={`myr-icon ${won ? 'up' : 'down'}`} aria-hidden="true">
          <Icon name={won ? 'trophy' : 'x'} size={22} />
        </span>
        <div className="grow">
          <p className="myr-big">
            {won ? (
              <>
                You won <span className="up num">{usd(bet.collect)}</span>
              </>
            ) : (
              <>
                You lost <span className="down num">{paid !== null ? usd(paid) : 'this one'}</span>
              </>
            )}
          </p>
          <p className="muted small num">
            {bet.name} at {when(bet)} ended {usd(ended)} <span className={up ? 'up' : 'down'}>{up ? '▲' : '▼'}</span> from {usd(bet.ref)}. Your bet: {pick}
            {won && paid !== null ? ` (paid ${usd(paid)})` : ''}.
          </p>
        </div>
      </div>
      <div className="myr-actions">
        {won && (
          <button type="button" className="btn btn-primary btn-sm" disabled={collecting} onClick={() => void collect({ marketId: bet.marketId, symbol: bet.symbol, where: bet.where, amount: bet.collect, kind: 'won', paid: bet.paid })}>
            {collecting ? 'Collecting…' : `Collect ${usd(bet.collect)}`}
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void downloadCard(share, `weekend-bell-${bet.symbol.toLowerCase()}-${bet.marketId}.png`)}>
          <Icon name="arrowDown" size={14} />
          Save image
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy()}>
          <Icon name="link" size={14} />
          Copy link
        </button>
        <button type="button" className="btn btn-ghost btn-sm myr-x" onClick={onDismiss} aria-label="Dismiss">
          <Icon name="x" size={16} />
        </button>
      </div>
    </section>
  );
}
