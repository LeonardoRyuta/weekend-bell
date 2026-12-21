import './aa.css';
import { useEffect, useId, useRef } from 'react';
import { useApp } from '../state';
import { privyEnabled } from './privyStore';
import { PasskeyOption } from './PasskeyOption';
import { smartAccountsOf } from './smart';

/**
 * "How do you want to sign in?" Opened by connect() on testnet. A native modal <dialog>: named by
 * its heading, focus stays inside, Escape and a click on the backdrop close it (not while a sign-in
 * is running). Drop-in replacement for WalletChooser in components/Wallet.tsx; adds the passkey option.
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
      <h2 id={titleId}>Sign in to trade</h2>
      <p id={descId} className="muted">
        This is Stellar testnet: you get 1,000 test dollars to bet with, and they are worth nothing.
        {smart ? ' Network fees are covered, so you never need crypto to start.' : ''}
      </p>
      <div className="chooser-options">
        {privyEnabled && (
          <button className="chooser-opt" disabled={connecting} onClick={() => void connectWith('privy')}>
            <strong>Continue with Google or email</strong>
            <span>Nothing to install. Your sign-in holds the key to your account.</span>
          </button>
        )}
        <PasskeyOption />
        <button className="chooser-opt" disabled={connecting} onClick={() => void connectWith('burner')}>
          <strong>
            Just try it <span className="wallet-tag">TEST</span>
          </strong>
          <span>No sign-up. A throwaway key lives in this browser; clear your data and it is gone.</span>
        </button>
        <button className="chooser-opt" disabled={connecting} onClick={() => void connectWith('extension')}>
          <strong>Use a Stellar wallet</strong>
          <span>Varial (formerly Freighter), xBull, Lobstr, Albedo, Rabet or Hana, switched to Testnet.</span>
        </button>
      </div>
      <div className="dialog-foot">
        <button className="btn btn-quiet" disabled={connecting} onClick={() => ref.current?.close()}>
          Cancel
        </button>
      </div>
    </dialog>
  );
}
