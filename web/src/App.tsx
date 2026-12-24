import { lazy, Suspense, useEffect, useRef } from 'react';
import { useApp, useRoute } from './state';
import { WalletButton, WalletChooser } from './components/Wallet';
import { OnboardingDialog } from './onboarding/OnboardingDialog';
import { PRIVY_APP_ID, privyEnabled } from './wallet/privyStore';
import { defaultDeployment, deploymentHref, mockHref } from './onboarding/site';
import { Toasts } from './components/Toasts';
import { MarketsPage } from './pages/Markets';
import { HomePage } from './home/Home';
import { MarketDetailPage } from './pages/MarketDetail';
import { AboutPage } from './pages/About';
import { DevelopersPage } from './pages/Developers';
import { BetsPage } from './pages/Bets';
import { contractUrl, usd } from './lib/format';
import { BellMark } from './components/BellMark';
import { TxStatusProvider } from './status/TxStatus';
import { BetsProvider, useBets } from './bets/BetsProvider';
import { siteMode } from './copy';
import { ThemeToggle } from './components/ui/ThemeToggle';
import { Icon, type IconName } from './components/ui/Icon';
import { ErrorBoundary } from './components/ErrorBoundary';

const PrivyBridge = lazy(() => import('./wallet/PrivyBridge'));
const LabPage = lazy(() => import('./lab/LabPage').then((m) => ({ default: m.LabPage })));
const FakePage = lazy(() => import('./lab/FakePage').then((m) => ({ default: m.FakePage })));
const VerifyPage = lazy(() => import('./pages/Verify').then((m) => ({ default: m.VerifyPage })));

function RouteLoading() {
  return <div className="page" role="status" aria-label="Loading"><div className="skeleton" style={{ height: 320 }} /></div>;
}

const NAV: { href: string; label: string; short?: string; icon: IconName; match: (page: string) => boolean }[] = [
  { href: '#/', label: 'Home', icon: 'home', match: (p) => p === '' || p === 'main' },
  { href: '#/markets', label: 'Markets', icon: 'grid', match: (p) => p === 'markets' || p === 'market' },
  { href: '#/bets', label: 'Portfolio', icon: 'wallet', match: (p) => p === 'bets' },
  { href: '#/developers', label: 'For developers', short: 'Developers', icon: 'code', match: (p) => p === 'developers' || p === 'scoreboard' || p === 'verify' },
  { href: '#/lab', label: 'Lender lab', short: 'Lab', icon: 'shield', match: (p) => p === 'lab' || p === 'fake' },
  { href: '#/about', label: 'How it works', short: 'Help', icon: 'book', match: (p) => p === 'about' },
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

/** A toast on any page but Home (which shows a banner) when a round you hold settles. */
function ResultToasts({ page }: { page: string }) {
  const { here } = useBets();
  const { notify } = useApp();
  const prev = useRef<Map<number, string> | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = new Map(here.map((b) => [b.marketId, b.state]));
    if (!before || page === '' || page === 'main') return;
    for (const b of here) {
      const was = before.get(b.marketId);
      if ((was === 'open' || was === 'waiting') && (b.state === 'won' || b.state === 'lost')) {
        notify(
          b.state === 'won'
            ? { kind: 'ok', text: `${b.name} settled. You won ${usd(b.collect)}.`, actions: [{ label: 'Collect ›', href: '#/bets' }] }
            : { kind: 'info', text: `${b.name} settled${b.settledAt !== null ? ` at ${usd(b.settledAt)}` : ''}. This one went the other way.` },
        );
      }
    }
  }, [here, page, notify]);
  return null;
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

/** One tag on every screen: all money here is free test money, in practice and on weekends alike. */
function NetTag() {
  const { client } = useApp();
  const mock = client.mode === 'mock';
  return (
    <span className="net-tag" title={mock ? 'Simulated in this browser. Nothing is sent to Stellar.' : 'Stellar testnet. Every dollar here is a free test dollar with no value.'}>
      <span className="net-tag-dot" aria-hidden="true" />
      {mock ? 'Offline demo: free money' : 'Testnet: free money'}
    </span>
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
          <BellMark size={18} />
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
          {client.mode === 'testnet' && available.includes('demo') && deployment !== 'demo' && <a href={deploymentHref('demo')}>Your demo deployment</a>}
          {client.mode === 'testnet' ? (
            <a href={mockHref()}>Offline demo</a>
          ) : mockReason?.includes('mock=1') ? (
            <a href={deploymentHref(defaultDeployment())}>Use testnet</a>
          ) : null}
          <a href="#/lab">Lender lab</a>
          <a href="#/fake">Try to fake it</a>
          <a href="#/verify">Verify it yourself</a>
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
  const route = useRoute();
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
            <BellMark size={24} />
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
            <NetTag />
            <CollectBadge />
            <WalletButton />
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <ErrorBoundary key={route.join('/')}>
        {page === 'market' && route[1] !== undefined ? (
          <MarketDetailPage key={route[1]} id={Number(route[1])} />
        ) : page === 'lab' ? (
          <Suspense fallback={<RouteLoading />}>
            <LabPage />
          </Suspense>
        ) : page === 'fake' ? (
          <Suspense fallback={<RouteLoading />}>
            <FakePage />
          </Suspense>
        ) : page === 'verify' ? (
          <Suspense fallback={<RouteLoading />}>
            <VerifyPage />
          </Suspense>
        ) : page === 'about' ? (
          <AboutPage />
        ) : page === 'developers' || page === 'scoreboard' ? (
          <DevelopersPage />
        ) : page === 'bets' ? (
          <BetsPage />
        ) : page === 'markets' ? (
          <MarketsPage />
        ) : page === '' || page === 'main' ? (
          // '#main' is the skip link's target, not a route.
          <HomePage />
        ) : (
          <NotFound />
        )}
        </ErrorBoundary>
      </main>
      <Footer />
      <nav className="tabbar" aria-label="Main">
        {NAV.map((n) => (
          <a key={n.href} href={n.href} aria-current={n.match(page) ? 'page' : undefined}>
            <Icon name={n.icon} />
            <span>{n.short ?? n.label}</span>
            {n.href === '#/bets' && <NavDot />}
          </a>
        ))}
      </nav>
      <ResultToasts page={page} />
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
