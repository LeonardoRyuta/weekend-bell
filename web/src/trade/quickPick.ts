// The 3-tap first trade's memory: the pick survives a reload or a failed step (localStorage), a
// retry never buys twice (we compare the position with the one before the first attempt), and phone
// in-app browsers, which drop storage, get a warning. Pure; tested in quickPick.test.ts.

import type { Side } from './sides';

export interface SavedPick {
  contractId: string;
  marketId: number;
  side: Side;
  amount: number;
  /** Set once a buy was sent: the position (sum over the side's ranges, base units) before it. */
  sentWith?: { user: string; before: string; at: number };
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const KEY = 'weekend-bell.pick.v1';
const store = (): Store | null => (typeof window !== 'undefined' ? window.localStorage : null);

export function savePick(p: SavedPick, s: Store | null = store()): void {
  try {
    s?.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage full or blocked: the pick just won't survive a reload */
  }
}

export function loadPick(s: Store | null = store()): SavedPick | null {
  try {
    const v = JSON.parse(s?.getItem(KEY) ?? 'null') as SavedPick | null;
    if (!v || typeof v.contractId !== 'string' || !Number.isInteger(v.marketId) || (v.side !== 'higher' && v.side !== 'lower') || !(v.amount > 0)) return null;
    return v;
  } catch {
    return null;
  }
}

export function clearPick(s: Store | null = store()): void {
  s?.removeItem(KEY);
}

/** Held shares across the side's ranges (base units). */
export const heldOn = (position: bigint[] | null | undefined, buckets: number[]) => buckets.reduce((a, i) => a + (position?.[i] ?? 0n), 0n);

/**
 * True when a buy sent earlier already went through: the position on that side grew since `before`.
 * The retry then reports success instead of buying again.
 */
export function alreadyBought(saved: SavedPick | null, user: string, nowHeld: bigint): boolean {
  if (!saved?.sentWith || saved.sentWith.user !== user) return false;
  return nowHeld > BigInt(saved.sentWith.before);
}

/** Phone in-app browsers (X, Instagram, Facebook, Telegram, TikTok, LinkedIn, WeChat, Android webviews). */
export function isInAppBrowser(ua: string): boolean {
  return /FBAN|FBAV|FB_IAB|Instagram|Twitter|TwitterAndroid|Telegram|TikTok|musical_ly|BytedanceWebview|LinkedInApp|MicroMessenger|Snapchat|Line\/|; wv\)/i.test(ua);
}

/** Errors that mean the fee sponsor or the fee itself failed, not the trade. */
export function feeTrouble(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name;
  const failure = (e as { failure?: string } | null)?.failure;
  if (name === 'ChannelsError' && failure === 'unavailable') return true;
  const t = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return /insufficient ?fee|txinsufficientfee|fee (is )?too (high|low)|resource fee|fee sponsor|sponsor is busy|channels/.test(t);
}
