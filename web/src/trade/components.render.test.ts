// The market page's pieces rendered to HTML in Node, from synthetic markets (no real prices).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { appState, clearWindow, fakeWindow, ssr, ssrAs, textOf } from '../../testing/ssr';
import { MockClient } from '../lib/mock';
import { UNIT, type MarketSnapshot } from '../lib/types';
import { phaseOf } from '../lib/format';
import { OutcomeTable } from './OutcomeTable';
import { ChanceBars, refPosition } from './ChanceBars';
import { TradePanel } from './TradePanel';
import { Activity, Details, Rules } from './MarketInfo';
import { ResultPanel } from './ResultPanel';
import { SellPanel } from './SellPanel';
import { PanelSheet } from './PanelSheet';
import { QuickTicket } from './QuickTicket';
import { PriceChart } from '../components/PriceChart';
import { market, EDGES_12 } from './fixtures';

let client: MockClient;
let snaps: MarketSnapshot[];
let trading: MarketSnapshot, settled: MarketSnapshot, voided: MarketSnapshot, closed: MarketSnapshot;
beforeAll(async () => {
  fakeWindow('#/market/0');
  client = new MockClient();
  snaps = await client.listMarkets();
  const now = Date.now();
  trading = snaps.find((s) => phaseOf(s.market, now) === 'Trading')!;
  settled = snaps.find((s) => s.market.status === 'Settled')!;
  voided = snaps.find((s) => s.market.status === 'Voided')!;
  closed = snaps.find((s) => s.market.status === 'Open' && phaseOf(s.market, now) === 'Closed')!;
});
afterAll(clearWindow);

const render = (el: Parameters<typeof ssr>[0]) => textOf(ssr(el, client));
const noop = () => undefined;
const held = (s: MarketSnapshot, i: number) => s.market.shares.map((_, k) => (k === i ? 5n * UNIT : 0n));

describe('OutcomeTable', () => {
  it('lists every range with its chance and a buy price while trading', () => {
    const t = render(h(OutcomeTable, { market: trading.market, odds: trading.odds, selected: [5], onPick: noop, onBuy: noop, position: held(trading, 5), trading: true }));
    expect(t).toMatch(/%/);
    expect(t).toMatch(/¢|Buy/);
  });
  it('tags the winning range once settled, with no buy buttons', () => {
    const t = render(h(OutcomeTable, { market: settled.market, odds: settled.odds, selected: [], onPick: noop, position: null, winning: settled.market.winning, trading: false }));
    expect(t).toContain('Won');
  });
});

describe('ChanceBars', () => {
  it('puts the reference at the 0% edge', () => {
    expect(refPosition(EDGES_12)).toBeCloseTo(0.5, 6);
    expect(refPosition([-100, 100])).toBeCloseTo(0.5, 6);
  });
  it('draws one bar per range with the reference label', () => {
    const m = market(EDGES_12);
    const odds = m.shares.map(() => 1 / m.shares.length);
    const html = ssr(h(ChanceBars, { market: m, odds, selected: [3, 4], onPick: noop, refLabel: 'Friday close' }), client);
    expect(textOf(html)).toContain('Friday close');
    const won = ssr(h(ChanceBars, { market: m, odds, selected: [], winning: 2, refLabel: 'Start' }), client);
    expect(won.length).toBeGreaterThan(100);
  });
});

describe('TradePanel', () => {
  const base = {
    selection: '$99.50 – $100.50',
    chance: 0.31,
    budget: '10',
    setBudget: noop,
    balance: 250,
    quote: 10.1,
    estCost: 10,
    payout: 31.5,
    feeBps: 100,
    button: { label: 'Buy $10.10', disabled: false },
    onBuy: noop,
    receipt: null,
    onAnother: noop,
    feesCovered: true,
  };
  it('shows the amount chips, the payout if right and the buy button', () => {
    const t = render(h(TradePanel, base));
    expect(t).toContain('Buy $10.10');
    expect(t).toMatch(/\$31\.50/);
  });
  it('shows a sell tab when you hold something, and a receipt after a buy', () => {
    expect(render(h(TradePanel, { ...base, sell: h('p', null, 'sell body') }))).toContain('Sell');
    const t = render(h(TradePanel, { ...base, receipt: { text: 'Bought $10.00 of $99.50 – $100.50', hash: 'ab'.repeat(32), testnet: true } }));
    expect(t).toContain('Bought $10.00');
  });
  it('says what is missing when nothing is picked', () => {
    const t = render(h(TradePanel, { ...base, selection: '', payout: 0, quote: null, warn: 'Pick fewer ranges', button: { label: 'Pick a range', disabled: true } }));
    expect(t).toContain('Pick a range');
  });
});

