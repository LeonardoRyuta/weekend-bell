import { describe, expect, it } from 'vitest';
import { ENOUGH_USDC, initialState, needsOnboarding, progressLabel, runOnboarding, withStep, type OnboardDeps, type OnboardState } from './machine';

/** An in-memory testnet: an account, a trustline, a balance. */
function fakeChain(opts: { exists?: boolean; trust?: boolean; balance?: bigint; faucet?: boolean; failAt?: 'friendbot' | 'trust' | 'drip'; slowFund?: number } = {}) {
  const st = { exists: !!opts.exists, trust: !!opts.trust, balance: opts.balance ?? 0n, calls: [] as string[], polls: 0 };
  const deps: OnboardDeps = {
    accountExists: async () => {
      if (st.calls.includes('friendbot') && !st.exists && opts.slowFund !== undefined) {
        st.polls++;
        if (st.polls >= opts.slowFund) st.exists = true;
      }
      return st.exists;
    },
    friendbot: async () => {
      st.calls.push('friendbot');
      if (opts.failAt === 'friendbot') throw new Error('Friendbot said 500');
      if (opts.slowFund === undefined) st.exists = true;
    },
    hasTrustline: async () => st.trust,
    addTrustline: async () => {
      st.calls.push('trust');
      if (opts.failAt === 'trust') throw new Error('User rejected');
      st.trust = true;
      return { hash: 'h-trust' };
    },
    balance: async () => (st.trust ? st.balance : -1n),
    drip:
      opts.faucet === false
        ? undefined
        : async () => {
            st.calls.push('drip');
            if (opts.failAt === 'drip') throw new Error('once every 24 hours');
            st.balance += 1000n * 10_000_000n;
            return { hash: 'h-drip' };
          },
    sleep: async () => {},
  };
  return { st, deps };
}

describe('runOnboarding', () => {
  it('runs all three steps for a brand-new wallet and reports progress in order', async () => {
    const { st, deps } = fakeChain();
    const seen: OnboardState[] = [];
    const final = await runOnboarding('GABC', deps, (s) => seen.push(s));
    expect(st.calls).toEqual(['friendbot', 'trust', 'drip']);
    expect(final.done).toBe(true);
    expect(final.error).toBeNull();
    expect(final.order.map((id) => final.steps[id].status)).toEqual(['done', 'done', 'done']);
    expect(final.steps.trust.hash).toBe('h-trust');
    expect(final.steps.drip.hash).toBe('h-drip');
    const labels = seen.map(progressLabel);
    expect(labels).toContain('Setting up your test account 1/3…');
    expect(labels).toContain('Setting up your test account 2/3…');
    expect(labels).toContain('Setting up your test account 3/3…');
    expect(labels.at(-1)).toBe('Your test account is ready.');
  });

  it('is a no-op for a wallet that is already set up', async () => {
    const { st, deps } = fakeChain({ exists: true, trust: true, balance: ENOUGH_USDC });
    const final = await runOnboarding('GABC', deps);
    expect(st.calls).toEqual([]);
    expect(final.done).toBe(true);
    expect(final.order.map((id) => final.steps[id].status)).toEqual(['skipped', 'skipped', 'skipped']);
    expect(await needsOnboarding('GABC', deps)).toBe(false);
  });

  it('needs onboarding when the account, trustline or balance is missing', async () => {
    expect(await needsOnboarding('G', fakeChain().deps)).toBe(true);
    expect(await needsOnboarding('G', fakeChain({ exists: true }).deps)).toBe(true);
    expect(await needsOnboarding('G', fakeChain({ exists: true, trust: true, balance: 0n }).deps)).toBe(true);
    expect(await needsOnboarding('G', fakeChain({ exists: true, trust: true, balance: 0n, faucet: false }).deps)).toBe(false);
  });

  it('waits for Friendbot funding to land before adding the trustline', async () => {
    const { st, deps } = fakeChain({ slowFund: 3 });
    const final = await runOnboarding('GABC', deps);
    expect(final.done).toBe(true);
    expect(st.polls).toBeGreaterThanOrEqual(3);
  });

  it('stops at the failing step and does not run later steps', async () => {
    const { st, deps } = fakeChain({ failAt: 'trust' });
    const final = await runOnboarding('GABC', deps);
    expect(st.calls).toEqual(['friendbot', 'trust']);
    expect(final.done).toBe(false);
    expect(final.current).toBe('trust');
    expect(final.error).toMatch(/User rejected/);
    expect(final.steps.drip.status).toBe('pending');
    expect(progressLabel(final)).toBe('Setup stopped.');
  });

  it('retrying after a failure resumes where it stopped', async () => {
    const { st, deps } = fakeChain({ failAt: 'drip' });
    expect((await runOnboarding('G', deps)).steps.drip.status).toBe('error');
    deps.drip = async () => {
      st.calls.push('drip2');
      return { hash: 'h2' };
    };
    const again = await runOnboarding('G', deps);
    expect(again.done).toBe(true);
    expect(st.calls).toEqual(['friendbot', 'trust', 'drip', 'drip2']);
    expect(again.steps.fund.status).toBe('skipped');
  });

  it('skips the drip with a note when the deployment has no faucet', async () => {
    const { deps } = fakeChain({ faucet: false });
    const final = await runOnboarding('G', deps);
    expect(final.done).toBe(true);
    expect(final.steps.drip.status).toBe('skipped');
    expect(final.steps.drip.detail).toMatch(/no faucet/);
  });

  it('withStep is pure', () => {
    const a = initialState();
    const b = withStep(a, 'fund', { status: 'running' });
    expect(a.steps.fund.status).toBe('pending');
    expect(b.current).toBe('fund');
  });
});

