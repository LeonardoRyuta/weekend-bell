// "Your bet: $10 Higher · pays $18.91 · Winning, $0.18 above the start": the position, wherever the
// round is shown (hero, round cards, market page), with a live winning / losing status.

import { useApp } from '../state';
import { usd } from '../lib/format';
import { symbolInfo } from '../lib/symbols';
import { useHlLive } from '../lib/hlStore';
import { siteMode } from '../copy';
import type { MarketSnapshot } from '../lib/types';
import { useBets } from './BetsProvider';
import type { Bet } from './aggregate';
import { legStatus, type Leg } from './position';
import { Icon } from '../components/ui/Icon';

/** The bet held on a market of the deployment in use, if any. */
export function useBetOn(marketId: number | undefined): Bet | undefined {
  const { here } = useBets();
  return marketId === undefined ? undefined : here.find((b) => b.marketId === marketId);
}

export interface MarkPrice {
  /** The price the bet is judged against now, or null while unknown. */
  price: number | null;
  /** 'live': Hyperliquid's live price (practice); 'forecast': the market's own forecast (weekend). */
  basis: 'live' | 'forecast';
}

/** The price a bet is winning or losing against right now. */
export function useMarkPrice(snap: Pick<MarketSnapshot, 'market' | 'impliedOpen'> | null | undefined): MarkPrice {
  const { client } = useApp();
  const practice = siteMode(client) === 'practice';
  const coin = snap && practice ? symbolInfo(snap.market.symbol, client.deployments).hlCoin : undefined;
  const hl = useHlLive(coin);
  if (coin) return { price: hl.price, basis: 'live' };
  return { price: snap ? snap.impliedOpen : null, basis: 'forecast' };
}

const whereWord = (practice: boolean) => (practice ? 'the start' : 'Friday’s close');

/** "Winning, $0.18 above the start" for one leg. */
export function statusText(leg: Leg, price: number, basis: MarkPrice['basis'], practice: boolean): { winning: boolean; text: string } {
  const st = legStatus(leg, price);
  const by = usd(st.by);
  const tail = basis === 'forecast' ? ' on the forecast' : '';
  if (leg.kind === 'range') return { winning: st.winning, text: st.winning ? `Winning${tail}: in your range` : `Losing${tail}: ${by} outside your range` };
  const side = price >= (leg.kind === 'higher' ? (leg.lo ?? 0) : (leg.hi ?? 0)) ? 'above' : 'below';
  return { winning: st.winning, text: `${st.winning ? 'Winning' : 'Losing'}${tail}: ${by} ${side} ${whereWord(practice)}` };
}

/**
 * The position pill. One leg: "Your bet  $10 Higher · pays $18.91   Winning: $0.18 above the start".
 * Several legs (a Higher and a Lower bet): one line each.
 */
export function YourBet({ bet, mark, practice, compact = false, closed = false }: { bet: Bet; mark: MarkPrice; practice: boolean; compact?: boolean; closed?: boolean }) {
  const single = bet.legs.length === 1;
  const paid = bet.paid !== null && bet.paid > 0.004 ? bet.paid : null;
  return (
    <div className={`yb${compact ? ' yb-compact' : ''}`} role="status" aria-label="Your bet">
      {bet.legs.map((leg, i) => {
        const st = mark.price !== null ? statusText(leg, mark.price, mark.basis, practice) : null;
        const tone = st ? (st.winning ? 'up' : 'down') : 'flat';
        return (
          <div key={i} className={`yb-row yb-${tone}`}>
            <span className="yb-label">{i === 0 ? (single ? 'Your bet' : 'Your bets') : ''}</span>
            <span className={`yb-side yb-side-${leg.kind}`}>
              {leg.kind !== 'range' && <Icon name={leg.kind === 'higher' ? 'arrowUp' : 'arrowDown'} size={14} />}
              <span className="num">{single && paid !== null ? `${usd(paid)} ` : ''}</span>
              {leg.short}
            </span>
            <span className="yb-pays muted num">pays {usd(leg.payout)}</span>
            {st && (
              <span className={`yb-status ${tone}`}>
                {compact ? (st.winning ? 'Winning' : 'Losing') : closed ? st.text.replace(/^Winning/, 'Winning now').replace(/^Losing/, 'Losing now') : st.text}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
