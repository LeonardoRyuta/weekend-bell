import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/big-shoulders-display/latin-500';
import '@fontsource/big-shoulders-display/latin-700';
import '@fontsource/big-shoulders-display/latin-800';
import '@fontsource/ibm-plex-sans/latin-400';
import '@fontsource/ibm-plex-sans/latin-500';
import '@fontsource/ibm-plex-sans/latin-600';
import './styles/app.css';
import { App } from './App';
import { AppProvider } from './state';
import { chooseClient } from './lib/client';

const root = createRoot(document.getElementById('root')!);

chooseClient().then(({ client, mockReason, deployment, demoAvailable }) => {
  root.render(
    <StrictMode>
      <AppProvider client={client} mockReason={mockReason} deployment={deployment} demoAvailable={demoAvailable}>
        <App />
      </AppProvider>
    </StrictMode>,
  );
});
