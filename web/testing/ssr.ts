// Test helper: renders React to static HTML in Node (no DOM needed). Effects do not run, so a view
// shows what it renders from its props and from already-loaded shared state (see marketsFeed).
// Lives outside src/ so coverage counts only the app's own code.

import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppContext, AppProvider, type AppState } from '../src/state';
import { TxStatusProvider } from '../src/status/TxStatus';
import { BetsProvider } from '../src/bets/BetsProvider';
import type { DeploymentName } from '../src/lib/client';
import type { WeekendBellClient } from '../src/lib/types';

/** A minimal browser `window` for code that reads the location or localStorage while rendering. */
export function fakeWindow(hash = '#/', search = ''): void {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  };
  const w = {
    location: { hash, search, origin: 'http://localhost', pathname: '/', href: `http://localhost/${search}${hash}` },
    localStorage: storage,
    sessionStorage: storage,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    scrollTo: () => undefined,
    navigator: { userAgent: 'node' },
  };
  const doc = {
    documentElement: { dataset: {} as Record<string, string>, classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: {} },
    visibilityState: 'visible',
    getElementById: () => null,
    querySelector: () => null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.assign(globalThis, { window: w, localStorage: storage, document: doc });
}

export function clearWindow(): void {
  const g = globalThis as Record<string, unknown>;
  delete g.window;
  delete g.localStorage;
  delete g.document;
}

/** Static HTML of `el`, inside the app's providers (state, transaction status, bets) for `client`. */
export function ssr(el: ReactElement, client: WeekendBellClient, o: { deployment?: DeploymentName; available?: DeploymentName[]; mockReason?: string | null } = {}): string {
  const children: ReactNode = createElement(TxStatusProvider, { children: createElement(BetsProvider, { children: el }) });
  return renderToStaticMarkup(createElement(AppProvider, { client, mockReason: o.mockReason ?? null, deployment: o.deployment ?? 'main', available: o.available ?? ['main', 'sandbox'], children }));
}

/** Visible text of some HTML, tags stripped and whitespace collapsed. */
export const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** A signed-in (or otherwise set) app state with no-op actions, for views that read useApp(). */
export function appState(client: WeekendBellClient, over: Partial<AppState> = {}): AppState {
  const none = async () => null;
  return {
    client,
    mockReason: null,
    deployment: 'main',
    available: ['main', 'sandbox'],
    address: null,
    balance: null,
    wallet: null,
    connecting: false,
    connect: none,
    connectWith: none,
    feesCovered: true,
    quickTrades: { status: 'off', busy: false },
    setQuickTrades: async () => undefined,
    disconnect: async () => undefined,
    chooserOpen: false,
    closeChooser: () => undefined,
    privyMounted: false,
    onboarding: null,
    setupAccount: async () => undefined,
    closeOnboarding: () => undefined,
    refreshWallet: async () => undefined,
    version: 0,
    bump: () => undefined,
    toasts: [],
    notify: () => 0,
    dismiss: () => undefined,
    quick: null,
    quickAccount: async () => 'G',
    run: none,
    ...over,
  };
}

/** Static HTML of `el` with a given app state (see appState), inside the other providers. */
export function ssrAs(el: ReactElement, state: AppState): string {
  const children: ReactNode = createElement(TxStatusProvider, { children: createElement(BetsProvider, { children: el }) });
  return renderToStaticMarkup(createElement(AppContext.Provider, { value: state, children }));
}
