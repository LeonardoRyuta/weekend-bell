// Every user-facing sentence that changes with the kind of market lives here: one table per mode.
// Voice: a dry floor reporter. Short sentences, concrete times and dollars, sentence case, no
// exclamation marks, no "A · B · C" meta strings, and none of LMSR / bps / bucket / oracle /
// revert / trustline / sign in the primary UI.
//
//   practice  rolling sandbox rounds (made-up prices, a test key settles them)
//   live      a real weekend market, settled on Pyth's signed Monday 09:30 price
//   replay    a past weekend reopened on the live deployment (the answer is already known)
//   mock      ?mock=1: everything simulated in this browser
//
// Pure data and string functions; tested in copy.test.ts.

import type { Market, WeekendBellClient } from '../lib/types';
import { oracleKind } from '../lib/oracle';
import { isRolling } from '../lib/rolling';
import { isReplay } from '../lib/format';
import { knownName } from '../lib/symbols';

export type CopyMode = 'practice' | 'live' | 'replay' | 'mock';
/** Page-level mode (replay is a per-market variant of live). */
export type SiteMode = 'practice' | 'live' | 'mock';

/** Words the range presets use. */
export interface PresetWords {
  higher: string;
  lower: string;
  /** "Monday opens" / "it settles" */
  event: string;
  /** "Friday’s close" / "the start price" */
  ref: string;
}

export interface Copy {
  mode: CopyMode;
  /** "round" or "market". */
  noun: string;
  /** Label for the reference price. */
  refLabel: string;
  /** Reference price inside a sentence: "Friday’s close" / "the start price". */
  refName: string;
  /** Label for the final price. */
  settledLabel: string;
  /** "opens" / "settles" (for "if it ___ in your range"). */
  verb: string;
  /** "opened" / "settled". */
  verbPast: string;
  presets: PresetWords;
  /** Heading over the range picker. */
  pickQuestion: (name: string) => string;
  /** The market page's question. `when` is already formatted. */
  question: (name: string, when: string) => string;
  /** The same question once the market has settled, in the past tense. */
  questionPast: (name: string, when: string) => string;
  /** Ticket row label. */
  ifInRange: string;
  /** One line under the ticket: how the result is decided. */
  howSettled: (when: string) => string;
  /** The single quiet disclosure line for a screen in this mode. */
  disclosure: string;
  /** Column head for price ranges. */
  rangeHead: string;
  /** The market's forecast price, named. */
  markLabel: string;
  /** Plain explanation of that number (title attribute / details). */
  markHint: string;
  /** Once the price time has passed but the result is not on-chain yet. */
  priceTakenAt: (t: string) => string;
  /** Tag on the winning range. */
  wonHere: string;
}

const PRACTICE_PRESETS: PresetWords = { higher: 'Higher than start', lower: 'Lower than start', event: 'it settles', ref: 'the start price' };
const WEEKEND_PRESETS: PresetWords = { higher: 'Higher than Friday', lower: 'Lower than Friday', event: 'Monday opens', ref: 'Friday’s close' };

export const COPY: Record<CopyMode, Copy> = {
  practice: {
    mode: 'practice',
    noun: 'round',
    refLabel: 'Start price',
    refName: 'the start price',
    settledLabel: 'Settled at',
    verb: 'settles',
    verbPast: 'settled',
    presets: PRACTICE_PRESETS,
    pickQuestion: (name) => `Where will ${name} be when the round ends?`,
    question: (name, when) => `Where will ${name} be at ${when}?`,
    questionPast: (name, when) => `Where did ${name} land at ${when}?`,
    ifInRange: 'If it ends in your range you get',
    howSettled: (when) => `Settles on Hyperliquid’s last one-minute price before ${when}, signed by our test key. Same contract and maths as the real markets.`,
    disclosure: 'Practice round: prices from Hyperliquid (24/7), not the official exchange. Free test money.',
    rangeHead: 'Price when the round ends',
    markLabel: 'Market forecast',
    markHint: 'Where the odds say the price will be: the odds-weighted middle of every range.',
    priceTakenAt: (t) => `Price taken at ${t}`,
    wonHere: 'Ended here',
  },
  live: {
    mode: 'live',
    noun: 'market',
    refLabel: 'Friday close',
    refName: 'Friday’s close',
    settledLabel: 'Monday open',
    verb: 'opens',
    verbPast: 'opened',
    presets: WEEKEND_PRESETS,
    pickQuestion: (name) => `Where will ${name} open?`,
    question: (name, when) => `Where will ${name} open on ${when}?`,
    questionPast: (name, when) => `Where did ${name} open on ${when}?`,
    ifInRange: 'If it opens in your range you get',
    howSettled: () => 'Settled on Pyth’s price at exactly 09:30:00.000 New York time. The contract checks it before paying anyone.',
    disclosure: 'Real stock prices from Pyth. Test money on Stellar testnet, with no value.',
    rangeHead: 'Monday open',
    markLabel: 'Market forecast',
    markHint: 'The market forecast for Monday’s open: the probability-weighted middle of every range. Lending apps on Stellar can read it.',
    priceTakenAt: (t) => `Bell rang ${t}`,
    wonHere: 'Opened here',
  },
  replay: {
    mode: 'replay',
    noun: 'market',
    refLabel: 'Friday close',
    refName: 'Friday’s close',
    settledLabel: 'Monday open',
    verb: 'opened',
    verbPast: 'opened',
    presets: WEEKEND_PRESETS,
    pickQuestion: (name) => `Where did ${name} open?`,
    question: (name, when) => `Replay: where did ${name} open on ${when}?`,
    questionPast: (name, when) => `Replay: where did ${name} open on ${when}?`,
    ifInRange: 'If it opened in your range you get',
    howSettled: () => 'A past weekend, reopened. It settles on Pyth’s archived 09:30:00.000 price, so the answer is already public.',
    disclosure: 'Replay of a past weekend. The open already happened, so this tests the mechanics, not your foresight.',
    rangeHead: 'Monday open',
    markLabel: 'Market forecast',
    markHint: 'The market forecast for the open: the probability-weighted middle of every range.',
    priceTakenAt: (t) => `Bell rang ${t}`,
    wonHere: 'Opened here',
  },
  mock: {
    mode: 'mock',
    noun: 'market',
    refLabel: 'Friday close',
    refName: 'Friday’s close',
    settledLabel: 'Monday open',
    verb: 'opens',
    verbPast: 'opened',
    presets: WEEKEND_PRESETS,
    pickQuestion: (name) => `Where will ${name} open?`,
    question: (name) => `Where will ${name} open after this simulated weekend?`,
    questionPast: (name) => `Where did ${name} open after this simulated weekend?`,
    ifInRange: 'If it opens in your range you get',
    howSettled: () => 'Simulated in your browser. Nothing is sent to Stellar.',
    disclosure: 'Offline demo: invented stocks and prices, simulated in this browser.',
    rangeHead: 'Monday open',
    markLabel: 'Market forecast',
    markHint: 'The market forecast for Monday’s open: the probability-weighted middle of every range.',
    priceTakenAt: (t) => `Bell rang ${t}`,
    wonHere: 'Opened here',
  },
};

