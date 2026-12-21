import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { App } from './App';
import { AppProvider } from './state';
import { chooseClient } from './lib/client';
import { defaultDeployment, entrySearch } from './onboarding/site';

// The hosted site lands on the always-tradeable sandbox; local dev keeps the main deployment.
const entry = entrySearch(window.location.search, defaultDeployment());
if (entry) window.history.replaceState(null, '', `${window.location.pathname}${entry}${window.location.hash}`);

const root = createRoot(document.getElementById('root')!);

chooseClient().then(({ client, mockReason, deployment, available }) => {
  root.render(
    <StrictMode>
      <AppProvider client={client} mockReason={mockReason} deployment={deployment} available={available}>
        <App />
      </AppProvider>
    </StrictMode>,
  );
});
