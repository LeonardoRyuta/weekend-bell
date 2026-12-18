import { useApp, useRoute } from './state';
import { WalletButton } from './components/Wallet';
import { Toasts } from './components/Toasts';
import { MarketsPage } from './pages/Markets';
import { MarketDetailPage } from './pages/MarketDetail';
import { AboutPage } from './pages/About';
import { contractUrl } from './lib/format';
import { BellMark } from './components/BellMark';
import { DEPLOYMENT_FILES } from './lib/client';
import { SYNTHETIC_ORACLE_LABEL, oracleKind } from './lib/oracle';

export function App() {
  const route = useRoute();
  const { client, mockReason, deployment, available } = useApp();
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
      {synthetic && (
        <div className="synthetic-banner" role="alert">
          <strong>{SYNTHETIC_ORACLE_LABEL}.</strong> This deployment settles on prices signed by a mock verifier, not on Pyth.
          Prices and settlements here only demonstrate the contract. {client.deployments?.oracleNote && client.deployments.oracleNote !== SYNTHETIC_ORACLE_LABEL ? client.deployments.oracleNote : ''}
        </div>
      )}
      {deployment !== 'main' && client.mode === 'testnet' && (
        <div className="demo-banner" role="status">
          <strong>{deployment === 'demo' ? 'Your demo deployment.' : 'Sandbox deployment.'}</strong> Reading contract{' '}
          {client.contractId.slice(0, 6)}…{client.contractId.slice(-4)} from {DEPLOYMENT_FILES[deployment]} on Stellar testnet.{' '}
          <a href="./">Back to the main deployment</a>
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
        {available.includes('demo') && deployment !== 'demo' && <a href="?deployment=demo">View your own demo deployment</a>}
        {available.includes('sandbox') && deployment !== 'sandbox' && <a href="?deployment=sandbox">View the sandbox deployment</a>}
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
