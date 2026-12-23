import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';

/** "How it works (20 s)": three cards, nothing else. Shared by the sheet and the page. */
export const HOW_CARDS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'target',
    title: 'Call it: higher or lower',
    text: 'On weekends, where a stock opens on Monday. All week, practice rounds on 30-minute moves.',
  },
  {
    icon: 'shield',
    title: 'Pay up front, that’s your max loss',
    text: 'If you’re right you get about 2x on Higher or Lower, more on an exact price range. Free test money.',
  },
  {
    icon: 'zap',
    title: 'Your bet moves a live price',
    text: 'Every trade nudges the forecast of Monday’s open. Lending apps on Stellar read it while stocks are closed, and it gets graded at the open.',
  },
];

export function HowCards() {
  return (
    <ol className="how-cards" aria-label="How it works">
      {HOW_CARDS.map((c, i) => (
        <li key={c.title} className="card how-card">
          <span className="step-icon">
            <Icon name={c.icon} />
          </span>
          <span className="step-num">{i + 1}</span>
          <h3>{c.title}</h3>
          <p className="muted">{c.text}</p>
        </li>
      ))}
    </ol>
  );
}

/** The same three cards in a modal (bottom sheet on phones). */
export function HowSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="modal how-sheet" aria-labelledby="how-h" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="modal-head">
        <h2 id="how-h" className="modal-title">
          How it works
        </h2>
        <button type="button" className="modal-close" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
      </div>
      <HowCards />
      <div className="modal-foot">
        <a className="btn btn-ghost" href="#/about" onClick={onClose}>
          Questions
        </a>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Got it
        </button>
      </div>
    </dialog>
  );
}

const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'Is this real money?',
    a: <p>No. Everything runs on Stellar testnet with free test dollars that have no value. It&rsquo;s a hackathon prototype, not an offer to trade.</p>,
  },
  {
    q: 'Why weekends?',
    a: (
      <p>
        US stocks stop trading Friday 4 pm and reopen Monday 9:30 am New York time. News doesn&rsquo;t stop, so all weekend there&rsquo;s a real
        question: where will it open? Your trades answer it with a price.
      </p>
    ),
  },
  {
    q: 'Where do the practice prices come from?',
    a: (
      <p>
        From Hyperliquid, an exchange that trades Tesla, Nasdaq-100 and S&amp;P 500 contracts around the clock. It is not the official stock
        exchange. A round settles on the last one-minute price before it ends, signed by our test key.
      </p>
    ),
  },
  {
    q: 'How is a weekend market settled?',
    a: (
      <p>
        On Pyth&rsquo;s signed price at exactly 9:30:00 on Monday. The contract checks the signature itself before paying anyone, so we can&rsquo;t
        pick the result.
      </p>
    ),
  },
  {
    q: 'Who uses the price?',
    a: (
      <p>
        Lending apps that hold stock tokens. While the market is shut they can read the forecast instead of Friday&rsquo;s stale close. A demo
        lender on testnet already does. Details on the <a href="#/developers">For developers</a> page.
      </p>
    ),
  },
  {
    q: 'Who takes the other side of my bet?',
    a: <p>The contract does, with an automated market maker, so you can always buy or sell. All weekend trades so far come from our house bots: test accounts we run, labelled House bot.</p>,
  },
  {
    q: 'What if the price never arrives?',
    a: <p>If no valid opening price arrives within 72 hours, the market is called off and everyone gets their money back.</p>,
  },
];

export function AboutPage() {
  return (
    <div className="page learn">
      <header className="page-head">
        <div>
          <h1 className="page-title">How it works</h1>
          <p className="page-sub">Twenty seconds, three cards.</p>
        </div>
        <a className="btn btn-primary" href="#/">
          Try it
        </a>
      </header>

      <HowCards />

      <section className="section" aria-labelledby="faq-h">
        <h2 id="faq-h" className="section-title">
          Questions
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
      <PythCredit what="Weekend opening prices" real />
    </div>
  );
}
