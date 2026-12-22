import { useApp } from '../state';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import { contractUrl, shortIn, nyDate, nyStamp, openDate, openUsd, phaseOf, refDate, refUsd, shortAddr, usd } from '../lib/format';
import { markAge } from '../lib/markAge';
import { weekendWindow } from '../lib/nytime';
import { displayName, isPracticeSymbol, siteMode, type SiteMode } from '../copy';
import type { MarketSnapshot, OracleView } from '../lib/types';
import { Popover } from './Popover';
import { LIVE_SYMBOLS, bandText, changeVs, markBand, markCall, markUsd, pickMarks, rawMark, type MarkPick } from './band';
import { guardReads } from './onchain';
import { useMark } from './useMark';

/**
 * "Weekend marks": one card per stock with the market's expected open (the number the contract's
 * SEP-40 lastprice returns), the move from Friday, the likely range and where to read it on-chain.
 */
export function MarksStrip({ markets, now }: { markets: MarketSnapshot[] | null; now: number }) {
  const { client } = useApp();
  const mode = siteMode(client);
  const picks = markets ? pickMarks(markets, mode === 'live' ? LIVE_SYMBOLS : []) : null;
  if (picks && picks.length === 0) return null;
  return (
    <section className="marks" aria-labelledby="marks-h">
      <div className="marks-head">
        <h2 id="marks-h" className="section-title">
          {mode === 'practice' ? 'Practice marks' : 'Weekend marks'}
        </h2>
        <PythCredit what="Prices" />
      </div>
      <div className="marks-grid">
        {picks
          ? picks.map((p) => <MarkCard key={p.symbol} pick={p} now={now} mode={mode} />)
          : [0, 1, 2].map((i) => (
              <div key={i} className="card mark-card" aria-hidden="true">
                <span className="skeleton" style={{ height: 20, width: '40%' }} />
                <span className="skeleton" style={{ height: 32, width: '60%' }} />
                <span className="skeleton" style={{ height: 14, width: '75%' }} />
              </div>
            ))}
      </div>
    </section>
  );
}

