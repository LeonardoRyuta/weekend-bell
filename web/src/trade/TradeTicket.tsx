import type { ReactNode } from 'react';
import { txUrl, usd, type BucketRange } from '../lib/format';
import { formatTicket, type OracleKindText } from './ticket';

interface Props {
  symbol: string;
  ranges: BucketRange[];
  /** Payout per range (USDC) of the pending trade alone. */
  payouts: number[];
  /** On-chain quote incl. fee, USDC; null while quoting or if the quote failed. */
  quote: number | null;
  estCost: number;
  quoting: boolean;
  chance: number;
  openDate: Date;
  oracle: OracleKindText;
  /** Rolling practice round: settle time in the viewer's zone instead of a Monday open. */
  practice?: boolean;
  feeBps: number;
  budget: string;
  setBudget: (v: string) => void;
  /** The buy button (state lives in the page). */
  action: ReactNode;
  /** Extra notes under the numbers (drawing scale, etc). */
  notes?: ReactNode;
  lastTx: { hash: string; text: string; testnet: boolean } | null;
}

/** The trade ticket, in sentences: what you win, when, what you pay, how it is settled. */
export function TradeTicket(p: Props) {
  const hasTrade = p.payouts.some((x) => x > 0);
  const cost = p.quote ?? p.estCost;
  const t = formatTicket({ symbol: p.symbol, ranges: p.ranges, payouts: p.payouts, cost, chance: p.chance, openDate: p.openDate, oracle: p.oracle, past: p.openDate.getTime() < Date.now(), practice: p.practice });

  return (
    <aside className="panel ticket" aria-labelledby="ticket-h">
      <h2 id="ticket-h">Your ticket</h2>
      <label className="field">
        <span>How much do you want to put in?</span>
        <span className="field-input">
          <input inputMode="decimal" value={p.budget} onChange={(e) => p.setBudget(e.target.value.replace(/[^0-9.]/g, ''))} aria-describedby="budget-unit" />
          <span id="budget-unit">test USDC</span>
        </span>
      </label>
      <div className="presets">
        {[10, 25, 100].map((v) => (
          <button key={v} className="link-btn" onClick={() => p.setBudget(String(v))}>
            ${v}
          </button>
        ))}
      </div>

      <div className={`ticket-text ${hasTrade ? '' : 'is-empty'}`} aria-live="polite">
        <p className="ticket-headline">{t.headline}</p>
        {hasTrade && (
          <p className="ticket-pay">
            {p.quote === null ? (p.quoting ? `Quoting on-chain… about ${usd(p.estCost)}.` : `About ${usd(p.estCost)} (estimate).`) : t.pay}{' '}
            <strong>{t.maxLoss}</strong>
          </p>
        )}
      </div>
      {hasTrade && (
        <dl className="quote">
          <div>
            <dt>Implied probability</dt>
            <dd>{(t.impliedP * 100).toFixed(1)}%</dd>
          </div>
          <div>
            <dt>Market&rsquo;s chance before you</dt>
            <dd>{(p.chance * 100).toFixed(1)}%</dd>
          </div>
          <div>
            <dt>Fee (included)</dt>
            <dd>{p.feeBps / 100}%</dd>
          </div>
        </dl>
      )}
      {hasTrade && <p className="muted small">{t.perDollar} The market&rsquo;s chance is what the odds said before your trade; your price is a little higher because your own buy moves the odds and includes the fee.</p>}
      {p.notes}
      {p.action}
      <p className="muted small">
        {t.settlement} Fully paid: you can never lose more than you pay and no one can liquidate you. The price is quoted by the
        contract and the trade reverts if it moves more than 1% before it lands.
      </p>
      {p.lastTx && (
        <p className="ticket-done small" role="status">
          {p.lastTx.text}{' '}
          {p.lastTx.testnet ? (
            <a href={txUrl(p.lastTx.hash)} target="_blank" rel="noreferrer">
              See it on stellar.expert
            </a>
          ) : (
            <span className="muted">Simulated tx {p.lastTx.hash.slice(0, 10)}…</span>
          )}
        </p>
      )}
    </aside>
  );
}
