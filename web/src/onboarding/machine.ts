// One-click test-account setup. Each step is skipped when it is already done, so running it again
// on a set-up wallet is a no-op. Pure logic: all network calls are injected.
//
// Smart account (C-address: Google/email, passkey, quick demo):
//   1) create the account on testnet (fee paid by the sponsor), 2) 1,000 test USDC from the faucet.
//   No XLM and no trustline: a smart account holds the token directly.
// Classic G-account (extension wallets):
//   1) Friendbot XLM for fees, 2) the test USDC trustline, 3) the faucet drip.

export type StepId = 'deploy' | 'fund' | 'trust' | 'drip';
export type StepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error';

export interface StepState {
  status: StepStatus;
  /** Short human text shown under the step. */
  detail?: string;
  hash?: string;
}

export interface OnboardState {
  /** The steps this wallet needs, in order. */
  order: StepId[];
  steps: Record<StepId, StepState>;
  /** The step running now, or the one that failed. */
  current: StepId | null;
  error: string | null;
  done: boolean;
}

/** Classic G-account order (kept for older callers). */
export const STEP_ORDER: StepId[] = ['fund', 'trust', 'drip'];
export const SMART_ORDER: StepId[] = ['deploy', 'drip'];

/** C… addresses are smart accounts. */
export const isSmart = (address: string) => /^C[A-Z2-7]{55}$/.test(address);

export function orderFor(address: string): StepId[] {
  return isSmart(address) ? SMART_ORDER : STEP_ORDER;
}

export const STEP_TEXT: Record<StepId, { title: string; running: string }> = {
  deploy: { title: 'Your Weekend Bell account', running: 'Creating your account on testnet. Network fees are covered.' },
  fund: { title: 'Test XLM for network fees', running: 'Asking the testnet faucet for test XLM' },
  trust: { title: 'Let the account hold test dollars', running: 'Adding test dollars to what your account can hold' },
  drip: { title: '1,000 test dollars', running: 'Getting 1,000 test dollars from the faucet' },
};

export interface OnboardDeps {
  /** G: the account exists on the ledger. C: the smart account is deployed. */
  accountExists(address: string): Promise<boolean>;
  /** Smart accounts only: deploy it (sponsored). */
  deploy?: (address: string) => Promise<{ hash?: string }>;
  friendbot(address: string): Promise<void>;
  hasTrustline(address: string): Promise<boolean>;
  addTrustline(address: string): Promise<{ hash: string }>;
  /** Test USDC balance in base units (7 decimals); null if unknown. */
  balance(address: string): Promise<bigint | null>;
  /** Faucet drip; absent when the deployment has no faucet. */
  drip?: (address: string) => Promise<{ hash: string }>;
  /** Waits between polls; injected so tests run instantly. */
  sleep?: (ms: number) => Promise<void>;
}

/** Skip the drip when the wallet already holds at least this much (100 test USDC). */
export const ENOUGH_USDC = 100n * 10_000_000n;

export function initialState(order: StepId[] = STEP_ORDER): OnboardState {
  return {
    order,
    steps: { deploy: { status: 'pending' }, fund: { status: 'pending' }, trust: { status: 'pending' }, drip: { status: 'pending' } },
    current: null,
    error: null,
    done: false,
  };
}

/** Pure transition: set one step's state (and the current step / error accordingly). */
export function withStep(s: OnboardState, id: StepId, step: StepState): OnboardState {
  return {
    ...s,
    steps: { ...s.steps, [id]: step },
    current: step.status === 'running' || step.status === 'error' ? id : s.current,
    error: step.status === 'error' ? (step.detail ?? 'Something went wrong.') : s.error,
  };
}

/** "Setting up your test account 2/3…" */
export function progressLabel(s: OnboardState): string {
  const smart = s.order.includes('deploy');
  if (s.done) return smart ? 'Your account is ready.' : 'Your test account is ready.';
  if (s.error) return 'Setup stopped.';
  const i = s.current ? s.order.indexOf(s.current) + 1 : 1;
  return `Setting up your ${smart ? '' : 'test '}account ${i}/${s.order.length}…`;
}

