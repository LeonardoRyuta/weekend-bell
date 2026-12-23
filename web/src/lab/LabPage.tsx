import '../styles/lab.css';
import { useState } from 'react';
import { usd } from '../lib/format';
import { REPO_URL } from '../marks/onchain';
import { REPLAY, findPush, pushLabel, pushSizes, type Mode } from './replay';
import { LabSwitch } from './LabSwitch';

const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const int = (n: number) => Math.round(n).toLocaleString('en-US');
const money0 = (n: number) => usd(n, 0);
const BACKTEST_URL = `${REPO_URL}/blob/main/docs/BACKTEST.md`;
const SCRIPT_URL = `${REPO_URL}/blob/main/backtest/replay.py`;

/** Two labelled horizontal bars: the raw price against Weekend Guard. */
function Pair({ a, b, fmt, unit }: { a: number; b: number; fmt: (n: number) => string; unit: string }) {
  const max = Math.max(a, b, 1);
  const row = (label: string, v: number, cls: string) => (
    <div className="lab-bar-row" title={`${label}: ${fmt(v)} ${unit}`}>
      <span className="lab-bar-label">{label}</span>
      <span className="lab-bar-track">
        <span className={`lab-bar ${cls}`} style={{ width: `${Math.max(v > 0 ? 1.5 : 0, (v / max) * 100)}%` }} />
      </span>
      <span className="lab-bar-val num">{fmt(v)}</span>
    </div>
  );
  return (
    <div className="lab-bars" role="img" aria-label={`Raw price ${fmt(a)}, Weekend Guard ${fmt(b)} ${unit}`}>
      {row('Raw 24/7 price', a, 'lab-bar-raw')}
      {row('Weekend Guard', b, 'lab-bar-guard')}
    </div>
  );
}

function Segs<T extends string | number>({ value, options, label, onChange, text }: { value: T; options: T[]; label: string; onChange: (v: T) => void; text: (v: T) => string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o)} type="button" className="seg" aria-pressed={o === value} onClick={() => onChange(o)}>
          {text(o)}
        </button>
      ))}
    </div>
  );
}

const MODE_TEXT: Record<Mode, string> = { flash: 'For a moment', sustained: 'All weekend' };

