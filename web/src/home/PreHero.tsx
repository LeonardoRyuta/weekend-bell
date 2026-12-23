// The practice hero before any chain data: Hyperliquid's live price and chart, and the round's
// times from the fixed practice schedule (rounds end at :00 and :30 UTC, bets close 5 minutes
// before). Shown on first paint and while the markets load; the real hero replaces it, with the
// start price and the odds read from the contract. No wallet or client needed.

import { useEffect, useState } from 'react';
import { usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import { pointsSince, useHlLive } from '../lib/hlStore';
import { PriceChart } from '../components/PriceChart';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';

const CYCLE_MS = 30 * 60_000;
const CLOSE_BEFORE_MS = 5 * 60_000;
/** The start price is taken when the round opens, 35 minutes before it ends. */
const ROUND_MS = CYCLE_MS + CLOSE_BEFORE_MS;

/** The practice round trading at `now` on the default schedule (pure; tested in preHero.test.ts). */
export function practiceRoundAt(now: number): { startsAt: number; closesAt: number; endsAt: number } {
  let endsAt = Math.ceil(now / CYCLE_MS) * CYCLE_MS;
  if (endsAt - CLOSE_BEFORE_MS <= now) endsAt += CYCLE_MS;
  return { startsAt: endsAt - ROUND_MS, closesAt: endsAt - CLOSE_BEFORE_MS, endsAt };
}

function useTick(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function PreHero({ coin = 'xyz:TSLA', symbol = 'TSLA', name = 'Tesla' }: { coin?: string; symbol?: string; name?: string }) {
  const now = useTick(1000);
  const hl = useHlLive(coin);
  const r = practiceRoundAt(now);
  // The start price is the candle at the round's start; the contract's own figure replaces it.
  const startCandle = hl.candles.find((c) => c.t <= r.startsAt && c.T >= r.startsAt);
  const line = startCandle?.c ?? hl.price;
  const from = r.startsAt - 10 * 60_000;
  return (
    <section className="card hero" aria-labelledby="hero-h" aria-busy="true">
      <div className="hero-main">
        <div className="hero-status">
          <Avatar symbol={symbol} size="sm" />
          <strong>{name}</strong>
          {hl.price !== null && (
            <span className="badge badge-live">
              <span className="live-dot" aria-hidden="true" />
              Live
            </span>
          )}
          <span className="clock-chip num">
            <Icon name="clock" size={14} />
            Bets close <b>{mmss(r.closesAt - now)}</b>
          </span>
          <span className="muted hero-result-at">Result {localTime(r.endsAt)}</span>
        </div>
        <h1 id="hero-h" className="hero-title">
          {name} at {localTime(r.endsAt)}: higher or lower?
        </h1>
        <p className="hero-sub">Practice free now, on prices that trade around the clock.</p>
        <div className="hero-figure">
          <p className="hero-label muted">Live price</p>
          <p className="hero-num">
            <span className="num">{hl.price !== null ? usd(hl.price) : <span className="skeleton" style={{ display: 'inline-block', width: 140, height: 36 }} />}</span>
          </p>
          <p className="hero-ref muted num">
            Start price <span className="skeleton" style={{ display: 'inline-block', width: 64, height: 12 }} />
          </p>
        </div>
        <div className="hero-btns side-btns side-btns-lg" aria-label="Loading the odds">
          <span className="side-btn side-up side-lg side-loading">
            <span className="side-main">
              <Icon name="arrowUp" size={18} />
              Higher
            </span>
            <span className="side-sub">loading odds…</span>
          </span>
          <span className="side-btn side-down side-lg side-loading">
            <span className="side-main">
              <Icon name="arrowDown" size={18} />
              Lower
            </span>
            <span className="side-sub">loading odds…</span>
          </span>
        </div>
        <p className="hero-honest muted small">Practice price from Hyperliquid (24/7), not the official exchange.</p>
      </div>
      <div className="hero-chart">
        {line !== null ? (
          <PriceChart
            points={pointsSince(hl.candles, from)}
            line={line}
            lineLabel="Start"
            from={from}
            to={r.endsAt}
            markers={[
              { at: r.startsAt, label: 'Opened' },
              { at: r.closesAt, label: 'Bets close' },
            ]}
            label={`${name} price this round`}
          />
        ) : (
          <span className="skeleton" style={{ height: 220 }} />
        )}
      </div>
    </section>
  );
}
