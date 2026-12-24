// Every route of the app, rendered to HTML in Node with the offline demo client (no network).
// Effects do not run here, so these check what each page shows from loaded state on first paint.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { appState, clearWindow, fakeWindow, ssr, ssrAs, textOf } from '../testing/ssr';
import { UNIT } from './lib/types';
import { MockClient } from './lib/mock';
import { marketsFeed } from './lib/useMarkets';

let client: MockClient;
beforeAll(async () => {
  fakeWindow('#/');
  client = new MockClient();
  await marketsFeed(client).refresh();
});
afterAll(clearWindow);

async function page(hash: string, search = '') {
  fakeWindow(hash, search);
  const { App } = await import('./App');
  return textOf(ssr(createElement(App), client, { mockReason: 'offline demo' }));
}

describe('app shell', () => {
  it('has the nav, the demo money label and sign in on every page', async () => {
    const t = await page('#/about');
    for (const s of ['Home', 'Markets', 'Portfolio', 'For developers', 'Lender lab', 'How it works', 'Sign in']) expect(t).toContain(s);
    expect(t).toMatch(/Offline demo/);
  });
});

describe('Home', () => {
  it('leads with the weekend feed every day: tagline, Try to fake it, For developers', async () => {
    for (const q of ['', '?weekend=1']) {
      const t = await page('#/', q);
      expect(t).toContain('A weekend stock price for Stellar lenders');
      expect(t).toContain('Expensive to fake, capped for safety, graded by Monday’s bell.');
      expect(t).toContain('Try to fake it');
      expect(t).not.toMatch(/How Home looks|Preview/);
      expect(t.indexOf('A weekend stock price')).toBeLessThan(t.indexOf('Higher'));
    }
  });
  it('?weekend=0 hides the lead', async () => {
    const t = await page('#/', '?weekend=0');
    expect(t).not.toContain('A weekend stock price for Stellar lenders');
    expect(t.length).toBeGreaterThan(200);
  });
});

describe('Markets', () => {
  it('lists the synthetic markets with filters and counts', async () => {
    const t = await page('#/markets');
    expect(t).toMatch(/All \d+/);
    expect(t).toMatch(/Open \d+/);
    expect(t).toMatch(/Settled \d+/);
    expect(t).toMatch(/Stock A/);
  });
});

describe('other pages', () => {
  it('Portfolio asks to sign in', async () => {
    expect(await page('#/bets')).toContain('Sign in to see your bets');
  });
  it('For developers explains the SEP-40 feed', async () => {
    const t = await page('#/developers');
    expect(t).toContain('SEP-40');
    expect(t).toMatch(/lastprice/);
    expect(t).toContain('Grade any settled market yourself: npm run grade');
    expect(t).not.toContain('Graded on chain'); // the on-chain card reads testnet; hidden offline
  });
  it('How it works shows the three cards', async () => {
    const t = await page('#/about');
    expect(t).toContain('Call it: higher or lower');
  });
  it('a market page renders its shell while it loads', async () => {
    expect((await page('#/market/0')).length).toBeGreaterThan(100);
  });
  it('the scoreboard route renders', async () => {
    expect((await page('#/scoreboard')).length).toBeGreaterThan(100);
  });
});

describe('lazy pages', () => {
  it('Lender lab', async () => {
    fakeWindow('#/lab');
    const { LabPage } = await import('./lab/LabPage');
    const t = textOf(ssr(createElement(LabPage), client));
    expect(t.length).toBeGreaterThan(100);
  });
  it('Verify it yourself: every claim, pending until testnet answers, with its transaction links', async () => {
    fakeWindow('#/verify');
    const { VerifyPage } = await import('./pages/Verify');
    const html = ssr(createElement(VerifyPage), client);
    const t = textOf(html);
    expect(t).toContain('Verify it yourself');
    expect(t).toContain('npm run judge');
    expect(t).toMatch(/Reading \d+ claims from Stellar testnet/);
    for (const s of ['Guard step 4 is past ±10% of $100', 'Expected $112.55, diverged: not served', 'Guarded pool refuses that 10,259 borrow', 'Pyth Network']) expect(t).toContain(s);
    expect(html).toContain('https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df');
    expect(t).not.toMatch(/[A-Z]{4,} [A-Z]{4,}/);
  });
  it('Try to fake it', async () => {
    fakeWindow('#/fake');
    const { FakePage } = await import('./lab/FakePage');
    const t = textOf(ssr(createElement(FakePage), client));
    expect(t.length).toBeGreaterThan(100);
  });
  it('Scoreboard page', async () => {
    fakeWindow('#/scoreboard');
    const { ScoreboardPage } = await import('./pages/Scoreboard');
    const t = textOf(ssr(createElement(ScoreboardPage), client));
    expect(t.length).toBeGreaterThan(50);
  });
});

describe('signed in', () => {
  const me = () => appState(client, { address: 'GDMOCKWEEKENDBELLDEMOWALLETXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', balance: 1_000n * UNIT, wallet: { kind: 'mock', label: 'the demo wallet', prompts: false }, mockReason: 'offline demo' });
  for (const hash of ['#/', '#/bets', '#/markets', '#/developers']) {
    it(`renders ${hash} with a wallet`, async () => {
      fakeWindow(hash, '?weekend=1');
      const { App } = await import('./App');
      const t = textOf(ssrAs(createElement(App), me()));
      expect(t).not.toContain('Sign in to see your bets');
      expect(t).toMatch(/1,000/);
    });
  }
});
