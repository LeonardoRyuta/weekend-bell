import { rpc } from '@stellar/stellar-sdk';
import type { WeekendBellClient } from '../lib/types';
import type { OnboardDeps } from './machine';

export const FRIENDBOT_URL = 'https://friendbot.stellar.org';

export async function friendbotFund(address: string, fetchFn: typeof fetch = fetch): Promise<void> {
  const res = await fetchFn(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(address)}`);
  // 400 means "already funded", which is fine.
  if (!res.ok && res.status !== 400) throw new Error(`Friendbot said ${res.status}. Try again in a minute.`);
}

/** Wires the onboarding steps to a testnet client. */
export function clientDeps(client: WeekendBellClient): OnboardDeps {
  const d = client.deployments;
  if (!d) throw new Error('Onboarding needs a testnet deployment.');
  const server = new rpc.Server(d.rpcUrl, { allowHttp: d.rpcUrl.startsWith('http://') });
  return {
    accountExists: (a) =>
      server.getAccount(a).then(
        () => true,
        () => false,
      ),
    friendbot: (a) => friendbotFund(a),
    hasTrustline: (a) => client.hasTrustline(a),
    addTrustline: (a) => client.addTrustline(a),
    balance: (a) => client.balance(a),
    drip: client.faucet ? (a) => client.faucet!(a) : undefined,
  };
}
