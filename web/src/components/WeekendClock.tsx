import { useEffect, useState } from 'react';
import { countdown, nyStamp, phaseOf } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import { oracleKind } from '../lib/oracle';
import { isRolling, localTime, nextRun } from '../lib/rolling';
import { useApp } from '../state';
import type { MarketSnapshot } from '../lib/types';

/** Markets trading now, and the soonest close among them. */
export function tradingSummary(markets: MarketSnapshot[] | null | undefined, now: number): { count: number; nextClose: number | null } {
  const open = (markets ?? []).filter((m) => phaseOf(m.market, now) === 'Trading');
  const closes = open.map((m) => Number(m.market.close_ts) * 1000);
  return { count: open.length, nextClose: closes.length ? Math.min(...closes) : null };
}

/** Reads the market list itself when the page does not pass one in. */
function useMarketsFallback(given: MarketSnapshot[] | null | undefined): MarketSnapshot[] | null {
  const { client, version } = useApp();
  const [own, setOwn] = useState<MarketSnapshot[] | null>(null);
  const need = given === undefined;
  useEffect(() => {
    if (!need) return;
    let live = true;
    const load = () => void client.listMarkets().then((m) => live && setOwn(m), () => undefined);
    load();
    const t = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [client, version, need]);
  return need ? own : given;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The hero: the weekend as a single line, Friday's closing bell to Monday's opening bell.
 * When markets are trading it says so and counts down to the next close instead of to Friday.
 * On practice (synthetic) deployments it describes the short practice rounds instead.
 */
export function WeekendClock({ now, markets: given }: { now: number; markets?: MarketSnapshot[] | null }) {
  const { client } = useApp();
  const markets = useMarketsFallback(given);
  const practice = oracleKind(client) === 'synthetic';
  const w = weekendWindow(new Date(now));
  const start = w.fridayClose.getTime();
  const end = w.mondayBell.getTime();
  const span = end - start;
  const at = (t: number) => `${Math.min(100, Math.max(0, ((t - start) / span) * 100))}%`;
  const cutoff = w.sundayCutoff.getTime();
  const inside = w.inWeekend;
  const { count, nextClose } = tradingSummary(markets, now);

  let title: string;
  let sub: string;
  let n: string;
  let label: string;
  if (practice) {
    title = 'Practice the Monday open.';
    sub = 'Fake prices, real contract.';
    const rolling = isRolling(client.deployments);
    const soonest = (markets ?? []).filter((m) => phaseOf(m.market, now) === 'Trading').sort((a, b) => Number(a.market.close_ts - b.market.close_ts))[0];
    if (count > 0 && nextClose) {
      n = countdown(nextClose - now);
      label = rolling && soonest
        ? `left to trade · ${plural(count, 'practice round', 'practice rounds')} open, settles at ${localTime(Number(soonest.market.open_ts_us / 1000n))} (your time)`
        : `left to trade · ${plural(count, 'practice market', 'practice markets')} open, then the round settles`;
    } else if (rolling && markets) {
      const next = nextRun(now, client.deployments?.schedule);
      n = countdown(next - now);
      label = `until the next practice round opens at ${localTime(next)} (your time)`;
    } else {
      n = markets ? '—' : '…';
      label = markets ? 'No practice round is trading right now. A new one opens every 30 minutes' : 'Reading markets';
    }
  } else if (count > 0 && nextClose) {
    title = inside ? 'The stock market is closed.' : 'Markets are trading.';
    sub = 'Trade where it opens on Monday.';
    n = countdown(nextClose - now);
    label = `left to trade · ${plural(count, 'market', 'markets')} open`;
  } else {
    title = inside ? 'The stock market is closed.' : 'Stocks close Friday at 16:00.';
    sub = inside ? 'Trade where it opens on Monday.' : 'Trade where they open on Monday.';
    n = countdown((inside ? end : start) - now);
    label = inside ? 'until the Monday bell' : 'until Friday’s closing bell, when new markets open';
  }

  return (
    <section className="clock" aria-label={practice ? 'Practice rounds' : 'Weekend timeline in New York time'}>
      <div className="clock-head">
        <h1 className="display">
          {title}
          <br />
          <span className="display-sub">{sub}</span>
        </h1>
        <div className="clock-count">
          <span className="clock-count-n">{n}</span>
          <span className="clock-count-l">{label}</span>
        </div>
      </div>
      {practice ? (
        <div className="track" role="img" aria-label="A practice round: trade, trading stops, then a test-signed price settles it">
          <div className="track-bar">
            <div className="track-trade" style={{ width: '70%' }} />
            <div className="track-quiet" style={{ left: '70%', right: 0 }} />
          </div>
          <div className="track-ticks">
            <div className="tick-label" style={{ left: '0%' }}>
              <strong>Round opens</strong>
              <span>draw your prediction and buy</span>
            </div>
            <div className="tick-label tick-mid" style={{ left: '70%' }}>
              <strong>Trading stops</strong>
              <span>no more buys or sells</span>
            </div>
            <div className="tick-label tick-end" style={{ left: '100%' }}>
              <strong>Settles</strong>
              <span>a test-signed price picks the winning range, claim your payout</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="track" role="img" aria-label={`Friday close ${nyStamp(w.fridayClose)}, trading cutoff ${nyStamp(w.sundayCutoff)}, Monday bell ${nyStamp(w.mondayBell)}`}>
          <div className="track-bar">
            <div className="track-trade" style={{ width: at(cutoff) }} />
            <div className="track-quiet" style={{ left: at(cutoff), right: 0 }} />
            {inside && <div className="track-now" style={{ left: at(now) }} title="Now" />}
          </div>
          <div className="track-ticks">
            <div className="tick-label" style={{ left: '0%' }}>
              <strong>Friday 16:00</strong>
              <span>closing price recorded</span>
            </div>
            <div className="tick-label tick-mid" style={{ left: at(cutoff) }}>
              <strong>Sunday 18:00</strong>
              <span>trading stops as futures reopen</span>
            </div>
            <div className="tick-label tick-end" style={{ left: '100%' }}>
              <strong>Monday 09:30:00.000</strong>
              <span>signed opening price settles every market</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
