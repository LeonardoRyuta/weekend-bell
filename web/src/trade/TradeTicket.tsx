import type { ComponentType, ReactNode } from 'react';
import { txUrl, usd, type BucketRange } from '../lib/format';
import { formatTicket, type ButtonState } from './ticket';
import { FeesCovered } from '../wallet/FeesCovered';
import { QuickTradesToggle } from '../wallet/QuickTradesToggle';

// The design lead's bottom sheet (components/ui/Sheet.tsx), if it is in the build: inline on wide
// screens, a bottom sheet with a peek row on phones.
interface SheetProps {
  peek: ReactNode;
  title: string;
  children: ReactNode;
}
const sheets = import.meta.glob<{ Sheet?: ComponentType<SheetProps> }>('../components/ui/Sheet.tsx', { eager: true });
const Sheet = Object.values(sheets)[0]?.Sheet ?? null;

export interface Receipt {
  text: string;
  hash: string;
  testnet: boolean;
}

interface Props {
  /** Display name of the stock. */
  name: string;
  ranges: BucketRange[];
  /** Compact range, e.g. "$99.50–$100.50". */
  rangeShort: string;
  /** Payout per range (USDC) of the pending trade alone. */
  payouts: number[];
  /** On-chain quote incl. fee (USDC); null while quoting or if it failed. */
  quote: number | null;
  estCost: number;
  quoting: boolean;
  chance: number;
  chanceAfter?: number;
  openDate: Date;
  practice: boolean;
  past: boolean;
  feeBps: number;
  /** One line: how the result is decided (from the copy table). */
  howSettled: string;
  budget: string;
  setBudget: (v: string) => void;
  button: ButtonState;
  onBuy: () => void;
  /** Extra notes (drawing scale, etc). */
  notes?: ReactNode;
  /** Set right after a buy: replaces the sentence until the person starts another. */
  receipt: Receipt | null;
  onAnother: () => void;
  /** Why this selection can't be bought (replaces the sentence), e.g. every range picked. */
  blocked?: string;
}

const AMOUNTS = [5, 10, 25, 100];

/** The ticket: what you pay, what you get, the most you can lose, one button that says what happens. */
export function TradeTicket(p: Props) {
  const hasTrade = p.payouts.some((x) => x > 0);
  const cost = p.quote ?? p.estCost;
  const t = formatTicket({
    symbol: p.name,
    ranges: p.ranges,
    payouts: p.payouts,
    cost,
    chance: p.chance,
    chanceAfter: p.chanceAfter,
    openDate: p.openDate,
    past: p.past,
    practice: p.practice,
    feeBps: p.feeBps,
  });

  const body = (
    <aside className="ticket" aria-labelledby="ticket-title">
      <h2 id="ticket-title" className="ticket-title">
        Your ticket
      </h2>
      <label className="field">
        <span className="field-label">Amount in test USDC</span>
        <span className="field-input field-money">
          <span className="field-prefix" aria-hidden="true">
            $
          </span>
          <input className="fig" inputMode="decimal" value={p.budget} onChange={(e) => p.setBudget(e.target.value.replace(/[^0-9.]/g, ''))} />
        </span>
      </label>
      <div className="amount-chips" role="group" aria-label="Quick amounts">
        {AMOUNTS.map((v) => (
          <button key={v} type="button" className="range-chip fig" aria-pressed={Number(p.budget) === v} onClick={() => p.setBudget(String(v))}>
            ${v}
          </button>
        ))}
      </div>

      {p.receipt ? (
        <div className="ticket-receipt" role="status">
          <p>{p.receipt.text}</p>
          <p>
            {p.receipt.testnet && p.receipt.hash ? (
              <a href={txUrl(p.receipt.hash)} target="_blank" rel="noreferrer">
                View receipt
              </a>
            ) : null}{' '}
            <button type="button" className="btn-text" onClick={p.onAnother}>
              Add another bet
            </button>
          </p>
        </div>
      ) : (
        <p className={`ticket-sentence${hasTrade && !p.blocked ? '' : ' is-empty'}`} aria-live="polite">
          {p.blocked ?? (hasTrade ? t.headline : 'Pick a range on the curve or in the list to start.')}
        </p>
      )}

      {hasTrade && !p.receipt && !p.blocked && (
        <dl className="ticket-lines">
          <div className="ticket-line">
            <dt>You pay</dt>
            <dd className="fig">{p.quote === null ? `about ${usd(p.estCost)}` : t.pay}</dd>
          </div>
          <div className="ticket-line">
            <dt>If it lands in your range you get</dt>
            <dd className="fig won">{t.get}</dd>
          </div>
          <div className="ticket-line is-key">
            <dt>Most you can lose</dt>
            <dd className="fig">{t.maxLoss}</dd>
          </div>
        </dl>
      )}
      {t.warn && !p.receipt && <p className="field-error">{t.warn}</p>}
      {p.notes}
      <button type="button" className="btn btn-act btn-block" onClick={p.onBuy} disabled={p.button.disabled} aria-disabled={p.button.disabled}>
        {p.button.label}
      </button>
      <QuickTradesToggle compact />
      <FeesCovered />
      {hasTrade && t.details.length > 0 && (
        <details className="details">
          <summary>Details</summary>
          <ul className="details-lines">
            <li>
              The crowd gives your range a {t.chance}
              {t.perDollar ? <>, so {t.perDollar.replace('$1 pays', 'each $1 pays')}</> : null}.
            </li>
            {t.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="ticket-foot">You can&rsquo;t lose more than you pay. {p.howSettled}</p>
    </aside>
  );

  if (!Sheet) return body;
  const peek = (
    <span className="ticket-peek">
      <span className="fig">{hasTrade ? `${usd(cost)} on ${p.rangeShort}` : 'Your ticket'}</span>
      <span>{p.button.label}</span>
    </span>
  );
  return (
    <Sheet peek={peek} title="Your ticket">
      {body}
    </Sheet>
  );
}
