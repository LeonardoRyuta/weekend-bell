import './wallet.css';
import { useEffect, useId, useRef } from 'react';
import { useApp } from '../state';
import { privyEnabled } from './privyStore';
import { PasskeyOption } from './PasskeyOption';
import { smartAccountsOf } from './smart';
import { passkeysSupported } from '../lib/aa/passkey';

/**
 * "Sign in to trade". Opened by connect() on testnet. A native modal <dialog>: named by its title,
 * focus stays inside (showModal), Escape and a click on the backdrop close it, except while a
 * sign-in is running. Options use the spec's ul.choice-list > li > button.choice pattern.
 * Drop-in replacement for WalletChooser in components/Wallet.tsx; adds the passkey option.
 */
export function WalletChooserDialog() {
  const { chooserOpen, closeChooser, connectWith, connecting, client } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (chooserOpen && !d.open) d.showModal();
    if (!chooserOpen && d.open) d.close();
  }, [chooserOpen]);
  if (client.mode !== 'testnet') return null;
  const smart = !!smartAccountsOf(client);
  const passkeyOk = smart && passkeysSupported();

  return (
    <dialog
      ref={ref}
      className="dialog chooser"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => connecting && e.preventDefault()}
      onClose={closeChooser}
      onClick={(e) => e.target === ref.current && !connecting && ref.current?.close()}
    >
      <h2 id={titleId} className="dialog-title">
        Sign in to trade
      </h2>
      <p id={descId} className="dialog-dek">
        This runs on Stellar's test network. You get 1,000 test dollars to bet with, and they are worth nothing.
        {smart ? ' Network fees are covered, so you need no crypto to start.' : ''}
      </p>
      <ul className="choice-list">
        <li>
          <button className="choice is-recommended" disabled={connecting} onClick={() => void connectWith('burner')}>
            <span className="choice-title">
              Try it with a test wallet <span className="choice-note">Fastest</span>
            </span>
            <span className="choice-body">No sign-up. The key stays in this browser, so clearing your browser data removes it.</span>
          </button>
        </li>
        {privyEnabled && (
          <li>
            <button className="choice" disabled={connecting} onClick={() => void connectWith('privy')}>
              <span className="choice-title">Continue with Google or email</span>
              <span className="choice-body">Nothing to install. Your sign-in holds the key to your account, on any device.</span>
            </button>
          </li>
        )}
        {passkeyOk && (
          <li>
            <PasskeyOption />
          </li>
        )}
        <li>
          <button className="choice" disabled={connecting} onClick={() => void connectWith('extension')}>
            <span className="choice-title">Use a Stellar wallet</span>
            <span className="choice-body">Varial (formerly Freighter), xBull, Lobstr, Albedo, Rabet or Hana, switched to the test network.</span>
          </button>
        </li>
      </ul>
      <div className="dialog-foot">
        <button className="btn btn-calm" disabled={connecting} onClick={() => ref.current?.close()}>
          {connecting ? 'Signing in…' : 'Cancel'}
        </button>
      </div>
    </dialog>
  );
}
