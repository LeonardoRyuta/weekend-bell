import './wallet.css';
import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { passkeysSupported } from '../lib/aa/passkey';
import { smartAccountsOf } from './smart';

/**
 * Sign-in choice "Use a passkey": creates a passkey and a Weekend Bell account (one Face ID /
 * fingerprint prompt), plus a text button to sign in with an existing one. Put it inside an <li> of
 * `ul.choice-list` (spec §4 "Dialog and choices"). Renders nothing when the browser has no WebAuthn or
 * smart accounts are off. `className` sets the main button's class (default `choice`).
 */
export function PasskeyOption({ className = 'choice' }: { className?: string }) {
  const { connectWith, connecting, client } = useApp();
  const [ok, setOk] = useState(false);
  useEffect(() => setOk(passkeysSupported() && !!smartAccountsOf(client)), [client]);
  if (!ok) return null;
  return (
    <>
      <button className={className} disabled={connecting} onClick={() => void connectWith('passkey', { passkey: 'create' })}>
        <span className="choice-title">Use a passkey</span>
        <span className="choice-body">Face ID, fingerprint or your device PIN. Nothing to install and no recovery phrase.</span>
      </button>
      <button className="aa-passkey-again" disabled={connecting} onClick={() => void connectWith('passkey', { passkey: 'signin' })}>
        I already have a Weekend Bell passkey
      </button>
    </>
  );
}
