import { useApp, useRoute } from './state';
import { WalletButton } from './components/Wallet';
import { Toasts } from './components/Toasts';
import { MarketsPage } from './pages/Markets';
import { MarketDetailPage } from './pages/MarketDetail';
import { AboutPage } from './pages/About';
import { contractUrl } from './lib/format';
import { BellMark } from './components/BellMark';

export function App() {
  const route = useRoute();
  const { client, mockReason } = useApp();
  const page = route[0] ?? '';

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      {client.mode === 'mock' && (
        <div className="mock-banner" role="status">
          <strong>Mock mode.</strong> {mockReason} Prices, trades and balances are simulated in your browser with the real
          archived Pyth prices. Nothing is sent to Stellar.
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
          <a href="#/about" aria-current={page === 'about' ? 'page' : undefined}>
            How it works
          </a>
        </nav>
        <WalletButton />
      </header>
      <main id="main">
        {page === 'market' && route[1] !== undefined ? (
          <MarketDetailPage id={Number(route[1])} />
        ) : page === 'about' ? (
          <AboutPage />
        ) : (
          <MarketsPage />
        )}
      </main>
      <footer className="foot">
        <span>Stellar testnet only. Test USDC has no value.</span>
        {client.mode === 'testnet' ? (
          <a href="?mock=1">Try the offline mock demo</a>
        ) : mockReason?.includes('mock=1') ? (
          <a href="./">Use the testnet contract</a>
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
    </>
  );
}
