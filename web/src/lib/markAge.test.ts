import { describe, expect, it } from 'vitest';
import { markAge } from './markAge';

const H = 3600_000;

describe('weekend mark age', () => {
  it('reads as a short age', () => {
    expect(markAge(1000, 1000).text).toBe('just now');
    expect(markAge(0, 12 * 60_000).text).toBe('12 min ago');
    expect(markAge(0, 3 * H + 5).text).toBe('3 h ago');
    expect(markAge(0, 72 * H).text).toBe('3 d ago');
    expect(markAge(10 * H, 0).text).toBe('just now');
  });

  it('is stale past 24 hours, as lenders like Blend would treat it', () => {
    expect(markAge(0, 24 * H).stale).toBe(false);
    expect(markAge(0, 24 * H + 1).stale).toBe(true);
  });
});
