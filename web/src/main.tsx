import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { App } from './App';
import { AppProvider } from './state';
import { chooseClient } from './lib/client';
import { clockDeployment, entrySearch } from './onboarding/site';

// With no ?deployment= the clock picks: the weekend markets while stocks are shut, otherwise practice.
const entry = entrySearch(window.location.search, clockDeployment(new Date()));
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
