import { rpc } from '@stellar/stellar-sdk';
import type { WeekendBellClient } from '../lib/types';
import type { OnboardDeps } from './machine';
import { isSmart } from './machine';
import { appSigner } from '../lib/signer';
import type { SmartAccounts } from '../lib/aa/service';
import { friendbotAndWait } from '../lib/aa/friendbot';

/** The client's smart-account service, when it has one (testnet with account abstraction on). */
export function smartAccountsOf(client: WeekendBellClient): SmartAccounts | null {
  return (client as WeekendBellClient & { aa?: SmartAccounts | null }).aa ?? null;
}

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
  const aa = smartAccountsOf(client);
  return {
    accountExists: (a) =>
      isSmart(a)
        ? aa
          ? aa.isDeployed(a)
          : Promise.resolve(false)
        : server.getAccount(a).then(
            () => true,
            () => false,
          ),
    deploy: aa
      ? async () => {
          const owner = appSigner.smartOwner();
          if (!owner) throw new Error('Sign in again to create your account.');
          const payer = appSigner.feePayer();
          const r = await aa.ensureDeployed(owner, () =>
            payer
              ? {
                  address: payer.address,
                  sign: (x) => payer.signer.sign(x, d.networkPassphrase, payer.address),
                  ensureFunded: () => friendbotAndWait(server, payer.address),
                }
              : null,
          );
          return { hash: r.hash };
        }
      : undefined,
    friendbot: (a) => friendbotFund(a),
    hasTrustline: (a) => client.hasTrustline(a),
    addTrustline: (a) => client.addTrustline(a),
    balance: (a) => client.balance(a),
    drip: client.faucet ? (a) => client.faucet!(a) : undefined,
  };
}
