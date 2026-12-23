import { describe, expect, it } from 'vitest';
import { practiceRoundAt } from './PreHero';

const at = (iso: string) => Date.parse(iso);

describe('practiceRoundAt', () => {
  it('names the round ending at the next :00 or :30 while bets are open', () => {
    expect(practiceRoundAt(at('2026-12-23T02:10:00Z'))).toEqual({ startsAt: at('2026-12-23T01:55:00Z'), closesAt: at('2026-12-23T02:25:00Z'), endsAt: at('2026-12-23T02:30:00Z') });
  });
  it('rolls to the next round once bets close', () => {
    expect(practiceRoundAt(at('2026-12-23T02:26:00Z')).endsAt).toBe(at('2026-12-23T03:00:00Z'));
    expect(practiceRoundAt(at('2026-12-23T02:25:00Z')).endsAt).toBe(at('2026-12-23T03:00:00Z'));
    expect(practiceRoundAt(at('2026-12-23T03:00:00Z')).endsAt).toBe(at('2026-12-23T03:30:00Z'));
  });
});
