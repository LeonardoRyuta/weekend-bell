// Age of the weekend mark's lastprice timestamp (the last trade time). Lenders such as Blend
// reject oracle prices older than about 24 hours, so the panel flags marks past that age.

export const STALE_AFTER_MS = 24 * 3600 * 1000;

/** "just now", "12 min ago", "3 h ago", "2 d ago"; stale once older than 24 hours. */
export function markAge(tsMs: number, nowMs: number): { text: string; stale: boolean } {
  const age = Math.max(0, nowMs - tsMs);
  const min = Math.floor(age / 60_000);
  const text = min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} d ago`;
  return { text, stale: age > STALE_AFTER_MS };
}
