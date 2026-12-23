import { useState, type ReactNode, type RefObject } from 'react';
import { num, txUrl, usd } from '../lib/format';
import type { ButtonState } from './ticket';
import { chanceLabel, profitLabel } from './words';

export interface Receipt {
  /** "Bought $10.00 of $99.50 – $100.50". */
  text: string;
  hash: string;
  testnet: boolean;
}

interface Props {
  /** Selected range(s), e.g. "$99.50 – $100.50". Empty when nothing is picked. */
  selection: string;
  /** Market chance of the selection, before the trade. */
  chance: number;
  budget: string;
  setBudget: (v: string) => void;
  /** Balance in USDC for the Max chip; null when signed out or unknown. */
  balance: number | null;
  /** On-chain quote incl. fee (USDC); null while quoting. */
  quote: number | null;
  estCost: number;
  /** What you get if it lands in your range (USDC); 0 with no trade. */
  payout: number;
  feeBps: number;
  button: ButtonState;
  onBuy: () => void;
  /** Set right after a buy: replaces the numbers until the person starts another. */
  receipt: Receipt | null;
  onAnother: () => void;
  /** One short line when the selection can't be bought (e.g. every range picked). */
  warn?: string | null;
  feesCovered: boolean;
  /** The Sell tab's body; the tab shows only when this is set (you hold something). */
  sell?: ReactNode;
  amountRef?: RefObject<HTMLInputElement | null>;
}

const CHIPS = [5, 10, 25, 100];

/** Buy (and Sell, when you hold something): amount, quick chips, the payout if right, one button. */
export function TradePanel(p: Props) {
  const [tab, setTab] = useState<'buy' | 'sell'>('buy');
  const showSell = !!p.sell && tab === 'sell';
  const cost = p.quote ?? p.estCost;
  const has = p.payout > 0 && cost > 0;
  const amount = Math.max(0, Number(p.budget) || 0);
  const fee = cost - cost / (1 + p.feeBps / 10_000);
  const avg = has ? (cost / p.payout) * 100 : 0;
  const add = (v: number) => p.setBudget(String(Math.round((amount + v) * 100) / 100));

  return (
    <div className="tp">
      <div className="tabs tp-tabs" role="tablist" aria-label="Trade">
        <button type="button" role="tab" className="tab" aria-selected={!showSell} onClick={() => setTab('buy')}>
          Buy
        </button>
        {p.sell && (
          <button type="button" role="tab" className="tab" aria-selected={showSell} onClick={() => setTab('sell')}>
            Sell
          </button>
        )}
      </div>

      {showSell ? (
        p.sell
      ) : (
        <>
          <div className="tp-pick" aria-live="polite">
            {p.selection ? (
              <>
                <strong className="tp-range">{p.selection}</strong>
                <span className="muted">{chanceLabel(p.chance)} chance</span>
              </>
            ) : (
              <span className="muted">Pick Higher, Lower or a price range</span>
            )}
          </div>

          <label className="tp-field">
            <span className="tp-label">Amount</span>
            <span className="tp-amount">
              <span className="tp-prefix" aria-hidden="true">
                $
              </span>
              <input
                ref={p.amountRef}
                className="tp-input"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Amount in dollars"
                value={p.budget}
                onChange={(e) => p.setBudget(e.target.value.replace(/[^0-9.]/g, ''))}
              />
            </span>
          </label>
          <div className="tp-chips" role="group" aria-label="Add to amount">
            {CHIPS.map((v) => (
              <button key={v} type="button" className="chip" onClick={() => add(v)}>
                +${v}
              </button>
            ))}
            <button
              type="button"
              className="chip"
              disabled={p.balance === null || p.balance < 0.01}
              onClick={() => p.balance !== null && p.setBudget(String(Math.floor(p.balance * 100) / 100))}
            >
              Max
            </button>
          </div>

          {p.receipt ? (
            <div className="tp-receipt" role="status">
              <p className="tp-receipt-title">{p.receipt.text}</p>
              <p className="tp-receipt-links">
                {p.receipt.testnet && p.receipt.hash ? (
                  <a href={txUrl(p.receipt.hash)} target="_blank" rel="noreferrer">
                    View transaction
                  </a>
                ) : null}
                <button type="button" className="btn-text" onClick={p.onAnother}>
                  Buy more
                </button>
              </p>
            </div>
          ) : (
            <>
              <dl className="tp-rows">
                <div>
                  <dt>Avg price</dt>
                  <dd>{has ? `${num(avg, avg < 10 ? 1 : 0)}¢` : '–'}</dd>
                </div>
                <div>
                  <dt>Shares</dt>
                  <dd>{has ? num(p.payout, 1) : '–'}</dd>
                </div>
                <div>
                  <dt>Fee</dt>
                  <dd>{has ? usd(fee) : '–'}</dd>
                </div>
              </dl>
              <div className="tp-payout">
                <span className="tp-label">Payout if right</span>
                <span className="tp-payout-num">{has ? usd(p.payout) : '$0.00'}</span>
                {has && <span className={`tp-profit ${p.payout >= cost ? 'up' : 'down'}`}>{profitLabel(p.payout, cost)}</span>}
              </div>
              {p.warn && <p className="tp-warn">{p.warn}</p>}
            </>
          )}

          <button
            type="button"
            className="btn btn-primary btn-lg btn-block tp-go"
            onClick={p.onBuy}
            disabled={p.button.disabled}
            aria-disabled={p.button.disabled}
          >
            {p.button.label}
          </button>
          <p className="tp-fine">
            Max loss {usd(has ? cost : amount)}.{p.feesCovered ? ' Network fees covered.' : ''}
          </p>
        </>
      )}
    </div>
  );
}
