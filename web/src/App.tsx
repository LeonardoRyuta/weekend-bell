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
import { contractUrl } from './lib/format';
import { BellMark } from './components/BellMark';
import { oracleKind } from './lib/oracle';

const PrivyBridge = lazy(() => import('./wallet/PrivyBridge'));

export function App() {
  const route = useRoute();
  const { client, mockReason, deployment, available, privyMounted } = useApp();
  // "main" is always present on testnet; the switch appears when there is a sandbox to switch to.
  const hasPractice = available.includes('sandbox');
  const hasLive = deployment !== 'main';
  const synthetic = oracleKind(client) === 'synthetic';
  const page = route[0] ?? '';

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      {client.mode === 'mock' && (
        <div className="mock-banner" role="status">
          <strong>Mock mode with synthetic data.</strong> {mockReason} The instruments (DEMO-A, DEMO-B, DEMO-C), prices, trades
          and balances are invented and simulated in your browser. Nothing is sent to Stellar.
        </div>
      )}
      {synthetic && client.mode === 'testnet' && (
        <div className="practice-line" role="status">
          {deployment === 'sandbox' ? (
            <>
              <strong>Practice markets.</strong> Fake prices from a test signer, not Pyth data. A new round opens and settles every
              30 minutes, so you can watch a full cycle.{' '}
              {hasLive && <a href={deploymentHref('main')}>See the live markets settled by Pyth</a>}
            </>
          ) : (
            <>
              <strong>Your demo deployment.</strong> Fake prices from a test signer, not Pyth data.
            </>
          )}
        </div>
      )}
      <header className="topbar">
        <a className="brand" href="#/">
          <BellMark />
          <span>Weekend Bell</span>
        </a>
        <nav className="nav" aria-label="Main">
          <a href="#/" aria-current={page === '' || page === 'market' ? 'page' : undefined}>
            Markets
          </a>
          <a href="#/scoreboard" aria-current={page === 'scoreboard' ? 'page' : undefined}>
            Scoreboard
          </a>
          <a href="#/about" aria-current={page === 'about' ? 'page' : undefined}>
            How it works
          </a>
        </nav>
        {client.mode === 'testnet' && hasPractice && (
          <nav className="dep-switch" aria-label="Markets">
            <a href={deploymentHref('sandbox')} aria-current={deployment === 'sandbox'}>
              Practice
            </a>
            <a href={deploymentHref('main')} aria-current={deployment === 'main'}>
              Live (real Pyth)
            </a>
          </nav>
        )}
        <WalletButton />
      </header>
      <main id="main">
        {page === 'market' && route[1] !== undefined ? (
          <MarketDetailPage id={Number(route[1])} />
        ) : page === 'about' ? (
          <AboutPage />
        ) : page === 'scoreboard' ? (
          <ScoreboardPage />
        ) : (
          <MarketsPage />
        )}
      </main>
      <footer className="foot">
        <span>Stellar testnet only. Test USDC has no value.</span>
        {available.includes('demo') && deployment !== 'demo' && <a href={deploymentHref('demo')}>View your own demo deployment</a>}
        {client.mode === 'testnet' ? (
          <a href={mockHref()}>Try the offline mock demo</a>
        ) : mockReason?.includes('mock=1') ? (
          <a href={deploymentHref(defaultDeployment())}>Use the testnet contract</a>
        ) : null}
        {client.mode === 'testnet' ? (
          <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
            Contract {client.contractId.slice(0, 6)}…{client.contractId.slice(-4)} on stellar.expert
          </a>
        ) : (
          <span>Mock client: no contract</span>
        )}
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