/** #/lab: what past weekends would have cost a lender, with the raw 24/7 price or with Weekend Guard. */
export function LabPage() {
  const s = REPLAY.sample;
  const downSizes = pushSizes(REPLAY.push_down);
  const upSizes = pushSizes(REPLAY.push_up);
  const [down, setDown] = useState(downSizes.includes(-10) ? -10 : downSizes[0]);
  const [downMode, setDownMode] = useState<Mode>('flash');
  const [up, setUp] = useState(upSizes.includes(50) ? 50 : upSizes[upSizes.length - 1]);
  const [upMode, setUpMode] = useState<Mode>('flash');
  const d = findPush(REPLAY.push_down, down, downMode);
  const u = findPush(REPLAY.push_up, up, upMode);
  const o = REPLAY.organic;
  const lent = REPLAY.lender.lent_per_stock_weekend_usd;
  const hl = REPLAY.lender_gains.headline;

  return (
    <div className="page lab">
      <LabSwitch current="lab" />
      <header className="page-head">
        <div>
          <h1 className="page-title">Lender lab</h1>
          <p className="page-sub">
            A lender holding stock tokens over {int(s.stock_weekends)} past stock-weekends ({s.weekends} weekends, {day(s.first)} to {day(s.last)}), {money0(lent)} lent each time. What if someone fakes the weekend price?
          </p>
        </div>
      </header>

      <div className="lab-grid">
        <section className="card lab-card" aria-labelledby="down-h">
          <p className="lab-kicker">Attack 1: push the price down</p>
          <h2 id="down-h" className="lab-title">
            Someone drags the weekend price {pushLabel(down)} {downMode === 'flash' ? 'for a moment' : 'and holds it there'}
          </h2>
          <div className="lab-controls">
            <Segs value={down} options={downSizes} label="Push size" onChange={setDown} text={pushLabel} />
            <Segs value={downMode} options={['flash', 'sustained'] as Mode[]} label="How long" onChange={setDownMode} text={(m) => MODE_TEXT[m]} />
          </div>
          {d && (
            <>
              <p className="lab-big">
                <span className="num">{int(d.perp.wrong_liquidations)}</span> <span className="muted">vs</span> <span className="num lab-guard">{int(d.guard.wrong_liquidations)}</span>
                <span className="lab-big-unit">healthy borrowers liquidated</span>
              </p>
              <Pair a={d.perp.wrong_liquidations} b={d.guard.wrong_liquidations} fmt={int} unit="wrong liquidations" />
              <p className="muted small">
                Cost to borrowers: {money0(d.perp.wrong_liq_cost_per_1m)} vs {money0(d.guard.wrong_liq_cost_per_1m)} per {money0(lent)} lent. The guard moves at most {REPLAY.guard.step_pct}% per {REPLAY.guard.min_interval_s / 60} minutes, so a
                quick push mostly never reaches lenders; one held all weekend gets through slowly.
              </p>
            </>
          )}
        </section>

        <section className="card lab-card" aria-labelledby="up-h">
          <p className="lab-kicker">Attack 2: push the price up</p>
          <h2 id="up-h" className="lab-title">
            Someone pumps the weekend price {pushLabel(up)} to borrow against it
          </h2>
          <div className="lab-controls">
            <Segs value={up} options={upSizes} label="Push size" onChange={setUp} text={pushLabel} />
            <Segs value={upMode} options={['flash', 'sustained'] as Mode[]} label="How long" onChange={setUpMode} text={(m) => MODE_TEXT[m]} />
          </div>
          {u && (
            <>
              <p className="lab-big">
                <span className="num">{money0(u.perp.mean_loss_per_1m)}</span> <span className="muted">vs</span> <span className="num lab-guard">{money0(u.guard.mean_loss_per_1m)}</span>
                <span className="lab-big-unit">lost per {money0(lent)}, on average</span>
              </p>
              <Pair a={u.perp.mean_loss_per_1m} b={u.guard.mean_loss_per_1m} fmt={money0} unit="average loss" />
              <p className="muted small">
                Worst weekend: {money0(u.perp.worst_loss_per_1m)} vs {money0(u.guard.worst_loss_per_1m)}. Weekends with a loss: {u.perp.weekends_with_loss} vs {u.guard.weekends_with_loss}. The guard refuses a price more than{' '}
                {REPLAY.guard.band_pct}% from Friday&rsquo;s close.
              </p>
            </>
          )}
        </section>
      </div>

      <section className="card lab-card" aria-labelledby="org-h">
        <p className="lab-kicker">No attack</p>
        <h2 id="org-h" className="lab-title">
          Ordinary weekends: fewer wrong liquidations, more missed ones
        </h2>
        <p className="muted small">
          With no one faking anything, the guard wrongly liquidates fewer borrowers than the raw 24/7 price ({o.guard.wrong_liquidations} vs {o.perp.wrong_liquidations}) but misses more who really should be (
          {o.guard.missed_liquidations} vs {o.perp.missed_liquidations}). That is the price of moving slowly.
        </p>
        <p className="muted small">
          Against a pool&rsquo;s other options: to flag as much risk on a frozen Friday close, it needs a {hl.haircut_pct_for_equal_risk_flagged}% haircut that costs borrowers {hl.haircut_wrongful_vs_guard_x}× as much in wrong
          liquidations. To lose nothing to a +50% push, a pool reading the raw price must cut its loan limit from {REPLAY.lender.max_ltv * 100}% to {hl.perp_safe_ltv_at_push_50_pct}%; the guard keeps{' '}
          {REPLAY.lender.max_ltv * 100}%.
        </p>
        <div className="table-wrap">
          <table className="table lab-table">
            <thead>
              <tr>
                <th scope="col">Price the lender reads</th>
                <th scope="col" className="r">
                  Wrong liquidations
                </th>
                <th scope="col" className="r">
                  Missed liquidations
                </th>
                <th scope="col" className="r">
                  Cost of wrong ones per {money0(lent)}
                </th>
                <th scope="col" className="r">
                  Debt left unliquidated per {money0(lent)}
                </th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['Friday close, frozen all weekend', o.frozen],
                  ['Raw 24/7 price', o.perp],
                  ['Weekend Guard', o.guard],
                  ['Weekend Guard, if the forecast traded until the open', o.guard_to_open],
                  ['Perfect (knows Monday’s open)', o.truth],
                ] as const
              ).map(([label, r]) => (
                <tr key={label} className={label === 'Weekend Guard' ? 'lab-row-guard' : undefined}>
                  <td>{label}</td>
                  <td className="num" data-label="Wrong liquidations">{int(r.wrong_liquidations)}</td>
                  <td className="num" data-label="Missed liquidations">{int(r.missed_liquidations)}</td>
                  <td className="num" data-label={`Cost of wrong ones per ${money0(lent)}`}>{money0(r.wrong_liq_cost_per_1m)}</td>
                  <td className="num" data-label={`Debt left unliquidated per ${money0(lent)}`}>{money0(r.missed_debt_per_1m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="lab-foot muted small">
        <p>
          Borrowers: {REPLAY.lender.borrowers}. Max loan {REPLAY.lender.max_ltv * 100}% of collateral, liquidation at {REPLAY.lender.liquidation_threshold * 100}%, bonus {REPLAY.lender.liquidation_bonus * 100}%. Guard: {REPLAY.guard.step_pct}%
          per {REPLAY.guard.min_interval_s / 60} min, {REPLAY.guard.band_pct}% band, policy {REPLAY.guard.policy}. {REPLAY.guard.assumption}.
        </p>
        <p>
          A replay of past prices, not a forecast. Weekend prices from Hyperliquid perps; Friday close and Monday open from public daily data. Reproduce it with <code>cd backtest &amp;&amp; python replay.py</code> (
          <a href={SCRIPT_URL} target="_blank" rel="noreferrer">
            replay.py
          </a>
          ,{' '}
          <a href={BACKTEST_URL} target="_blank" rel="noreferrer">
            method
          </a>
          ). Try it on the live contract: <a href="#/fake">Try to fake it ›</a>
        </p>
      </section>
    </div>
  );
}
