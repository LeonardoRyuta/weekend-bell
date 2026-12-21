// stellar.expert links that work for both kinds of address: smart accounts are contracts (C…),
// classic accounts are accounts (G…).
import { StrKey } from '@stellar/stellar-sdk';

export const EXPERT_TESTNET = 'https://stellar.expert/explorer/testnet';

export function addressUrl(address: string, base = EXPERT_TESTNET): string {
  return StrKey.isValidContract(address) ? `${base}/contract/${address}` : `${base}/account/${address}`;
}
