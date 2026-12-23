import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { App } from './App';
import { AppProvider } from './state';
import { chooseClient } from './lib/client';
import { clockDeployment, entrySearch } from './onboarding/site';
import { BootShell } from './components/BootShell';
import { ErrorBoundary } from './components/ErrorBoundary';

// With no ?deployment= the clock picks: the weekend markets while stocks are shut, otherwise practice.
const entry = entrySearch(window.location.search, clockDeployment(new Date()));
if (entry) window.history.replaceState(null, '', `${window.location.pathname}${entry}${window.location.hash}`);

const root = createRoot(document.getElementById('root')!);

// First paint: the shell and, on practice, a live hero from Hyperliquid, before any chain data.
const params = new URLSearchParams(window.location.search);
const route = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
root.render(<BootShell practice={params.get('deployment') === 'sandbox' && !params.has('mock')} home={route === '' || route === 'main'} />);

chooseClient().then(({ client, mockReason, deployment, available }) => {
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <AppProvider client={client} mockReason={mockReason} deployment={deployment} available={available}>
          <App />
        </AppProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
});
