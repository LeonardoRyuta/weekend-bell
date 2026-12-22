import './wallet.css';
import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { passkeysSupported } from '../lib/aa/passkey';
import { smartAccountsOf } from './smart';
import { WIcon } from './icons';

/**
 * Sign-in row "Passkey": creates a passkey and a Weekend Bell account (one Face ID / fingerprint
 * prompt), with a small link under it to sign in with an existing one. Renders nothing when the
 * browser has no WebAuthn or smart accounts are off. Put it inside an <li> of `.wl-list`.
 */
export function PasskeyOption() {
  const { connectWith, connecting, client } = useApp();
  const [ok, setOk] = useState(false);
  useEffect(() => setOk(passkeysSupported() && !!smartAccountsOf(client)), [client]);
  if (!ok) return null;
  return (
    <>
      <button className="list-row wl-row" disabled={connecting} onClick={() => void connectWith('passkey', { passkey: 'create' })}>
        <span className="wl-icon">
          <WIcon name="fingerprint" />
        </span>
        <span className="wl-text">
          <span className="wl-title">Passkey</span>
          <span className="wl-sub">Face ID, fingerprint or device PIN</span>
        </span>
      </button>
      <button className="btn-text wl-again" disabled={connecting} onClick={() => void connectWith('passkey', { passkey: 'signin' })}>
        I already have a passkey
      </button>
    </>
  );
}
