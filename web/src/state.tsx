import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { routeOf } from './lib/route';
import type { TxResult, WeekendBellClient } from './lib/types';
import type { DeploymentName } from './lib/client';
import { appSigner, WalletsKitSigner, type NamedSigner, type WalletKind } from './lib/signer';
import { forgetBurner, loadBurner } from './wallet/burner';
import { privyEnabled, privySignIn, privySignOut } from './wallet/privyStore';
import { demoWallet, passkeyModeFor, passkeySignOut, passkeyWallet, privyWallet, smartAccountsOf } from './wallet/smart';
import { isContractAddress } from './lib/aa/auth';
import { AA_SWITCH_KEY } from './lib/aa/config';
import { needsOnboarding, runOnboarding, type OnboardState } from './onboarding/machine';
import { clientDeps } from './onboarding/deps';

export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
  hash?: string;
  /** Label of the transaction link (default "View on Stellar"). */
  hashLabel?: string;
  /** A second, quieter line under the text. */
  detail?: string;
  /** Extra links under the text ("Who uses this price? ›"). */
  actions?: { label: string; href: string }[];
}

/** The quiet account setup behind the first trade: a test wallet, then test money. */
export interface QuickSetup {
  phase: 'account' | 'money' | 'ready' | 'error';
  error?: string;
}

export interface WalletInfo {
  kind: WalletKind | 'mock';
  /** "Varial", "your Privy wallet (me@example.com)", "the demo wallet"... */
  label: string;
  /** Each signature needs the user's approval in a popup. */
  prompts: boolean;
  /** 'smart': a Weekend Bell smart account (C-address, fees covered); 'classic': a G-account. */
  account?: 'smart' | 'classic';
}

/** Quick trades (session key) for the signed-in smart account. */
export interface QuickTradesView {
  /** Off, on, or not possible for this wallet (classic account, mock mode). */
  status: 'off' | 'on' | 'unavailable';
  /** Wall-clock expiry (ms) when on. */
  untilMs?: number;
  /** Cap in token base units when on. */
  cap?: bigint;
  /** A turn-on or turn-off is in flight. */
  busy: boolean;
}

export interface AppState {
  client: WeekendBellClient;
  mockReason: string | null;
  deployment: DeploymentName;
  available: DeploymentName[];
  address: string | null;
  balance: bigint | null;
  wallet: WalletInfo | null;
  connecting: boolean;
  /** Asks the user to pick a wallet (testnet) and sets it up. Resolves with the address, or null if cancelled. */
  /**
   * Signs in (opening the chooser if needed). Pass { continuing: true } when an action (a buy, a
   * collect) carries on afterwards: account setup then closes itself when it succeeds.
   */
  connect: (opts?: { continuing?: boolean }) => Promise<string | null>;
  /** Connects a specific wallet kind (used by the chooser). Passkeys: 'create' or 'signin' (default: sign in if this browser has one). */
  connectWith: (kind: WalletKind, opts?: { passkey?: 'create' | 'signin' }) => Promise<string | null>;
  /** Network fees are paid by the sponsor (OpenZeppelin Channels) on this deployment. */
  feesCovered: boolean;
  quickTrades: QuickTradesView;
  /** Turns Quick trades on or off (owner signs twice; passkeys prompt twice). */
  setQuickTrades: (on: boolean) => Promise<void>;
  disconnect: () => Promise<void>;
  chooserOpen: boolean;
  closeChooser: () => void;
  /** Whether the lazy Privy bridge should be mounted. */
  privyMounted: boolean;
  /** Test-account setup progress; null when the dialog is closed. */
  onboarding: OnboardState | null;
  /** Runs (or re-runs) the test-account setup for the connected wallet. */
  setupAccount: () => Promise<void>;
  closeOnboarding: () => void;
  refreshWallet: () => Promise<void>;
  /** Bumped after every successful write, so views re-read the chain. */
  version: number;
  bump: () => void;
  toasts: Toast[];
  notify: (t: Omit<Toast, 'id'>) => number;
  dismiss: (id: number) => void;
  /** Quiet setup for the 3-tap first trade (test wallet + test money); null until started. */
  quick: QuickSetup | null;
  /**
   * Makes sure there is a funded account, creating a browser test wallet without any dialog when
   * signed out. Safe to call many times: one run at a time. Resolves with the address.
   */
  quickAccount: (opts?: { classic?: boolean }) => Promise<string>;
  /** Runs a write with a pending toast, a result toast and a refresh. */
  run: (label: string, fn: () => Promise<TxResult>, doneText?: (r: TxResult) => string) => Promise<TxResult | null>;
}

const Ctx = createContext<AppState | null>(null);
/** The state context itself, for tests that render a view with a given state. */
export const AppContext = Ctx;

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

