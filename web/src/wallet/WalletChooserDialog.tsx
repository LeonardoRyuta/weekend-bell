import './wallet.css';
import { useEffect, useId, useRef } from 'react';
import { useApp } from '../state';
import { privyEnabled } from './privyStore';
import { PasskeyOption } from './PasskeyOption';
import { smartAccountsOf } from './smart';
import { passkeysSupported } from '../lib/aa/passkey';
import { GoogleMark, WIcon } from './icons';

/**
 * "Sign in": a 440px native modal <dialog> with one row per way in (Google or email, Passkey,
 * Test wallet, Stellar wallet). Named by its title, focus stays inside (showModal), Escape and a
 * click on the backdrop close it, except while a sign-in is running. Opened by connect() on testnet.
 */
export function WalletChooserDialog() {
  const { chooserOpen, closeChooser, connectWith, connecting, client } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (chooserOpen && !d.open) d.showModal();
    if (!chooserOpen && d.open) d.close();
  }, [chooserOpen]);
  if (client.mode !== 'testnet') return null;
  const passkeyOk = !!smartAccountsOf(client) && passkeysSupported();

  return (
    <dialog
      ref={ref}
      className="modal wl"
      aria-labelledby={titleId}
      aria-busy={connecting}
      onCancel={(e) => connecting && e.preventDefault()}
      onClose={closeChooser}
      onClick={(e) => e.target === ref.current && !connecting && ref.current?.close()}
    >
      <div className="modal-head">
        <h2 id={titleId} className="modal-title">
          {connecting ? 'Signing in…' : 'Sign in'}
        </h2>
        <button type="button" className="modal-close" aria-label="Close" disabled={connecting} onClick={() => ref.current?.close()}>
          <WIcon name="x" size={18} />
        </button>
      </div>
      <ul className="wl-list">
        {privyEnabled && (
          <li>
            <button className="list-row wl-row" disabled={connecting} onClick={() => void connectWith('privy')}>
              <span className="wl-icon wl-icon-plain">
                <GoogleMark />
              </span>
              <span className="wl-text">
                <span className="wl-title">Google or email</span>
                <span className="wl-sub">Nothing to install, works on any device</span>
              </span>
            </button>
          </li>
        )}
        {passkeyOk && (
          <li>
            <PasskeyOption />
          </li>
        )}
        <li>
          <button className="list-row wl-row" disabled={connecting} onClick={() => void connectWith('burner')}>
            <span className="wl-icon">
              <WIcon name="zap" />
            </span>
            <span className="wl-text">
              <span className="wl-title">Test wallet</span>
              <span className="wl-sub">No sign-up, kept in this browser</span>
            </span>
            <span className="pill pill-brand">Fastest</span>
          </button>
        </li>
        <li>
          <button className="list-row wl-row" disabled={connecting} onClick={() => void connectWith('extension')}>
            <span className="wl-icon">
              <WIcon name="wallet" />
            </span>
            <span className="wl-text">
              <span className="wl-title">Stellar wallet</span>
              <span className="wl-sub">Varial (Freighter), xBull, Lobstr and more</span>
            </span>
          </button>
        </li>
      </ul>
      <p className="wl-foot">Testnet only. You get 1,000 test dollars, worth nothing.</p>
    </dialog>
  );
}
