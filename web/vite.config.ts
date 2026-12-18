/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The web app never bundles Pyth data: mock mode is synthetic, and live prices come from the contract.
export default defineConfig({
  plugins: [react()],
  define: { global: 'globalThis' },
  // Vite picks the next free port if 5173 is taken and prints the actual URL.
  server: { port: 5173, strictPort: false },
  build: { chunkSizeWarningLimit: 2000 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
