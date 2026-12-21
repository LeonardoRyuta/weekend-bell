// One-click test-account setup for a new wallet: 1) Friendbot XLM for fees, 2) the test USDC
// trustline, 3) a faucet drip of 1,000 test USDC. Each step is skipped when it is already done,
// so running it again on a set-up wallet is a no-op. Pure logic: all network calls are injected.

export type StepId = 'fund' | 'trust' | 'drip';
export type StepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error';

export interface StepState {
  status: StepStatus;
  /** Short human text shown under the step. */
  detail?: string;
  hash?: string;
}

export interface OnboardState {
  steps: Record<StepId, StepState>;
  /** The step running now, or the one that failed. */
  current: StepId | null;
  error: string | null;
  done: boolean;
}

export const STEP_ORDER: StepId[] = ['fund', 'trust', 'drip'];

export const STEP_TEXT: Record<StepId, { title: string; running: string }> = {
  fund: { title: 'Testnet XLM for fees', running: 'Asking Friendbot for test XLM' },
  trust: { title: 'Accept the test USDC token', running: 'Adding the test USDC trustline' },
  drip: { title: '1,000 test USDC', running: 'Claiming 1,000 test USDC from the faucet' },
};

export interface OnboardDeps {
  accountExists(address: string): Promise<boolean>;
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

export function initialState(): OnboardState {
  return {
    steps: { fund: { status: 'pending' }, trust: { status: 'pending' }, drip: { status: 'pending' } },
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
  if (s.done) return 'Your test account is ready.';
  if (s.error) return 'Setup stopped.';
  const i = s.current ? STEP_ORDER.indexOf(s.current) + 1 : 1;
  return `Setting up your test account ${i}/${STEP_ORDER.length}…`;
}

/** Does this wallet still need any setup? Cheap reads only, nothing is signed. */
export async function needsOnboarding(address: string, deps: OnboardDeps): Promise<boolean> {
  if (!(await deps.accountExists(address))) return true;
  if (!(await deps.hasTrustline(address))) return true;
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
  let s = initialState();
  const set = (id: StepId, step: StepState) => {
    s = withStep(s, id, step);
    onUpdate(s);
  };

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
      if (!exists) throw new Error('Friendbot did not fund the account in time. Try again in a minute.');
      set('fund', { status: 'done', detail: 'Received 10,000 test XLM.' });
    }
  } catch (e) {
    set('fund', { status: 'error', detail: msg(e) });
    return s;
  }

  // 2. Trustline
  try {
    if (await deps.hasTrustline(address)) {
      set('trust', { status: 'skipped', detail: 'The trustline is already in place.' });
    } else {
      set('trust', { status: 'running', detail: STEP_TEXT.trust.running });
      const r = await deps.addTrustline(address);
      set('trust', { status: 'done', detail: 'Trustline added.', hash: r.hash || undefined });
    }
  } catch (e) {
    set('trust', { status: 'error', detail: msg(e) });
    return s;
  }

  // 3. Faucet drip
  const bal = await deps.balance(address).catch(() => null);
  if (bal !== null && bal >= ENOUGH_USDC) {
    set('drip', { status: 'skipped', detail: 'This wallet already holds test USDC.' });
  } else if (!deps.drip) {
    set('drip', { status: 'skipped', detail: 'This deployment has no faucet. Ask the operator for test USDC.' });
  } else {
    try {
      set('drip', { status: 'running', detail: STEP_TEXT.drip.running });
      const r = await deps.drip(address);
      set('drip', { status: 'done', detail: 'Received 1,000 test USDC.', hash: r.hash || undefined });
    } catch (e) {
      set('drip', { status: 'error', detail: msg(e) });
      return s;
    }
  }

  s = { ...s, current: null, done: true };
  onUpdate(s);
  return s;
}
