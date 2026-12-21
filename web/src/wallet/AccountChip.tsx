import './wallet.css';
import { useApp } from '../state';
import { addressUrl } from '../lib/aa/explorer';

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * Who you are trading as. For smart accounts: "Weekend Bell account", CABC…WXYZ, with a link to the
 * contract on stellar.expert; for classic wallets the G-address and an /account/ link.
 * Meant for the wallet menu (replaces the "View on stellar.expert" link there).
 */
export function AccountChip() {
  const { address, wallet, client } = useApp();
  if (!address || client.mode !== 'testnet') return null;
  const smart = wallet?.account === 'smart';
  const how =
    wallet?.kind === 'passkey'
      ? 'You approve with your passkey.'
      : wallet?.kind === 'privy'
        ? 'You approve with your Google or email sign-in.'
        : wallet?.kind === 'burner'
          ? 'A test wallet. Its key lives only in this browser.'
          : wallet
            ? `You approve in ${wallet.label}.`
            : '';
  return (
    <div className="aa-account">
      <span className="aa-account-name">{smart ? 'Weekend Bell account' : 'Stellar account'}</span>
      <a className="aa-account-addr mono" aria-label={`Account ${short(address)} on stellar.expert`} href={addressUrl(address)} target="_blank" rel="noreferrer" title={address}>
        {short(address)}
      </a>
      {how && <span className="aa-account-how">{how}</span>}
    </div>
  );
}
