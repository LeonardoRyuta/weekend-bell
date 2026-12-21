// Turns whatever a write threw (contract error codes, RPC text, wallet refusals, the sponsor being
// busy) into one plain sentence, whether money moved, and whether trying again makes sense.
// Pure; tested in errors.test.ts.

import { ContractError } from '../lib/types';

export interface Explained {
  /** What happened, in one sentence. */
  text: string;
  /** "Nothing was charged." when we know no money moved; null when it may have. */
  charged: string | null;
  /** Trying the same thing again can work. */
  retry: boolean;
  /** The raw message, for a details disclosure. */
  raw: string;
}

const NOTHING = 'Nothing was charged.';

/** Contract error code → sentence (and whether retrying helps). */
const BY_CODE: Record<number, { text: string; retry: boolean }> = {
  1: { text: 'That market does not exist.', retry: false },
  2: { text: 'Trading has closed for this round.', retry: false },
  3: { text: 'The price moved while you were confirming. We re-checked it; try again at the new price.', retry: true },
  9: { text: 'This market has not settled yet. Collect after it does.', retry: false },
  10: { text: 'This market has already settled.', retry: false },
  11: { text: 'Too early: trading has not closed yet.', retry: false },
  12: { text: 'There is nothing to collect here. It may already be in your wallet.', retry: false },
  13: { text: 'That trade was not accepted. Pick a range and an amount again.', retry: false },
  14: { text: 'You are selling more than you hold. Refresh and try again.', retry: true },
  15: { text: 'The pool cannot take a trade that size right now. Try a smaller amount.', retry: false },
  16: { text: 'This market was not called off, so there is no refund.', retry: false },
};

export function explainError(e: unknown): Explained {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
  const code = e instanceof ContractError ? e.code : Number(/Error\(Contract, #(\d+)\)/.exec(raw)?.[1] ?? NaN);
  if (Number.isFinite(code) && BY_CODE[code]) return { ...BY_CODE[code], charged: NOTHING, raw };
  if (Number.isFinite(code)) return { text: 'The contract turned this down.', charged: NOTHING, retry: false, raw };

  const t = raw.toLowerCase();
  const has = (...xs: (string | RegExp)[]) => xs.some((x) => (typeof x === 'string' ? t.includes(x) : x.test(raw)));

  if (has('price moved', 'price kept moving', 'slippage'))
    return { text: 'The price moved while you were confirming. We re-checked it; try again at the new price.', charged: NOTHING, retry: true, raw };
  if (has('rejected by user', 'user rejected', 'user declined', 'denied', 'cancel', 'notallowederror', 'abort'))
    return { text: 'You cancelled it in your wallet.', charged: NOTHING, retry: true, raw };
  if (has('not enough test usdc', 'balance is not sufficient', 'insufficient'))
    return { text: 'Not enough test USDC in this account. Get more from the account menu.', charged: NOTHING, retry: false, raw };
  if (has('no test usdc trustline', 'trustline'))
    return { text: 'This account is not set up for test USDC yet. Set it up from the account menu.', charged: NOTHING, retry: false, raw };
  if (has('no testnet xlm', 'friendbot'))
    return { text: 'This wallet has no test XLM for fees yet. Set it up from the account menu.', charged: NOTHING, retry: false, raw };
  if (has('fee sponsor is busy', 'sponsor'))
    return { text: 'The fee sponsor is busy. Try again in a minute.', charged: NOTHING, retry: true, raw };
  if (has('sign in again'))
    return { text: 'Your sign-in expired. Sign in again, then retry.', charged: NOTHING, retry: false, raw };
  if (has('timed out', 'timeout'))
    return { text: 'The network is slow to confirm. It may still go through: check your bets in a minute before retrying.', charged: null, retry: false, raw };
  if (has('failed on the ledger', 'failed on chain'))
    return { text: 'The network ran it and it failed.', charged: 'Only the network fee was spent.', retry: true, raw };
  if (has('failed to fetch', 'networkerror', 'network request failed', 'load failed'))
    return { text: 'Could not reach the network. Check your connection and try again.', charged: NOTHING, retry: true, raw };
  return { text: 'It did not go through.', charged: null, retry: true, raw };
}
