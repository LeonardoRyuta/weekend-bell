import { useMemo } from 'react';
import { useApp } from '../state';
import { TESTNET_LOG_URL, botDirectory, botName, botTag } from '../lib/bots';
import { accountUrl, shortAddr } from '../lib/format';
import type { BotInfo } from '../lib/types';

/** Our labelled bots on the deployment the app is using. */
export function useBots(): Map<string, BotInfo> {
  const { client } = useApp();
  return useMemo(() => botDirectory(client.deployments), [client]);
}

/** An address, with "bot · strategy (labelled test bot)" when it is one of ours. */
export function Trader({ address, bots, me }: { address: string; bots: Map<string, BotInfo>; me?: string | null }) {
  const bot = bots.get(address);
  return (
    <span className="trader">
      <a href={accountUrl(address)} target="_blank" rel="noreferrer" className="mono">
        {shortAddr(address)}
      </a>
      {me && address === me && <em className="chip">you</em>}
      {bot && (
        <em className="chip chip-bot" title={`${bot.label ?? 'Weekend Bell test bot'}${bot.strategy ? `: ${bot.strategy}` : ''}`}>
          {botTag(bot)}
        </em>
      )}
    </span>
  );
}

/** The honest note on live markets: some trades are ours. */
export function LiveBotsNote() {
  const bots = useBots();
  if (bots.size === 0) return null;
  const names = [...bots.values()].map((b) => botName(b) ?? shortAddr(b.address));
  return (
    <p className="bots-note small">
      Some trades on live testnet markets come from our labelled bots ({names.join(', ')}); see{' '}
      <a href={TESTNET_LOG_URL} target="_blank" rel="noreferrer">
        docs/TESTNET_LOG.md
      </a>
      .
    </p>
  );
}
