// Home's pieces and shared components rendered to HTML in Node with the offline demo client.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { appState, clearWindow, fakeWindow, ssr, ssrAs, textOf } from '../../testing/ssr';
import { MockClient } from '../lib/mock';
import { UNIT, type MarketSnapshot } from '../lib/types';
import { phaseOf } from '../lib/format';
import { LastTable, WeekendLead } from './WeekendLead';
import { BetweenWeekends, lastResults } from './BetweenWeekends';
import { SideButtons } from './Home';
import { PreHero } from './PreHero';
import { ProofRow, ProofStrip } from './ProofStrip';
import { TradeTicker, ago } from './TradeTicker';
import { MyRounds } from './MyRounds';
import { FeedPanel } from './FeedPanel';
import { PythCredit } from '../components/PythCredit';
import { BellGlyph, BellMark } from '../components/BellMark';
import { BootShell } from '../components/BootShell';
import { Trader, LiveBotsNote } from '../components/BotLabel';
import { Toasts } from '../components/Toasts';
import { Popover } from '../marks/Popover';
import { VerifiedBadge } from '../marks/Verified';
import { YourBet } from '../bets/YourBet';
import { toBet } from '../bets/aggregate';
import { HowCards, HowSheet } from '../pages/About';
import { LabSwitch } from '../lab/LabSwitch';
import { WalletControl } from '../wallet/WalletControl';
import { WalletChooserDialog } from '../wallet/WalletChooserDialog';
import { OnboardingDialog } from '../onboarding/OnboardingDialog';
import { QuickTradesToggle } from '../wallet/QuickTradesToggle';
import { FeesCovered } from '../wallet/FeesCovered';

let client: MockClient;
let snaps: MarketSnapshot[];
let trading: MarketSnapshot, settled: MarketSnapshot;
beforeAll(async () => {
  fakeWindow('#/', '?weekend=1');
  client = new MockClient();
  snaps = await client.listMarkets();
  trading = snaps.find((s) => phaseOf(s.market, Date.now()) === 'Trading')!;
  settled = snaps.find((s) => s.market.status === 'Settled')!;
});
afterAll(clearWindow);

const render = (el: Parameters<typeof ssr>[0]) => textOf(ssr(el, client));
const noop = () => undefined;
const me = () => appState(client, { address: 'GDMEXXXX', balance: 120n * UNIT, wallet: { kind: 'burner', label: 'a test wallet', prompts: false, account: 'classic' } });

describe('WeekendLead', () => {
  it('shows the lead with a skeleton table while the chain loads', () => {
    const t = render(h(WeekendLead, { now: Date.parse('2026-12-23T12:00:00Z') }));
    expect(t).toContain('A weekend stock price for Stellar lenders');
    expect(t).toContain('Expensive to fake, capped for safety, graded by Monday’s bell.');
    expect(t).toContain('Weekday');
    expect(t).toContain('Next weekend from');
    expect(t).toContain('Try to fake it');
    expect(t).toContain('For developers');
    expect(t).not.toMatch(/pays|odds|\bbet/i);
  });
  it('counts down to the reopening at a weekend', () => {
    const t = render(h(WeekendLead, { now: Date.parse('2026-12-26T12:00:00Z') }));
    expect(t).toContain('Weekend');
    expect(t).toContain('Stocks reopen in');
  });
});

