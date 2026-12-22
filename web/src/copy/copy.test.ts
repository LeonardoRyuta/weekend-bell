import { describe, expect, it } from 'vitest';
import { COPY, JARGON, MODE_LINE, displayName, marketMode, sampleStrings, siteMode } from './index';
import { OFFICIAL_PYTH_VERIFIER } from '../lib/oracle';
import { market } from '../trade/fixtures';
import type { Deployments } from '../lib/types';

const dep = (over: Partial<Deployments>) => ({ contractId: 'C', mode: 'testnet' as const, deployments: { pythVerifier: OFFICIAL_PYTH_VERIFIER, ...over } as Deployments });

describe('copy tables', () => {
  it('every mode has every key', () => {
    const keys = Object.keys(COPY.live).sort();
    for (const c of Object.values(COPY)) expect(Object.keys(c).sort()).toEqual(keys);
  });

  it('no jargon in any table', () => {
    for (const c of Object.values(COPY)) {
      for (const s of sampleStrings(c)) for (const j of JARGON) expect(s, `${c.mode}: ${s}`).not.toMatch(j);
    }
    for (const l of Object.values(MODE_LINE)) for (const j of JARGON) for (const s of [l.line, l.short]) expect(s).not.toMatch(j);
  });

  it('no template tells: middle-dot meta strings, arrows, spaced em dashes, all caps', () => {
    for (const c of Object.values(COPY)) {
      for (const s of sampleStrings(c)) {
        expect(s).not.toMatch(/ · | → | — /);
        expect(s).not.toMatch(/\b[A-Z]{4,}\b/);
      }
    }
  });

  it('practice copy never talks about Monday or Friday', () => {
    for (const s of sampleStrings(COPY.practice)) expect(s).not.toMatch(/Monday|Friday|weekend/i);
  });

  it('picks the mode from the deployment and the market', () => {
    expect(siteMode({ mode: 'mock', contractId: 'MOCK' })).toBe('mock');
    expect(siteMode(dep({ oracle: 'synthetic' }))).toBe('practice');
    expect(siteMode(dep({}))).toBe('live');
    const replay = { ...market(), replay: true };
    expect(marketMode(dep({}), replay)).toBe('replay');
    expect(marketMode(dep({}), market())).toBe('live');
    expect(marketMode(dep({ oracle: 'synthetic', rolling: true }), replay)).toBe('practice');
  });

  it('friendly names for practice symbols, real tickers unchanged', () => {
    expect(displayName('SYNTH_A')).toBe('Stock A');
    expect(displayName('DEMO-B')).toBe('Stock B');
    expect(displayName('TSLA')).toBe('Tesla');
    expect(displayName('US100')).toBe('Nasdaq 100');
    expect(displayName('QQQ')).toBe('QQQ');
  });
});
