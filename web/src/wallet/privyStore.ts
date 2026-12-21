// A tiny bridge between Privy's React hooks (which live in the lazily loaded PrivyBridge) and the
// app's imperative wallet code. PrivyBridge publishes the hook values here on every render.
import { PrivySigner, type SignRawHashFn } from '../lib/signer';

/** Privy's public app ID. When unset, social login is hidden and everything else still works. */
export const PRIVY_APP_ID: string = (import.meta.env.VITE_PRIVY_APP_ID ?? '').trim();
export const privyEnabled = PRIVY_APP_ID.length > 0;

/** Just the user fields we read. */
export interface PrivyUserLike {
  email?: { address: string } | null;
  google?: { email: string } | null;
  linkedAccounts: ReadonlyArray<{ type: string; chainType?: string; address?: string }>;
}

export interface PrivyApi {
  ready: boolean;
  authenticated: boolean;
  user: PrivyUserLike | null;
  login: () => void;
  logout: () => Promise<void>;
  createWallet: (input: { chainType: 'stellar' }) => Promise<{ wallet: { address: string } }>;
  signRawHash: SignRawHashFn;
}

type Waiter = { resolve: (u: PrivyUserLike) => void; reject: (e: Error) => void };

let api: PrivyApi | null = null;
const readyWaiters: Array<() => void> = [];
let loginWaiter: Waiter | null = null;

export const privyStore = {
  publish(next: PrivyApi): void {
    api = next;
    if (next.ready) readyWaiters.splice(0).forEach((f) => f());
  },
  loginDone(user: PrivyUserLike): void {
    loginWaiter?.resolve(user);
    loginWaiter = null;
  },
  loginFailed(e: unknown): void {
    loginWaiter?.reject(new Error(typeof e === 'string' ? describeLoginError(e) : (e as Error)?.message ?? 'Sign-in failed.'));
    loginWaiter = null;
  },
  get api(): PrivyApi | null {
    return api;
  },
};

function describeLoginError(code: string): string {
  if (code === 'exited_auth_flow') return 'Sign-in was cancelled.';
  return `Sign-in failed (${code}).`;
}

function whenReady(timeoutMs = 20_000): Promise<PrivyApi> {
  if (api?.ready) return Promise.resolve(api);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Privy did not load. Check your connection, or use the quick demo wallet.')), timeoutMs);
    readyWaiters.push(() => {
      clearTimeout(t);
      resolve(api!);
    });
  });
}

/** The user's existing Privy Stellar wallet, if any. */
export function stellarWalletOf(user: PrivyUserLike | null): string | null {
  const w = user?.linkedAccounts.find((a) => a.type === 'wallet' && a.chainType === 'stellar' && a.address);
  return w?.address ?? null;
}

export function privyUserLabel(user: PrivyUserLike | null): string {
  return user?.google?.email ?? user?.email?.address ?? 'your account';
}

/**
 * Signs in with Privy (opens its modal if needed), makes sure the user has a Stellar wallet,
 * and returns a signer for it. `interactive: false` only restores an existing session.
 */
export async function privySignIn(interactive = true): Promise<{ signer: PrivySigner; who: string } | null> {
  const p = await whenReady();
  let user = p.user;
  if (!p.authenticated) {
    if (!interactive) return null;
    user = await new Promise<PrivyUserLike>((resolve, reject) => {
      loginWaiter?.reject(new Error('Sign-in restarted.'));
      loginWaiter = { resolve, reject };
      p.login();
    });
  }
  let address = stellarWalletOf(user);
  if (!address) {
    const created = await privyStore.api!.createWallet({ chainType: 'stellar' });
    address = created.wallet.address;
  }
  const who = privyUserLabel(user);
  return { signer: new PrivySigner(address, (input) => privyStore.api!.signRawHash(input), `your Privy wallet (${who})`), who };
}

export async function privySignOut(): Promise<void> {
  if (api?.authenticated) await api.logout().catch(() => undefined);
}