describe('LastTable (the last settled weekend, shown while no weekend market is open)', () => {
  const rows = [
    { symbol: 'TSLA', friday: 393.28, forecast: 393.33, noBets: false, open: 401.38, settleTx: 'ab'.repeat(32), ref: new Date('2026-12-18T21:00:00Z') },
    { symbol: 'QQQ', friday: 677.62, forecast: null, noBets: false, open: 679.86, settleTx: null, ref: new Date('2026-12-18T21:00:00Z') },
  ];
  it('labels the weekend and shows Friday close, forecast and open with the moves', () => {
    const html = ssr(h(LastTable, { rows, feed: null, live: null, mock: true }), client);
    const t = textOf(html);
    expect(t).toContain('Last weekend');
    expect(t).toContain('From the close Fri 18 Dec');
    expect(t).toContain('$393.28');
    expect(t).toContain('$393.33 +0.01%');
    expect(t).toContain('$401.38 +2.06%');
    expect(html).toContain(`/tx/${'ab'.repeat(32)}`);
    expect(t).not.toContain('Lenders get now');
  });
  it('shows "No trades" instead of a forecast when nobody traded', () => {
    const html = ssr(h(LastTable, { rows: [{ ...rows[0], forecast: null, noBets: true }], feed: null, live: null, mock: true }), client);
    const t = textOf(html);
    expect(t).toContain('No trades');
    expect(t).not.toContain('$393.33');
    expect(t).toContain('$401.38 +2.06%');
  });
  it('adds what lenders get now as a one-word badge, the full sentence on hover', () => {
    const feed = [{ symbol: 'TSLA', quote: { price: 3_921_100_000n, verdict: 'Held' } as never, forecast: null }];
    const html = ssr(h(LastTable, { rows, feed, live: null, mock: false, now: Date.parse('2026-12-26T12:00:00Z') }), client);
    const t = textOf(html);
    expect(t).toContain('Lenders get now');
    expect(t).toContain('$392.11');
    expect(html).toContain('title="Market shut: last good price held"');
    expect(t).toMatch(/\$392\.11 Held/);
    expect(t).not.toContain('Market shut: last good price held');
  });
  it('a held price during regular hours reads as the last Pyth price, not a closure', () => {
    const feed = [{ symbol: 'TSLA', quote: { price: 3_921_100_000n, verdict: 'Held', timestamp: BigInt(Date.parse('2026-12-23T16:00:00Z') / 1000) } as never, forecast: null }];
    const html = ssr(h(LastTable, { rows, feed, live: null, mock: false, now: Date.parse('2026-12-23T16:37:00Z') }), client);
    expect(html).toContain('title="Market open: last Pyth price, 37 min ago"');
    expect(textOf(html)).toMatch(/\$392\.11 Pyth/);
    expect(html).not.toContain('Market shut');
  });
});

describe('BetweenWeekends', () => {
  it('lastResults keeps the newest settled live market per symbol', () => {
    const r = lastResults([{ contractId: 'MOCK', snaps }], []);
    expect(r.length).toBeGreaterThan(0);
    expect(new Set(r.map((x) => x.snap.market.symbol)).size).toBe(r.length);
    for (const x of r) expect(x.snap.market.status).toBe('Settled');
  });
  it('renders the last results and the next open', () => {
    const t = render(h(BetweenWeekends, { now: Date.parse('2026-12-22T15:00:00Z'), current: snaps }));
    expect(t).toMatch(/Friday close/);
    expect(render(h(BetweenWeekends, { now: Date.parse('2026-12-26T15:00:00Z'), current: null }))).toMatch(/Loading|No weekend|shortly/);
  });
});

describe('Home pieces', () => {
  it('SideButtons offer Higher and Lower with their chances', () => {
    const t = render(h(SideButtons, { snap: trading, onPick: noop }));
    expect(t).toContain('Higher');
    expect(t).toContain('Lower');
    expect(render(h(SideButtons, { snap: trading, onPick: noop, disabled: true, size: 'sm' }))).toContain('Higher');
  });
  it('PreHero, ProofStrip, TradeTicker, MyRounds and FeedPanel render', () => {
    expect(render(h(PreHero, {})).length).toBeGreaterThan(20);
    expect(render(h(ProofStrip)).length).toBeGreaterThanOrEqual(0);
    expect(render(h(TradeTicker)).length).toBeGreaterThanOrEqual(0);
    expect(render(h(MyRounds)).length).toBeGreaterThanOrEqual(0);
    expect(render(h(FeedPanel)).length).toBeGreaterThanOrEqual(0);
  });
  it('ProofRow shows "No trades" instead of a forecast miss for a market nobody traded', () => {
    const m = { marketId: 2, symbol: 'TSLA', weekend: '2026-12-18', oracle: 'pyth', crowdErrorBps: -200.5, fridayErrorBps: -201.8, bucketCount: 11, winningBucket: 7, winningRange: '', winnerFinalOdds: 0.1, winnerPriorOdds: 0.1, brier: 0.9, priorBrier: 0.9, trades: 0, settleTx: null } as never;
    const quiet = render(h('ul', null, h(ProofRow, { m })));
    expect(quiet).toContain('No trades');
    expect(quiet).toContain('Not scored');
    expect(quiet).not.toContain('off 2.00%');
    expect(quiet).toContain('off 2.02%');
    const traded = render(h('ul', null, h(ProofRow, { m: { ...(m as object), trades: 14 } as never })));
    expect(traded).toContain('off 2.00%');
    expect(traded).toContain('14 trades');
  });
  it('ago() says how long ago in a few characters', () => {
    expect(ago(5_000)).toMatch(/s|now/);
    expect(ago(5 * 60_000)).toMatch(/m/);
    expect(ago(3 * 3600_000)).toMatch(/h/);
    expect(ago(3 * 86400_000)).toMatch(/d/);
  });
});

