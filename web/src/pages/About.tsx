import type { ReactNode } from 'react';
import { txUrl, contractUrl } from '../lib/format';
import { PythCredit } from '../components/PythCredit';
import { OFFICIAL_PYTH_VERIFIER } from '../lib/oracle';
import { Icon, type IconName } from '../components/ui/Icon';

const ORACLE_TX = '8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e';
const REPO = 'https://github.com/LeonardoRyuta/weekend-bell';

const STEPS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'target', title: 'Pick where the price will open', text: 'Choose a price range, or just Up or Down.' },
  { icon: 'shield', title: 'Pay up front', text: 'That’s your max loss. No margin, no liquidations.' },
  { icon: 'coins', title: 'Collect if it lands in your range', text: 'Each winning share pays $1.' },
];

const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'Why weekends?',
    a: (
      <p>
        US stocks stop trading Friday 16:00 and reopen Monday 09:30 New York time. News doesn&rsquo;t stop, so there&rsquo;s a
        real question all weekend: where will it open?
      </p>
    ),
  },
  {
    q: 'What’s Pyth?',
    a: (
      <p>
        Pyth publishes signed stock prices. Each market settles on Pyth&rsquo;s price at exactly 09:30:00 on Monday, and the
        contract checks the signature before paying anyone.
      </p>
    ),
  },
  {
    q: 'What if the price is late or stale?',
    a: <p>If no valid opening price arrives within 72 hours, the market is called off and everyone gets their money back, minus fees.</p>,
  },
  {
    q: 'Who takes the other side?',
    a: <p>The contract itself quotes every trade with an automated market maker, so you can always buy or sell. All ranges&rsquo; prices add up to $1.</p>,
  },
  {
    q: 'Is this real money?',
    a: <p>No. This runs on Stellar testnet with test dollars that have no value. Practice markets also use fake prices. It&rsquo;s a hackathon prototype, not an offer to trade.</p>,
  },
];

export function AboutPage() {
  return (
    <div className="page learn">
      <header className="page-head">
        <div>
          <h1 className="page-title">How it works</h1>
          <p className="page-sub">Bet on where a stock opens on Monday. Three steps.</p>
        </div>
        <a className="btn btn-primary" href="#/">
          Browse markets
        </a>
      </header>

      <ol className="step-grid" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s.title} className="card card-lg step-card">
            <span className="step-icon">
              <Icon name={s.icon} />
            </span>
            <span className="step-num">Step {i + 1}</span>
            <h3>{s.title}</h3>
            <p className="muted">{s.text}</p>
          </li>
        ))}
      </ol>

      <section className="section" aria-labelledby="faq-h">
        <h2 id="faq-h" className="section-title">
          FAQ
        </h2>
        <div className="accordion">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              {f.a}
            </details>
          ))}
        </div>
      </section>

      <section className="card card-lg backtest" aria-labelledby="bt-h">
        <div>
          <h2 id="bt-h" className="section-title">
            Backtest
          </h2>
          <p className="muted">318 past market-weekends, $1,000 of liquidity, 1% fee, against a skilled weekend trader.</p>
        </div>
        <div className="stats">
          <div className="stat">
            <span className="stat-label">Avg market maker result</span>
            <span className="stat-value up">+$127</span>
          </div>
          <div className="stat">
            <span className="stat-label">Markets where it lost</span>
            <span className="stat-value">32%</span>
          </div>
          <div className="stat">
            <span className="stat-label">Max loss cap, never hit</span>
            <span className="stat-value">$4,605</span>
          </div>
        </div>
        <div className="proof-links small">
          <a href={`${REPO}/blob/main/docs/BACKTEST.md`} target="_blank" rel="noreferrer">
            Backtest details <Icon name="external" size={14} />
          </a>
          <a href={txUrl(ORACLE_TX)} target="_blank" rel="noreferrer">
            Pyth price verified on testnet <Icon name="external" size={14} />
          </a>
          <a href={contractUrl(OFFICIAL_PYTH_VERIFIER)} target="_blank" rel="noreferrer">
            Pyth verifier contract <Icon name="external" size={14} />
          </a>
          <PythCredit what="Signed prices" real />
        </div>
      </section>
    </div>
  );
}