let toastId = 0;

/** Which wallet to restore on reload. Extensions are not restored silently: they would prompt. */
const WALLET_KEY = 'weekend-bell.wallet.v1';
const store = typeof window !== 'undefined' ? window.localStorage : null;

export function AppProvider({
  client,
  mockReason,
  deployment,
  available,
  children,
}: {
  client: WeekendBellClient;
  mockReason: string | null;
  deployment: DeploymentName;
  available: DeploymentName[];
  children: ReactNode;
}) {
  const [address, setAddress] = useState<string | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [privyMounted, setPrivyMounted] = useState(() => privyEnabled && store?.getItem(WALLET_KEY) === 'privy');
  const [onboarding, setOnboarding] = useState<OnboardState | null>(null);
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickTick, setQuickTick] = useState(0);
  const [quick, setQuick] = useState<QuickSetup | null>(null);
  const quickRun = useRef<Promise<string> | null>(null);
  const chooserWaiter = useRef<((a: string | null) => void) | null>(null);
  // True while a sign-in was started by an action that continues after it (see connect).
  const continuing = useRef(false);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const notify = useCallback(
    (t: Omit<Toast, 'id'>) => {
      const id = ++toastId;
      setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
      if (t.kind !== 'error') setTimeout(() => dismiss(id), 9000);
      return id;
    },
    [dismiss],
  );
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const refreshWallet = useCallback(async () => {
    if (!address) return;
    setBalance(await client.balance(address).catch(() => null));
  }, [address, client]);

  useEffect(() => {
    void refreshWallet();
  }, [refreshWallet, version]);

  /** Runs the 3-step setup with a progress dialog. Resolves when it ends (ok or not). */
  const onboard = useCallback(
    async (addr: string) => {
      if (client.mode !== 'testnet') return;
      const deps = clientDeps(client);
      setOnboarding(null);
      let last: OnboardState | null = null;
      await runOnboarding(addr, deps, (s) => setOnboarding((last = s)));
      // Setup started by a buy or collect: on success, close and let that action carry on.
      const finished = last as OnboardState | null;
      if (continuing.current && finished?.done && !finished.error) setOnboarding(null);
      setBalance(await client.balance(addr).catch(() => null));
      bump();
      // A clean finish shows the success screen (with a link to an open round); the user closes it.
    },
    [client, bump],
  );

  /** Activates a signer, reads its address, and sets the account up if it is new. */
  const activate = useCallback(
    async (signerIn: NamedSigner, remember: boolean, silent = false) => {
      let signer = signerIn;
      appSigner.use(signer);
      let a: string;
      try {
        a = await client.connect();
      } catch (e) {
        // Could not look up the smart account (network): carry on with the same key's classic account.
        const classic = (signer as { classic?: NamedSigner | null }).classic;
        if (!signer.owner || !classic) throw e;
        signer = classic;
        appSigner.use(signer);
        a = await client.connect();
      }
      setAddress(a);
      setWallet({ kind: signer.kind, label: signer.label, prompts: signer.prompts, account: isContractAddress(a) ? 'smart' : 'classic' });
      if (remember && signer.kind !== 'extension') store?.setItem(WALLET_KEY, signer.kind);
      if (client.mode === 'testnet' && !silent) {
        const need = await needsOnboarding(a, clientDeps(client)).catch(() => false);
        if (need) await onboard(a);
      }
      return a;
    },
    [client, onboard],
  );

  const connectWith = useCallback(
    async (kind: WalletKind, opts?: { passkey?: 'create' | 'signin' }) => {
      setConnecting(true);
      // Close the chooser first: wallet popups (Privy, the kit's picker) must not sit under a modal.
      setChooserOpen(false);
      let result: string | null = null;
      try {
        if (kind === 'burner') {
          result = await activate(demoWallet(client, window.localStorage), true);
        } else if (kind === 'privy') {
          setPrivyMounted(true);
          const signed = await privySignIn(true);
          if (signed) result = await activate(privyWallet(client, signed.signer, signed.who), true);
        } else if (kind === 'passkey') {
          const mode = opts?.passkey ?? (await passkeyModeFor(client));
          const signer = await passkeyWallet(client, mode);
          if (signer) result = await activate(signer, true);
        } else {
          result = await activate(new WalletsKitSigner(), false);
        }
      } catch (e) {
        appSigner.use(null);
        notify({ kind: 'error', text: (e as Error).message });
      } finally {
        setConnecting(false);
      }
      chooserWaiter.current?.(result);
      chooserWaiter.current = null;
      return result;
    },
    [activate, notify, client],
  );

  const connect = useCallback(async (opts?: { continuing?: boolean }) => {
    continuing.current = !!opts?.continuing;
    if (client.mode === 'mock') {
      setConnecting(true);
      try {
        const a = await client.connect();
        setAddress(a);
        setWallet({ kind: 'mock', label: 'the demo wallet', prompts: false });
        return a;
      } catch (e) {
        notify({ kind: 'error', text: (e as Error).message });
        return null;
      } finally {
        setConnecting(false);
      }
    }
    if (address) return address;
    chooserWaiter.current?.(null);
    setChooserOpen(true);
    return new Promise<string | null>((resolve) => {
      chooserWaiter.current = resolve;
    });
  }, [client, address, notify]);

  const closeChooser = useCallback(() => {
    if (connecting) return;
    setChooserOpen(false);
    chooserWaiter.current?.(null);
    chooserWaiter.current = null;
  }, [connecting]);

  const disconnect = useCallback(async () => {
    const kind = wallet?.kind;
    appSigner.use(null);
    setAddress(null);
    setBalance(null);
    setWallet(null);
    store?.removeItem(WALLET_KEY);
    if (kind === 'privy') await privySignOut();
    if (kind === 'passkey') await passkeySignOut(client).catch(() => undefined);
    if (kind === 'extension') await import('./wallet/kit').then((k) => k.kitDisconnect()).catch(() => undefined);
  }, [wallet, client]);

  const setupAccount = useCallback(async () => {
    continuing.current = false;
    if (address) await onboard(address);
  }, [address, onboard]);

  const closeOnboarding = useCallback(() => setOnboarding(null), []);

  const quickAccount = useCallback((opts?: { classic?: boolean }): Promise<string> => {
    // Plain-key fallback: when sponsored smart-account fees fail (testnet fee spikes), use the same
    // browser key as a classic account paying its own fees from friendbot XLM, now and after reloads.
    if (opts?.classic) {
      quickRun.current = null;
      window.localStorage.setItem(AA_SWITCH_KEY, 'off');
    }
    if (quickRun.current) return quickRun.current;
    const runIt = async (): Promise<string> => {
      if (client.mode === 'mock') {
        const a = address ?? (await client.connect());
        if (!address) {
          setAddress(a);
          setWallet({ kind: 'mock', label: 'the demo wallet', prompts: false });
        }
        setQuick({ phase: 'ready' });
        return a;
      }
      setQuick({ phase: 'account' });
      const demo = demoWallet(client, window.localStorage);
      const plain = (demo as { classic?: NamedSigner | null }).classic;
      const a = opts?.classic && plain ? await activate(plain, true, true) : (address ?? (await activate(demo, true, true)));
      const deps = clientDeps(client);
      if (await needsOnboarding(a, deps).catch(() => false)) {
        const s = await runOnboarding(a, deps, (st) => setQuick({ phase: st.current === 'drip' ? 'money' : 'account' }));
        if (s.error) throw new Error(s.error);
      }
      setBalance(await client.balance(a).catch(() => null));
      setQuick({ phase: 'ready' });
      return a;
    };
    const p = runIt().catch((e: Error) => {
      setQuick({ phase: 'error', error: e.message });
      quickRun.current = null;
      throw e;
    });
    quickRun.current = p;
    return p;
  }, [client, address, activate]);

  // After a sign-out the next account needs its own setup.
  useEffect(() => {
    if (address) return;
    quickRun.current = null;
    setQuick(null);
  }, [address]);

  // Restore the last burner or Privy session without prompting.
  useEffect(() => {
    if (client.mode !== 'testnet' || !store) return;
    const kind = store.getItem(WALLET_KEY);
    let cancelled = false;
    (async () => {
      const restore = async (s: NamedSigner) => {
        appSigner.use(s);
        let a: string;
        try {
          a = await client.connect();
        } catch {
          const classic = (s as { classic?: NamedSigner | null }).classic;
          if (!classic) return;
          s = classic;
          appSigner.use(s);
          a = await client.connect();
        }
        if (!cancelled) {
          setAddress(a);
          setWallet({ kind: s.kind, label: s.label, prompts: s.prompts, account: isContractAddress(a) ? 'smart' : 'classic' });
        }
      };
      if (kind === 'burner') {
        if (!loadBurner(store)) return store.removeItem(WALLET_KEY);
        await restore(demoWallet(client, store));
      } else if (kind === 'privy' && privyEnabled) {
        const signed = await privySignIn(false).catch(() => null);
        if (!signed || cancelled) return;
        await restore(privyWallet(client, signed.signer, signed.who));
      } else if (kind === 'passkey') {
        const s = await passkeyWallet(client, 'restore').catch(() => null);
        if (!s || cancelled) return;
        await restore(s);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client]);

  const aa = smartAccountsOf(client);
  const feesCovered = client.mode === 'testnet' && !!aa;
  const quickTrades = useMemo<QuickTradesView>(() => {
    void quickTick;
    if (!aa || !address || wallet?.account !== 'smart') return { status: 'unavailable', busy: false };
    const rec = aa.quick.get(address, client.contractId);
    return rec ? { status: 'on', untilMs: rec.untilMs, cap: BigInt(rec.cap), busy: quickBusy } : { status: 'off', busy: quickBusy };
  }, [aa, address, wallet, client.contractId, quickBusy, quickTick]);

  // Re-read Quick trades when it expires.
  useEffect(() => {
    if (quickTrades.status !== 'on' || !quickTrades.untilMs) return;
    const t = setTimeout(() => setQuickTick((n) => n + 1), Math.max(1000, Math.min(quickTrades.untilMs - Date.now() + 500, 2 ** 31 - 1)));
    return () => clearTimeout(t);
  }, [quickTrades]);

  const setQuickTrades = useCallback(
    async (on: boolean) => {
      const owner = appSigner.smartOwner();
      const token = client.deployments?.token.contractId;
      if (!aa || !address || !owner || !token) return;
      setQuickBusy(true);
      const how = owner.prompts ? ' Confirm twice with your passkey.' : '';
      const pending = notify({ kind: 'info', text: on ? `Turning on Quick trades…${how}` : `Turning off Quick trades…${how}` });
      try {
        if (on) {
          const { record } = await aa.enableQuickTrades(owner, address, client.contractId, token);
          const until = new Date(record.untilMs).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
          notify({ kind: 'ok', text: `Quick trades on until ${until}. Trades up to 100 tUSDC in total go through without a prompt.` });
        } else {
          await aa.disableQuickTrades(owner, address, client.contractId);
          notify({ kind: 'ok', text: 'Quick trades off. Each trade asks again.' });
        }
      } catch (e) {
        notify({ kind: 'error', text: `Quick trades: ${(e as Error).message}` });
      } finally {
        dismiss(pending);
        setQuickBusy(false);
        setQuickTick((n) => n + 1);
      }
    },
    [aa, address, client, notify, dismiss],
  );

  const run = useCallback(
    async (label: string, fn: () => Promise<TxResult>, doneText?: (r: TxResult) => string) => {
      const how =
        client.mode === 'mock'
          ? `${label}…`
          : wallet?.kind === 'passkey' && quickTrades.status !== 'on'
            ? `${label}: confirm with your passkey, then wait a few seconds for the ledger.`
            : wallet?.prompts && wallet.kind !== 'passkey'
              ? `${label}: approve it in ${wallet.label}, then wait a few seconds for the ledger.`
              : `${label}: signing with ${wallet?.label ?? 'your wallet'} and waiting a few seconds for the ledger.`;
      const pending = notify({ kind: 'info', text: how });
      try {
        const r = await fn().finally(() => dismiss(pending));
        notify({ kind: 'ok', text: doneText ? doneText(r) : `${label}: done.`, hash: r.hash || undefined });
        bump();
        return r;
      } catch (e) {
        notify({ kind: 'error', text: `${label} failed. ${(e as Error).message}` });
        return null;
      }
    },
    [bump, client.mode, wallet, notify, dismiss, quickTrades.status],
  );

  const value = useMemo<AppState>(
    () => ({
      client,
      mockReason,
      deployment,
      available,
      address,
      balance,
      wallet,
      connecting,
      connect,
      connectWith,
      feesCovered,
      quickTrades,
      setQuickTrades,
      disconnect,
      chooserOpen,
      closeChooser,
      privyMounted,
      onboarding,
      setupAccount,
      closeOnboarding,
      refreshWallet,
      version,
      bump,
      toasts,
      notify,
      dismiss,
      run,
      quick,
      quickAccount,
    }),
    [
      client,
      mockReason,
      deployment,
      available,
      address,
      balance,
      wallet,
      connecting,
      connect,
      connectWith,
      feesCovered,
      quickTrades,
      setQuickTrades,
      disconnect,
      chooserOpen,
      closeChooser,
      privyMounted,
      onboarding,
      setupAccount,
      closeOnboarding,
      refreshWallet,
      version,
      bump,
      toasts,
      notify,
      dismiss,
      run,
      quick,
      quickAccount,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Re-renders every `ms` with the current time. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Minimal hash router: #/, #/market/<id>, #/about. */
export function useRoute(): string[] {
  const read = () => routeOf(window.location.hash);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** Forget the browser's demo wallet key (TEST ONLY). */
export function forgetDemoWallet(): void {
  if (store) forgetBurner(store);
}
