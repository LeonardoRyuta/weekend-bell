import { useMemo } from 'react';
import { useApp } from '../state';
import { TESTNET_LOG_URL, botDirectory, botKind, botName } from '../lib/bots';
import { accountUrl, shortAddr } from '../lib/format';
import type { BotInfo } from '../lib/types';

/** Our labelled bots on the deployment the app is using. */
export function useBots(): Map<string, BotInfo> {
  const { client } = useApp();
  return useMemo(() => botDirectory(client.deployments), [client]);
}

/** An address, with "our test bot, strategy" when it is one of ours. */
export function Trader({ address, bots, me }: { address: string; bots: Map<string, BotInfo>; me?: string | null }) {
  const bot = bots.get(address);
  return (
    <span className="trader">
      <a href={accountUrl(address)} target="_blank" rel="noreferrer" className="mono">
        {shortAddr(address)}
      </a>
      {me && address === me && <span className="label label-you"> (you)</span>}
      {bot && (
        <span className="label label-bot" title={`${bot.label ?? 'Weekend Bell test bot'}${bot.strategy ? `: ${bot.strategy}` : ''}`}>
          {' '}our test bot, {botKind(bot).toLowerCase()}
        </span>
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
      Some trades here come from our own labelled test bots ({names.join(' and ')}). Every one is listed in the{' '}
      <a href={TESTNET_LOG_URL} target="_blank" rel="noreferrer">
        testnet log
      </a>
      .
    </p>
  );
}