function MarkCard({ pick, now, mode }: { pick: MarkPick; now: number; mode: SiteMode }) {
  const view = useMark(pick.symbol);
  const name = displayName(pick.symbol);
  const practice = isPracticeSymbol(pick.symbol);
  // lastprice answers for the newest market per symbol, and practice rounds overlap. So a card's
  // number always comes from its own market (implied_open / get_market), never from lastprice.
  const open = pick.open;
  const settled = !open ? pick.settled : null;

  if (open) {
    const m = open.market;
    const ref = refUsd(m);
    // Each card shows its own market's implied open (the contract's implied_open). On the live site that
    // is also what lastprice returns while the newest market trades.
    const mark = open.impliedOpen;
    const ch = changeVs(ref, mark);
    const band = markBand(ref, open.odds, m.edges_bps);
    const trading = phaseOf(m, now) === 'Trading';
    const refAt = refDate(m).getTime();
    const since =
      mode === 'practice'
        ? m.created_at
          ? `Round started ${markAge(Number(m.created_at) * 1000, now).text}`
          : null
        : refAt <= now
          ? `Friday close was ${markAge(refAt, now).text}`
          : trading
            ? `Trading closes in ${shortIn(Number(m.close_ts) * 1000 - now)}`
            : null;
    return (
      <article className="card mark-card">
        <header className="mark-card-head">
          <Avatar symbol={m.symbol} size="sm" />
          <h3 className="mark-card-name">
            <a className="stretched" href={`#/market/${m.id}`}>
              {name}
            </a>
          </h3>
          {practice && <span className="pill pill-practice">{mode === 'mock' ? 'Demo' : 'Practice'}</span>}
          <span className={`pill ${trading ? 'pill-live' : 'pill-muted'}`}>{trading ? 'Live' : 'Closed'}</span>
        </header>
        <p className="mark-label muted">{practice && mode !== 'mock' ? 'Expected end price' : 'Expected Monday open'}</p>
        <p className="mark-value">
          <span className="num">{usd(mark)}</span>
          <span className={`mark-change num ${ch.dir}`}>{ch.text}</span>
        </p>
        <p className="mark-sub muted small num">
          vs {mode === 'practice' ? 'start' : 'Friday close'} {usd(ref)}
        </p>
        <p className="mark-band small num" title="The middle 68% of the market's odds">
          {bandText(band)}
        </p>
        <footer className="mark-card-foot">
          <span className="muted small">{since ?? '\u00a0'}</span>
          <OnChain symbol={pick.symbol} view={view} />
        </footer>
      </article>
    );
  }

  if (settled) {
    const m = settled.market;
    const ref = refUsd(m);
    const opened = openUsd(m);
    const ch = changeVs(ref, opened);
    const day = nyDate(openDate(m), { weekday: 'short', day: 'numeric', month: 'short' });
    return (
      <article className="card mark-card mark-card-done">
        <header className="mark-card-head">
          <Avatar symbol={m.symbol} size="sm" />
          <h3 className="mark-card-name">
            <a className="stretched" href={`#/market/${m.id}`}>
              {name}
            </a>
          </h3>
          {practice && <span className="pill pill-practice">{mode === 'mock' ? 'Demo' : 'Practice'}</span>}
          <span className="pill pill-muted">Last settled</span>
        </header>
        <p className="mark-label muted">{mode === 'practice' ? 'Ended at' : `Opened ${day}`}</p>
        <p className="mark-value">
          <span className="num">{usd(opened)}</span>
          <span className={`mark-change num ${ch.dir}`}>{ch.text}</span>
        </p>
        <p className="mark-sub muted small num">
          vs {mode === 'practice' ? 'start' : 'Friday close'} {usd(ref)} · {mode === 'practice' ? 'next round soon' : 'next market opens Friday'}
        </p>
        <footer className="mark-card-foot">
          <span className="muted small">{mode === 'live' ? 'Pyth’s signed open, checked on-chain' : mode === 'practice' ? 'Settled by a test signer' : 'Settled in this demo'}</span>
          <OnChain symbol={pick.symbol} view={view} />
        </footer>
      </article>
    );
  }

  return (
    <article className="card mark-card mark-card-done">
      <header className="mark-card-head">
        <Avatar symbol={pick.symbol} size="sm" />
        <h3 className="mark-card-name">{name}</h3>
      </header>
      <p className="mark-label muted">No mark yet</p>
      <p className="mark-sub muted small">Next market opens {nyStamp(weekendWindow(new Date(now)).fridayClose, false)}.</p>
      <footer className="mark-card-foot">
        <span />
        <OnChain symbol={pick.symbol} view={view} />
      </footer>
    </article>
  );
}

/** "On-chain": the SEP-40 call another contract makes for this mark, its raw answer, and where to check it. */
export function OnChain({ symbol, view }: { symbol: string; view: OracleView | null | undefined }) {
  const { client } = useApp();
  const testnet = client.mode === 'testnet';
  const read = guardReads(client.contractId);
  return (
    <Popover
      className="btn-text mark-chain"
      panelClassName="chain-pop"
      align="end"
      ariaLabel={`${symbol} on-chain price feed`}
      label={
        <>
          <Icon name="link" size={14} />
          On-chain
        </>
      }
    >
      <p className="pop-title">SEP-40 price feed</p>
      <pre className="code">
        <code>
          {markCall(symbol)}
          {'\n'}
          {view === undefined
            ? '→ …'
            : view === null
              ? '→ unavailable'
              : view.price === null
                ? '→ None'
                : `→ ${rawMark(view.price, view.decimals)}  (${usd(markUsd(view.price, view.decimals))})`}
        </code>
      </pre>
      {view?.timestamp != null && view.timestamp > 0n && <p className="muted small">Timestamp: last update {markAge(Number(view.timestamp) * 1000, Date.now()).text}</p>}
      {testnet ? (
        <p className="pop-links">
          <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
            Contract {shortAddr(client.contractId)} <Icon name="external" size={12} />
          </a>
        </p>
      ) : (
        <p className="muted small">Offline demo: simulated in this browser. On testnet any contract can make this call.</p>
      )}
      {testnet && (
        <p className="muted small">{read ? 'The Weekend Guard oracle reads this feed for lenders.' : 'Practice sandbox. The Weekend Guard reads the live contract, not this one.'}</p>
      )}
    </Popover>
  );
}