/** Does this wallet still need any setup? Cheap reads only, nothing is signed. */
export async function needsOnboarding(address: string, deps: OnboardDeps): Promise<boolean> {
  if (!(await deps.accountExists(address))) return true;
  if (!isSmart(address) && !(await deps.hasTrustline(address))) return true;
  const bal = await deps.balance(address);
  return deps.drip !== undefined && bal !== null && bal < ENOUGH_USDC;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Runs the three steps in order, reporting every state change through `onUpdate`.
 * Resolves with the final state; never throws (errors land in `state.error`).
 */
export async function runOnboarding(address: string, deps: OnboardDeps, onUpdate: (s: OnboardState) => void = () => {}): Promise<OnboardState> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let s = initialState(orderFor(address));
  const set = (id: StepId, step: StepState) => {
    s = withStep(s, id, step);
    onUpdate(s);
  };

  if (isSmart(address)) {
    // 1. Create the smart account (sponsored)
    try {
      if (await deps.accountExists(address)) {
        set('deploy', { status: 'skipped', detail: 'Your account already exists.' });
      } else {
        if (!deps.deploy) throw new Error('Accounts with covered fees are not available here. Try a Stellar wallet instead.');
        set('deploy', { status: 'running', detail: STEP_TEXT.deploy.running });
        const r = await deps.deploy(address);
        set('deploy', { status: 'done', detail: 'Account created. You paid no fees.', hash: r.hash || undefined });
      }
    } catch (e) {
      set('deploy', { status: 'error', detail: msg(e) });
      return s;
    }
    return drip();
  }

  // 1. Friendbot
  try {
    if (await deps.accountExists(address)) {
      set('fund', { status: 'skipped', detail: 'This account already has test XLM.' });
    } else {
      set('fund', { status: 'running', detail: STEP_TEXT.fund.running });
      await deps.friendbot(address);
      let exists = false;
      for (let i = 0; i < 15 && !exists; i++) {
        exists = await deps.accountExists(address);
        if (!exists) await sleep(1000);
      }
      if (!exists) throw new Error('The testnet faucet did not answer in time. Nothing was charged. Try again in a minute.');
      set('fund', { status: 'done', detail: 'Received 10,000 test XLM.' });
    }
  } catch (e) {
    set('fund', { status: 'error', detail: msg(e) });
    return s;
  }

  // 2. Trustline
  try {
    if (await deps.hasTrustline(address)) {
      set('trust', { status: 'skipped', detail: 'Already done.' });
    } else {
      set('trust', { status: 'running', detail: STEP_TEXT.trust.running });
      const r = await deps.addTrustline(address);
      set('trust', { status: 'done', detail: 'Done.', hash: r.hash || undefined });
    }
  } catch (e) {
    set('trust', { status: 'error', detail: msg(e) });
    return s;
  }

  return drip();

  // Last step for both kinds: the faucet drip.
  async function drip(): Promise<OnboardState> {
    const bal = await deps.balance(address).catch(() => null);
    if (bal !== null && bal >= ENOUGH_USDC) {
      set('drip', { status: 'skipped', detail: 'This account already holds test dollars.' });
    } else if (!deps.drip) {
      set('drip', { status: 'skipped', detail: 'There is no faucet here. Ask whoever runs this site for test dollars.' });
    } else {
      try {
        set('drip', { status: 'running', detail: STEP_TEXT.drip.running });
        const r = await deps.drip(address);
        set('drip', { status: 'done', detail: 'Received 1,000 test dollars.', hash: r.hash || undefined });
      } catch (e) {
        set('drip', { status: 'error', detail: msg(e) });
        return s;
      }
    }
    s = { ...s, current: null, done: true };
    onUpdate(s);
    return s;
  }
}
