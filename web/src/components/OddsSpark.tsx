import { BellCurve } from './ui/BellCurve';

/**
 * The small bell-curve silhouette in a market row. Kept as a wrapper so existing callers work;
 * new code can use <BellCurve variant="mini"> directly. Without edges the ranges are drawn
 * evenly spaced around the reference price.
 */
export function OddsSpark({
  odds,
  winning,
  edgesBps,
  refPrice = 100,
  expected,
  label = 'The crowd’s odds across the price ranges',
}: {
  odds: number[];
  winning?: number;
  edgesBps?: number[];
  refPrice?: number;
  expected?: number | null;
  label?: string;
  /** Kept for old callers; the mini curve has a fixed size. */
  width?: number;
  height?: number;
}) {
  const n = odds.length;
  const edges = edgesBps && edgesBps.length === n - 1 ? edgesBps : Array.from({ length: n - 1 }, (_, k) => Math.round((k + 1 - n / 2) * 100));
  return <BellCurve variant="mini" odds={odds} edgesBps={edges} refPrice={refPrice} winning={winning ?? null} expected={edgesBps ? expected : null} label={label} />;
}