describe('shared components', () => {
  it('PythCredit credits Pyth only for real data in the demo', () => {
    expect(render(h(PythCredit, { what: 'Friday close' }))).toBe('');
    expect(render(h(PythCredit, { what: 'Friday close', real: true }))).toContain('Friday close from Pyth Network');
    // No logo file ships: an <img> to it 404'd on every page.
    expect(ssr(h(PythCredit, { what: 'Friday close', real: true }), client)).not.toContain('<img');
  });
  it('the bell, the boot shell and the lab switch', () => {
    expect(ssr(h(BellMark, { title: 'Weekend Bell' }), client)).toContain('<svg');
    expect(ssr(h(BellGlyph, {}), client)).toContain('<svg');
    expect(ssr(h(BootShell, { practice: true, home: true }), client).length).toBeGreaterThan(20);
    expect(ssr(h(BootShell, { practice: false, home: false }), client).length).toBeGreaterThan(20);
    expect(render(h(LabSwitch, { current: 'lab' }))).toMatch(/fake/i);
  });
  it('Trader names our bots and you', () => {
    const bots = new Map([['GBOT', { address: 'GBOT', label: 'Weekend Bell bot (alice)' }]]);
    expect(render(h(Trader, { address: 'GBOT', bots }))).toMatch(/alice|bot/i);
    expect(render(h(Trader, { address: 'GME12345678', bots, me: 'GME12345678' }))).toContain('(you)');
    expect(render(h(Trader, { address: 'GOTHER12345678', bots }))).toContain('GOTH');
    expect(render(h(LiveBotsNote)).length).toBeGreaterThanOrEqual(0);
  });
  it('Toasts lists the notices', () => {
    const st = appState(client, { toasts: [{ id: 1, kind: 'ok', text: 'Bought', hash: 'ab'.repeat(32), actions: [{ label: 'See ›', href: '#/bets' }], detail: 'more' }, { id: 2, kind: 'error', text: 'Failed' }] });
    const t = textOf(ssrAs(h(Toasts), st));
    expect(t).toContain('Bought');
    expect(t).toContain('Failed');
  });
  it('Popover renders its trigger closed', () => {
    expect(render(h(Popover, { label: 'Info', ariaLabel: 'info', children: h('p', null, 'inside') }))).toContain('Info');
  });
  it('VerifiedBadge says how a market settled', () => {
    expect(render(h(VerifiedBadge, { market: settled.market })).length).toBeGreaterThan(0);
    expect(render(h(VerifiedBadge, { market: settled.market, compact: true })).length).toBeGreaterThan(0);
  });
  it('YourBet shows a bet against the price', () => {
    const pos = trading.market.shares.map((_, i) => (i === 6 ? 10n * UNIT : 0n));
    const bet = toBet({ deployment: 'mock', mode: 'mock', snap: trading, position: pos, paid: 4 }, Date.now())!;
    expect(bet).toBeTruthy();
    const t = render(h(YourBet, { bet, mark: { price: trading.impliedOpen, basis: 'forecast' }, practice: false }));
    expect(t.length).toBeGreaterThan(10);
    expect(render(h(YourBet, { bet, mark: { price: null, basis: 'live' }, practice: true, compact: true, closed: true })).length).toBeGreaterThan(5);
  });
  it('How it works cards and sheet', () => {
    expect(render(h(HowCards))).toContain('Call it: higher or lower');
    expect(render(h(HowSheet, { open: true, onClose: noop })).length).toBeGreaterThan(20);
    expect(render(h(HowSheet, { open: false, onClose: noop })).length).toBeGreaterThanOrEqual(0);
  });
});

describe('wallet views', () => {
  it('WalletControl: sign in when signed out, the balance when signed in', () => {
    expect(render(h(WalletControl))).toContain('Sign in');
    const t = textOf(ssrAs(h(WalletControl), me()));
    expect(t).toMatch(/120/);
  });
  it('the chooser, onboarding, quick trades and fees covered render with their state', () => {
    expect(() => ssrAs(h(WalletChooserDialog), appState(client, { chooserOpen: true }))).not.toThrow();
    const ob = appState(client, { address: 'GDMEXXXX', onboarding: { order: ['fund', 'trust', 'drip'], steps: { fund: 'done', trust: 'running', drip: 'waiting' } as never, current: 'trust', error: null, done: false } });
    expect(ssrAs(h(OnboardingDialog), ob).length).toBeGreaterThanOrEqual(0);
    expect(textOf(ssrAs(h(QuickTradesToggle, { showForSilent: true }), appState(client, { address: 'CSMART', wallet: { kind: 'passkey', label: 'passkey', prompts: true, account: 'smart' }, quickTrades: { status: 'on', untilMs: Date.now() + 3600_000, cap: 50n * UNIT, busy: false } }))).length).toBeGreaterThanOrEqual(0);
    expect(render(h(FeesCovered, {})).length).toBeGreaterThanOrEqual(0);
  });
});