type ClientLike = Pick<WeekendBellClient, 'mode' | 'deployments' | 'contractId'>;

/** The page-level mode for this client. */
export function siteMode(client: ClientLike): SiteMode {
  if (client.mode === 'mock') return 'mock';
  return oracleKind(client as WeekendBellClient) === 'pyth' ? 'live' : 'practice';
}

/** The copy mode for one market on this client. */
export function marketMode(client: ClientLike, m?: Market | null): CopyMode {
  const site = siteMode(client);
  if (site === 'live' && m && !isRolling(client.deployments) && isReplay(m)) return 'replay';
  return site;
}

export const copyFor = (mode: CopyMode): Copy => COPY[mode];

/**
 * Symbols read as names: TSLA is "Tesla", US100 "Nasdaq 100", US500 "S&P 500"; made-up symbols
 * SYNTH_A / DEMO-B read "Stock A" / "Stock B". Other tickers (QQQ, VOO) are unchanged.
 */
export function displayName(symbol: string): string {
  const synth = /^(?:SYNTH|DEMO)[_-]?([A-Z0-9]+)$/i.exec(symbol);
  if (synth) return `Stock ${synth[1].toUpperCase()}`;
  return knownName(symbol) ?? symbol;
}

/** What goes in the avatar circle: "TSLA", "100" for US100, or "A" for practice stock A. */
export function tickerOf(symbol: string): string {
  const synth = /^(?:SYNTH|DEMO)[_-]?([A-Z0-9]+)$/i.exec(symbol);
  const t = (synth ? synth[1] : symbol).toUpperCase();
  return /^US\d{3}$/.test(t) ? t.slice(2) : t;
}

/** True for made-up practice/demo symbols (show a "Practice" pill beside them). */
export const isPracticeSymbol = (symbol: string) => /^(?:SYNTH|DEMO)[_-]?[A-Z0-9]+$/i.test(symbol);

/** True when displayName renamed the symbol, so the raw symbol should be shown small beside it. */
export const hasFriendlyName = (symbol: string) => displayName(symbol) !== symbol;

/** The full-width mode line under the header, and where its switch goes. */
export const MODE_LINE: Record<SiteMode, { line: string; short: string; other: 'main' | 'sandbox' | null; otherLabel: string | null }> = {
  practice: {
    line: 'Practice: Hyperliquid prices (24/7) and free test money. A new round every 30 min.',
    short: 'Practice: Hyperliquid prices, test money.',
    other: 'main',
    otherLabel: 'Switch to live',
  },
  live: {
    line: 'Live mode: real stock prices from Pyth, traded with test money.',
    short: 'Live prices, test money.',
    other: 'sandbox',
    otherLabel: 'Switch to practice',
  },
  mock: {
    line: 'Offline demo: made-up prices, simulated in this browser.',
    short: 'Offline demo, made-up prices.',
    other: null,
    otherLabel: null,
  },
};

/** Words that must not appear in primary UI copy (the tests check the tables against it). */
export const JARGON = [/\bLMSR\b/i, /\bbps\b/i, /\bbuckets?\b/i, /\boracle\b/i, /\breverts?\b/i, /\btrustline\b/i, /\bsign(ed|s|ing)? (it|the|with)\b/i];

/** Every string a copy table produces with sample arguments (for the jargon test). */
export function sampleStrings(c: Copy): string[] {
  return Object.values(c).flatMap((v) => {
    if (typeof v === 'string') return [v];
    if (typeof v === 'function') return [(v as (a: string, b: string) => string)('Tesla', '21:30')];
    if (v && typeof v === 'object') return Object.values(v as Record<string, string>);
    return [];
  });
}
