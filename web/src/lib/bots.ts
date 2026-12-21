// Our own labelled test bots. Deployment files list them under "bots"; the app labels their
// addresses wherever trades or traders show up, so nobody mistakes them for outside users.
import type { BotInfo, Deployments } from './types';

export const TESTNET_LOG_URL = 'https://github.com/LeonardoRyuta/weekend-bell/blob/main/docs/TESTNET_LOG.md';

const isBot = (b: unknown): b is BotInfo => !!b && typeof (b as BotInfo).address === 'string' && (b as BotInfo).address.startsWith('G');

/** Bots listed in one or more deployment files, by address. */
export function botDirectory(...deps: (Partial<Deployments> | null | undefined)[]): Map<string, BotInfo> {
  const out = new Map<string, BotInfo>();
  for (const d of deps) {
    const list = Array.isArray(d?.bots) ? d.bots : [];
    for (const b of list) if (isBot(b) && !out.has(b.address)) out.set(b.address, b);
  }
  return out;
}

/** "noise trader", "Sunday-perp signal": the strategy's name, before any colon. */
export function botKind(b: BotInfo): string {
  const s = (b.strategy ?? '').split(':')[0].trim();
  return s || 'test trader';
}

/** "alice", "bot-1": the name in the label's brackets, if any. */
export function botName(b: BotInfo): string | null {
  const m = /\(([^)]+)\)\s*$/.exec(b.label ?? '');
  return m ? m[1] : null;
}

/** The short tag shown next to a bot's address: "bot · noise trader (labelled test bot)". */
export function botTag(b: BotInfo): string {
  return `bot · ${botKind(b)} (labelled test bot)`;
}

/** Who an address is, for lists of trades: a bot tag, "you", or null for an outside address. */
export function traderLabel(address: string, bots: Map<string, BotInfo>, me?: string | null): string | null {
  if (me && address === me) return 'you';
  const b = bots.get(address);
  return b ? botTag(b) : null;
}
