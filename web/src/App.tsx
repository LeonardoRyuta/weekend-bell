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
import { ThemeToggle } from './components/ui/ThemeToggle';
import { Icon, type IconName } from './components/ui/Icon';

const PrivyBridge = lazy(() => import('./wallet/PrivyBridge'));

const NAV: { href: string; label: string; icon: IconName; match: (page: string) => boolean }[] = [
  { href: '#/', label: 'Markets', icon: 'grid', match: (p) => p === '' || p === 'main' || p === 'market' },
  { href: '#/bets', label: 'Portfolio', icon: 'wallet', match: (p) => p === 'bets' },
  { href: '#/scoreboard', label: 'Leaderboard', icon: 'trophy', match: (p) => p === 'scoreboard' },
  { href: '#/about', label: 'Learn', icon: 'book', match: (p) => p === 'about' },
];

/** Green "Collect $18.11" in the header whenever winnings or refunds are waiting. */
function CollectBadge() {
  const { toCollect } = useBets();
  if (!(toCollect > 0)) return null;
  return (
    <a className="pill pill-live collect-badge num" href="#/bets">
      Collect {usd(toCollect)}
    </a>
  );
}

/** Small dot on Portfolio when there is something to collect. */
function NavDot() {
  const { toCollect } = useBets();
  if (!(toCollect > 0)) return null;
  return (
    <span className="nav-dot" aria-label={`${usd(toCollect)} to collect`}>
      <span aria-hidden="true" />
    </span>
  );
}

/** Practice | Live switch. Only on the hosted testnet site, where both deployments exist. */
function ModeToggle() {
  const { client, available, deployment } = useApp();
  const mode = siteMode(client);
  if (mode === 'mock') return <span className="pill pill-practice">Demo</span>;
  const canSwitch = client.mode === 'testnet' && available.includes('sandbox') && available.includes('main') && deployment !== 'demo';
  if (!canSwitch) return <span className={`pill ${mode === 'live' ? 'pill-live' : 'pill-practice'}`}>{mode === 'live' ? 'Live' : 'Practice'}</span>;
  return (
    <nav className="segmented mode-toggle" aria-label="Market mode">
      <a className="seg" href={deploymentHref('sandbox')} aria-current={deployment === 'sandbox' ? 'page' : undefined}>
        Practice
      </a>
      <a className="seg" href={deploymentHref('main')} aria-current={deployment === 'main' ? 'page' : undefined}>
        <span className="live-dot" aria-hidden="true" />
        Live
      </a>
    </nav>
  );
}

/** One thin line under the header in practice and demo modes. */
function ModeBanner() {
  const { client, available, deployment } = useApp();
  const mode = siteMode(client);
  if (mode === 'live') return null;
  const line = MODE_LINE[mode];
  const canSwitch = client.mode === 'testnet' && available.includes('main') && deployment !== 'demo';
  return (
    <div className="mode-banner" data-mode={mode}>
      <div className="container mode-banner-in">
        <p>
          <span className="mode-long">{deployment === 'demo' && mode === 'practice' ? 'Your own demo deployment: fake prices and free test money.' : line.line}</span>
          <span className="mode-short">{line.short}</span>
        </p>
        {canSwitch && <a href={deploymentHref('main')}>Switch to live</a>}
        {client.mode === 'mock' && <a href={deploymentHref(defaultDeployment())}>Use testnet</a>}
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="page">
      <div className="empty">
        <p className="empty-title">Page not found</p>
        <a className="btn btn-primary" href="#/">
          Go to markets
        </a>
      </div>
    </div>
  );
}

function Footer() {
  const { client, mockReason, deployment, available } = useApp();
  const live = siteMode(client) === 'live';
  return (
    <footer className="site-foot">
      <div className="container site-foot-in">
        <div className="site-foot-brand">
          <BellMark size={20} />
          <span>Weekend Bell</span>
          <span className="muted">Stellar testnet. Test money only.</span>
        </div>
        <nav className="site-foot-links" aria-label="Footer">
          {live && (
            <a href="https://pyth.network" target="_blank" rel="noreferrer">
              Prices by Pyth
            </a>
          )}
          {client.mode === 'testnet' && (
            <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
              Contract
            </a>
          )}
          {available.includes('demo') && deployment !== 'demo' && <a href={deploymentHref('demo')}>Your demo deployment</a>}
          {client.mode === 'testnet' ? (
            <a href={mockHref()}>Offline demo</a>
          ) : mockReason?.includes('mock=1') ? (
            <a href={deploymentHref(defaultDeployment())}>Use testnet</a>
          ) : null}
          <a href="https://github.com/LeonardoRyuta/weekend-bell" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <ThemeToggle />
        </nav>
      </div>
    </footer>
  );
}

function Shell() {
  // '#/market/7?pick=up': the query belongs to the page (MarketDetail reads it), not the route.
  const route = useRoute().map((part) => part.split('?')[0]);
  const { privyMounted } = useApp();
  const page = route[0] ?? '';

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="site-head">
        <div className="container site-head-in">
          <a className="brand" href="#/" aria-label="Weekend Bell, markets">
            <BellMark size={28} />
            <span className="brand-name">Weekend Bell</span>
          </a>
          <nav className="site-nav" aria-label="Main">
            {NAV.map((n) => (
              <a key={n.href} className="site-nav-link" href={n.href} aria-current={n.match(page) ? 'page' : undefined}>
                {n.label}
                {n.href === '#/bets' && <NavDot />}
              </a>
            ))}
          </nav>
          <div className="site-head-end">
            <ModeToggle />
            <CollectBadge />
            <WalletButton />
          </div>
        </div>
      </header>
      <ModeBanner />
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
      <Footer />
      <nav className="tabbar" aria-label="Main">
        {NAV.map((n) => (
          <a key={n.href} href={n.href} aria-current={n.match(page) ? 'page' : undefined}>
            <Icon name={n.icon} />
            <span>{n.label}</span>
            {n.href === '#/bets' && <NavDot />}
          </a>
        ))}
      </nav>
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
