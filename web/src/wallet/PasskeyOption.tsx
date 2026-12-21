import './aa.css';
import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { passkeysSupported } from '../lib/aa/passkey';
import { smartAccountsOf } from './smart';

/**
 * Chooser option: "Use a passkey". Creates a passkey and a Weekend Bell account (one Face ID /
 * fingerprint prompt), or signs in with an existing one. Renders nothing when the browser has no
 * WebAuthn or smart accounts are off. Meant for the wallet chooser, after "Continue with Google or email".
 */
export function PasskeyOption({ className = 'chooser-opt' }: { className?: string }) {
  const { connectWith, connecting, client } = useApp();
  const [ok, setOk] = useState(false);
  useEffect(() => setOk(passkeysSupported() && !!smartAccountsOf(client)), [client]);
  if (!ok) return null;
  return (
    <div className="aa-passkey">
      <button className={className} disabled={connecting} onClick={() => void connectWith('passkey', { passkey: 'create' })}>
        <strong>Use a passkey</strong>
        <span>Face ID, fingerprint or your device PIN. No account, no extension, no seed phrase.</span>
      </button>
      <button className="aa-link" disabled={connecting} onClick={() => void connectWith('passkey', { passkey: 'signin' })}>
        I already have a Weekend Bell passkey
      </button>
    </div>
  );
}