describe('runOnboarding for a smart account (C-address)', () => {
  const C = 'CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q';
  function smartChain(opts: { deployed?: boolean; balance?: bigint; failDeploy?: boolean } = {}) {
    const st = { deployed: !!opts.deployed, balance: opts.balance ?? 0n, calls: [] as string[] };
    const deps: OnboardDeps = {
      accountExists: async () => st.deployed,
      deploy: async () => {
        st.calls.push('deploy');
        if (opts.failDeploy) throw new Error('The fee sponsor is busy right now.');
        st.deployed = true;
        return { hash: 'h-deploy' };
      },
      friendbot: async () => void st.calls.push('friendbot'),
      hasTrustline: async () => true,
      addTrustline: async () => (st.calls.push('trust'), { hash: '' }),
      balance: async () => st.balance,
      drip: async () => {
        st.calls.push('drip');
        st.balance += 1000n * 10_000_000n;
        return { hash: 'h-drip' };
      },
      sleep: async () => {},
    };
    return { st, deps };
  }

  it('creates the account and drips: no Friendbot, no trustline', async () => {
    const { st, deps } = smartChain();
    const seen: string[] = [];
    const final = await runOnboarding(C, deps, (s) => seen.push(progressLabel(s)));
    expect(st.calls).toEqual(['deploy', 'drip']);
    expect(final.order).toEqual(['deploy', 'drip']);
    expect(final.steps.deploy).toMatchObject({ status: 'done', hash: 'h-deploy' });
    expect(final.done).toBe(true);
    expect(seen[0]).toBe('Setting up your account 1/2…');
    expect(seen.at(-1)).toBe('Your account is ready.');
  });

  it('needs nothing once deployed and funded, and skips the deploy when it exists', async () => {
    expect(await needsOnboarding(C, smartChain({ deployed: true, balance: ENOUGH_USDC }).deps)).toBe(false);
    expect(await needsOnboarding(C, smartChain({ deployed: false }).deps)).toBe(true);
    const { st, deps } = smartChain({ deployed: true });
    const final = await runOnboarding(C, deps);
    expect(st.calls).toEqual(['drip']);
    expect(final.steps.deploy.status).toBe('skipped');
  });

  it('stops with the error on a failed deploy', async () => {
    const { st, deps } = smartChain({ failDeploy: true });
    const final = await runOnboarding(C, deps);
    expect(st.calls).toEqual(['deploy']);
    expect(final.error).toMatch(/busy/);
    expect(final.current).toBe('deploy');
  });
});
