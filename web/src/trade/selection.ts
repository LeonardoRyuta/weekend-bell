// How clicks on the outcome table and the bars change the selected ranges. Pure; tested in
// selection.test.ts.
//
//   single  plain click: just this range
//   extend  shift-click (or drag): every range from the last one clicked to this one
//   toggle  the row's dot or ctrl/cmd-click: add or remove this range

import { cleanBuckets, spanBetween } from './span';

export type PickHow = 'single' | 'extend' | 'toggle';

export interface Selection {
  selected: number[];
  /** The range the next shift-click extends from. */
  anchor: number | null;
}

export function applyPick(s: Selection, i: number, how: PickHow, n: number): Selection {
  if (how === 'extend' && s.anchor !== null) return { selected: cleanBuckets(spanBetween(s.anchor, i), n), anchor: s.anchor };
  if (how === 'toggle') {
    if (s.selected.includes(i)) {
      if (s.selected.length === 1) return { selected: s.selected, anchor: i };
      return { selected: s.selected.filter((x) => x !== i), anchor: s.anchor === i ? null : s.anchor };
    }
    return { selected: cleanBuckets([...s.selected, i], n), anchor: i };
  }
  return { selected: [i], anchor: i };
}
