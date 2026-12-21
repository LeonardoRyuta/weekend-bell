/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The web app never bundles Pyth data: mock mode is synthetic, and live prices come from the contract.
// VITE_BASE sets the public path: "/" locally, "/weekend-bell/" on GitHub Pages. Routing is
// hash-based (#/market/3), so any base works without server rewrites.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const raw = (process.env.VITE_BASE ?? env.VITE_BASE ?? '/').trim() || '/';
  const base = `${raw.startsWith('/') || raw.startsWith('.') ? '' : '/'}${raw}${raw.endsWith('/') ? '' : '/'}`;
  return {
    base,
    plugins: [react()],
    define: { global: 'globalThis' },
    // Vite picks the next free port if 5173 is taken and prints the actual URL.
    server: { port: 5173, strictPort: false },
    build: { chunkSizeWarningLimit: 4000 },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  };
});
