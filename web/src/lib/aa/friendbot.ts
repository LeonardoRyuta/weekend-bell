// Fallback only: when the fee sponsor is unavailable, a smart account's owner key (a G-account)
// pays fees itself, so it needs testnet XLM from Friendbot first.
import type { rpc } from '@stellar/stellar-sdk';

export async function friendbotAndWait(server: rpc.Server, address: string, fetchFn: typeof fetch = fetch, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<void> {
  const exists = () => server.getAccount(address).then(() => true, () => false);
  if (await exists()) return;
  const res = await fetchFn(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`);
  if (!res.ok && res.status !== 400) throw new Error(`Friendbot said ${res.status}. Try again in a minute.`);
  for (let i = 0; i < 15; i++) {
    if (await exists()) return;
    await sleep(1000);
  }
  throw new Error('Friendbot did not fund the fee account in time. Try again in a minute.');
}
