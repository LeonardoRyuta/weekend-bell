import { lazy, Suspense } from 'react';
import { useApp, useRoute } from './state';
import { WalletButton, WalletChooser } from './components/Wallet';
import { OnboardingDialog } from './onboarding/OnboardingDialog';
import { PRIVY_APP_ID, privyEnabled } from './wallet/privyStore';
import { defaultDeployment, deploymentHref, mockHref } from './onboarding/site';
import { Toasts } from './components/Toasts';
import { MarketsPage } from './pages/Markets';
import { MarketDetailPage } from './pages/MarketDetail';
import { AboutPage } from './pages/About';
import { ScoreboardPage } from './pages/Scoreboard';
import { BetsPage } from './pages/Bets';
import { contractUrl, usd } from './lib/format';
import { BellMark } from './components/BellMark';
import { TxStatusProvider } from './status/TxStatus';
import { BetsProvider, useBets } from './bets/BetsProvider';
import { MODE_LINE, siteMode } from './copy';
import { ThemeSlot } from './components/ThemeSlot';
import './styles/flows.css';

const PrivyBridge = lazy(() => import('./wallet/PrivyBridge'));

/** "Collect $18.11" in the header whenever winnings or refunds are waiting on this deployment. */
function CollectBadge() {
  const { toCollect } = useBets();
  if (!(toCollect > 0)) return null;
  return (
    <a className="collect-badge fig" href="#/bets">
      Collect {usd(toCollect)}
    </a>
  );
}

/** On phones the header has no room for the badge, so My bets carries the amount instead. */
function NavCollect() {
  const { toCollect } = useBets();
  if (!(toCollect > 0)) return null;
  return <span className="nav-collect fig"> {usd(toCollect)}</span>;
}

/** The one quiet line that says which kind of market you're looking at, with the switch. */
function ModeLine() {
  const { client, available, deployment } = useApp();
  const mode = siteMode(client);
  const line = MODE_LINE[mode];
  const canSwitch = client.mode === 'testnet' && available.includes('sandbox') && deployment !== 'demo';
  return (
    <div className="mode-line" data-mode={mode}>
      {deployment === 'demo' && mode === 'practice' ? (
        <p>
          <span className="mode-long">Your own demo deployment, with made-up prices.</span>
          <span className="mode-short">Your demo deployment.</span>
        </p>
      ) : (
        <p>
          <span className="mode-long">{line.line}</span>
          <span className="mode-short">{line.short}</span>
        </p>
      )}
      {canSwitch && (
        <nav className="mode-switch" aria-label="Which markets">
          <a href={deploymentHref('sandbox')} aria-current={deployment === 'sandbox' ? 'page' : undefined}>
            Practice rounds
          </a>
          <a href={deploymentHref('main')} aria-current={deployment === 'main' ? 'page' : undefined}>
            Real prices
          </a>
        </nav>
      )}
    </div>
  );
}

function NotFound() {
  return (
    <div className="page">
      <h1 className="page-title">There is no page here</h1>
      <p>
        The link may be old or mistyped. <a href="#/">See all markets</a>.
      </p>
    </div>
  );
}

function Shell() {
  const route = useRoute();
  const { client, mockReason, deployment, available, privyMounted } = useApp();
  const page = route[0] ?? '';

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <a className="brand" href="#/" aria-label="Weekend Bell, all markets">
          <BellMark />
          <span>Weekend Bell</span>
        </a>
        <nav className="nav" aria-label="Main">
          <a href="#/" aria-current={page === '' || page === 'market' ? 'page' : undefined}>
            Markets
          </a>
          <a href="#/bets" aria-current={page === 'bets' ? 'page' : undefined}>
            My bets
            <NavCollect />
          </a>
          <a href="#/scoreboard" aria-current={page === 'scoreboard' ? 'page' : undefined}>
            Scoreboard
          </a>
          <a href="#/about" aria-current={page === 'about' ? 'page' : undefined}>
            How it works
          </a>
        </nav>
        <div className="topbar-end">
          <CollectBadge />
          <WalletButton />
        </div>
      </header>
      <ModeLine />
      <main id="main" tabIndex={-1}>
        {page === 'market' && route[1] !== undefined ? (
          <MarketDetailPage id={Number(route[1])} />
        ) : page === 'about' ? (
          <AboutPage />
        ) : page === 'scoreboard' ? (
          <ScoreboardPage />
        ) : page === 'bets' ? (
          <BetsPage />
        ) : page === '' || page === 'main' ? (
          // '#main' is the skip link's target, not a route.
          <MarketsPage />
        ) : (
          <NotFound />
        )}
      </main>
      <footer className="foot">
        <p>Stellar testnet only. Test USDC has no value.</p>
        <p className="foot-links">
          {available.includes('demo') && deployment !== 'demo' && <a href={deploymentHref('demo')}>Your own demo deployment</a>}
          {client.mode === 'testnet' ? (
            <a href={mockHref()}>Offline demo</a>
          ) : mockReason?.includes('mock=1') ? (
            <a href={deploymentHref(defaultDeployment())}>Use the testnet contract</a>
          ) : null}
          {client.mode === 'testnet' && (
            <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
              The contract on stellar.expert
            </a>
          )}
          <a href="https://github.com/LeonardoRyuta/weekend-bell" target="_blank" rel="noreferrer">
            Source on GitHub
          </a>
        </p>
        <ThemeSlot />
      </footer>
      <Toasts />
      <WalletChooser />
      <OnboardingDialog />
      {privyEnabled && privyMounted && (
        <Suspense fallback={null}>
          <PrivyBridge appId={PRIVY_APP_ID} />
        </Suspense>
      )}
    </>
  );
}

export function App() {
  return (
    <TxStatusProvider>
      <BetsProvider>
        <Shell />
      </BetsProvider>
    </TxStatusProvider>
  );
}