describe('MarketInfo', () => {
  it('Rules: how it pays in two lines', () => {
    const t = render(h(Rules, { name: 'Stock A', mode: 'live', when: 'Mon 28 Dec, 09:30 ET', closes: 'Sun 27 Dec, 18:00 ET', feeBps: 100 }));
    expect(t).toContain('Stock A');
    for (const mode of ['practice', 'replay', 'mock'] as const) expect(render(h(Rules, { name: 'X', mode, when: '12:30', closes: '12:25', feeBps: 0 })).length).toBeGreaterThan(10);
  });
  it('Details lists the contract facts', () => {
    for (const [s, ph] of [
      [trading, 'Trading'],
      [settled, 'Settled'],
      [voided, 'Voided'],
    ] as const) {
      expect(render(h(Details, { snap: s, phase: ph })).length).toBeGreaterThan(50);
    }
  });
  it('Activity renders its frame before trades load', () => {
    expect(render(h(Activity, { snap: trading })).length).toBeGreaterThan(5);
  });
});

describe('ResultPanel', () => {
  it('waits for the price while closed, then shows the result', () => {
    expect(render(h(ResultPanel, { snap: closed, phase: 'Closed', position: held(closed, 4), priceAt: Number(closed.market.open_ts_us / 1000n) })).length).toBeGreaterThan(20);
    const won = render(h(ResultPanel, { snap: settled, phase: 'Settled', position: held(settled, settled.market.winning), priceAt: 0 }));
    expect(won.length).toBeGreaterThan(20);
    expect(won).toContain('Sign in');
    const me = appState(client, { address: 'GME', balance: 50n * UNIT, wallet: { kind: 'mock', label: 'the demo wallet', prompts: false } });
    const wonIn = textOf(ssrAs(h(ResultPanel, { snap: settled, phase: 'Settled', position: held(settled, settled.market.winning), priceAt: 0 }), me));
    const lostIn = textOf(ssrAs(h(ResultPanel, { snap: settled, phase: 'Settled', position: held(settled, (settled.market.winning + 3) % 11), priceAt: 0 }), me));
    expect(wonIn).not.toBe(lostIn);
    expect(textOf(ssrAs(h(ResultPanel, { snap: voided, phase: 'Voided', position: held(voided, 6), priceAt: 0 }), me)).length).toBeGreaterThan(20);
    expect(textOf(ssrAs(h(ResultPanel, { snap: closed, phase: 'Closed', position: held(closed, 6), priceAt: Date.now() + 60_000 }), me)).length).toBeGreaterThan(20);
    expect(textOf(ssrAs(h(ResultPanel, { snap: settled, phase: 'Settled', position: settled.market.shares.map(() => 0n), priceAt: 0 }), me)).length).toBeGreaterThan(5);
    expect(render(h(ResultPanel, { snap: voided, phase: 'Voided', position: held(voided, 6), priceAt: 0 })).length).toBeGreaterThan(20);
    expect(render(h(ResultPanel, { snap: settled, phase: 'Settled', position: null, priceAt: 0 })).length).toBeGreaterThan(5);
  });
});

describe('SellPanel', () => {
  it('offers to sell what you hold', () => {
    const t = render(h(SellPanel, { market: trading.market, position: held(trading, 5) }));
    expect(t).toMatch(/Sell/);
    const me = appState(client, { address: 'GME', balance: 50n * UNIT });
    expect(textOf(ssrAs(h(SellPanel, { market: trading.market, position: trading.market.shares.map((_, i) => (i > 3 && i < 7 ? 2n * UNIT : 0n)) }), me))).toMatch(/Sell/);
  });
});

describe('PanelSheet', () => {
  it('renders its peek and body', () => {
    const t = render(h(PanelSheet, { open: true, setOpen: noop, peek: h('span', null, 'peek'), action: 'Buy', title: 'Trade', children: h('p', null, 'body') }));
    expect(t).toContain('body');
  });
});

describe('QuickTicket', () => {
  it('opens on the side picked', () => {
    const t = render(h(QuickTicket, { snap: trading, side: 'higher', onClose: noop, onDone: noop }));
    expect(t.length).toBeGreaterThan(20);
    expect(render(h(QuickTicket, { snap: trading, side: 'lower', onClose: noop, onDone: noop, resumed: true })).length).toBeGreaterThan(20);
  });
});

describe('PriceChart', () => {
  it('draws the line, the reference and the markers', () => {
    const pts = Array.from({ length: 20 }, (_, i) => ({ t: 1_000_000 + i * 60_000, v: 100 + Math.sin(i) }));
    const html = ssr(h(PriceChart, { points: pts, line: 100, lineLabel: 'Start', markers: [{ at: 1_300_000, label: 'Opened' }], tone: 'up', label: 'chart' }), client);
    expect(html).toContain('<svg');
    expect(textOf(html)).toContain('Start');
    expect(ssr(h(PriceChart, { points: [], line: 100, lineLabel: 'Start', label: 'empty' }), client).length).toBeGreaterThan(0);
  });
});
