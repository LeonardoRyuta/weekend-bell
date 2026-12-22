import { describe, expect, it } from 'vitest';
import { applyPick } from './selection';

const n = 11;

describe('picking ranges', () => {
  it('a plain click picks one range and remembers it', () => {
    expect(applyPick({ selected: [2, 3], anchor: 2 }, 7, 'single', n)).toEqual({ selected: [7], anchor: 7 });
  });

  it('shift-click covers everything from the last click, either direction', () => {
    expect(applyPick({ selected: [4], anchor: 4 }, 7, 'extend', n)).toEqual({ selected: [4, 5, 6, 7], anchor: 4 });
    expect(applyPick({ selected: [4, 5, 6, 7], anchor: 4 }, 2, 'extend', n)).toEqual({ selected: [2, 3, 4], anchor: 4 });
    // Nothing to extend from: behaves like a plain click.
    expect(applyPick({ selected: [], anchor: null }, 3, 'extend', n)).toEqual({ selected: [3], anchor: 3 });
  });

  it('the dot adds and removes one range, but never empties the pick', () => {
    expect(applyPick({ selected: [5], anchor: 5 }, 8, 'toggle', n)).toEqual({ selected: [5, 8], anchor: 8 });
    expect(applyPick({ selected: [5, 8], anchor: 8 }, 8, 'toggle', n)).toEqual({ selected: [5], anchor: null });
    expect(applyPick({ selected: [5], anchor: 5 }, 5, 'toggle', n).selected).toEqual([5]);
  });

  it('ignores indices outside the market', () => {
    expect(applyPick({ selected: [9], anchor: 9 }, 14, 'extend', n).selected).toEqual([9, 10]);
  });
});
