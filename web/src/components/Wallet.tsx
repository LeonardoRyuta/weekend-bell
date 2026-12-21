import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state';
import { accountUrl, num, shortAddr, toUsdc } from '../lib/format';
import { privyEnabled } from '../wallet/privyStore';
import '../wallet/wallet.css';

export function WalletButton() {
  const { client, address, balance, wallet, connect, connecting, disconnect, setupAccount, run, refreshWallet } = useApp();
  const [copied, setCopied] = useState(false);
  if (!address) {
    return (
      <button className="btn btn-brass btn-small" onClick={() => void connect()} disabled={connecting}>
        {connecting ? 'Connecting…' : client.mode === 'mock' ? 'Connect demo wallet' : 'Sign in to trade'}
      </button>
    );
  }
  const noTrust = balance !== null && balance < 0n;
  const getUsdc = () =>
    client.mode === 'mock'
      ? client.faucet && void run('Get 1,000 test USDC', () => client.faucet!(address)).then(refreshWallet)
      : void setupAccount();

  return (
    <div className="wallet">
      <span className="wallet-bal" title="Test USDC balance">
        {balance === null ? '…' : noTrust ? 'Not set up' : `${num(toUsdc(balance))} tUSDC`}
      </span>
      <details className="wallet-menu">
        <summary className="btn btn-quiet btn-small" title={address}>
          {wallet?.kind === 'burner' && <span className="wallet-tag">TEST</span>}
          {client.mode === 'mock' ? 'demo wallet' : shortAddr(address)}
        </summary>
        <div className="wallet-pop" role="menu">
          <p className="wallet-who">
            {wallet?.kind === 'burner'
              ? 'Quick demo wallet. The key lives in this browser. TEST ONLY.'
              : wallet?.kind === 'privy'
                ? `Signed in: ${wallet.label.replace(/^your Privy wallet \((.*)\)$/, '$1')}`
                : wallet?.kind === 'extension'
                  ? `Connected with ${wallet.label}`
                  : 'Simulated wallet (mock mode)'}
          </p>
          <button className="btn btn-brass btn-small" onClick={getUsdc}>
            {noTrust ? 'Set up test account' : 'Get test USDC'}
          </button>
          {client.mode === 'testnet' && (
            <>
              <button
                className="btn btn-quiet btn-small"
                onClick={() => void navigator.clipboard.writeText(address).then(() => setCopied(true))}
              >
                {copied ? 'Address copied' : 'Copy address'}
              </button>
              <a className="btn btn-quiet btn-small" href={accountUrl(address)} target="_blank" rel="noreferrer">
                View on stellar.expert
              </a>
              <button className="btn btn-quiet btn-small" onClick={() => void disconnect()}>
                Sign out
              </button>
            </>
          )}
        </div>
      </details>
    </div>
  );
}

/** "How do you want to trade?" Shown by connect() on testnet. */
export function WalletChooser() {
  const { chooserOpen, closeChooser, connectWith, connecting, client } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (chooserOpen && !d.open) d.showModal();
    if (!chooserOpen && d.open) d.close();
  }, [chooserOpen]);
  if (client.mode !== 'testnet') return null;

  return (
    <dialog ref={ref} className="dialog chooser" onClose={closeChooser} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <h2>Start trading on testnet</h2>
      <p className="muted">
        Every option gets a free testnet account with 1,000 test USDC. Test tokens have no value. We set it all up for you.
      </p>
      <div className="chooser-options">
        {privyEnabled && (
          <button className="chooser-opt" disabled={connecting} onClick={() => void connectWith('privy')}>
            <strong>Continue with Google or email</strong>
            <span>No extension needed. Privy keeps a Stellar wallet for your account and signs for you.</span>
          </button>
        )}
        <button className="chooser-opt" disabled={connecting} onClick={() => void connectWith('burner')}>
          <strong>
            Quick demo wallet <span className="wallet-tag">TEST ONLY</span>
          </strong>
          <span>Zero sign-up. A throwaway key is created and kept in this browser. Do not reuse it.</span>
        </button>
        <button className="chooser-opt" disabled={connecting} onClick={() => void connectWith('extension')}>
          <strong>Use a Stellar wallet</strong>
          <span>Varial (formerly Freighter), xBull, Lobstr, Albedo, Rabet or Hana. Switch the wallet to Testnet first.</span>
        </button>
      </div>
      <div className="dialog-foot">
        <button className="btn btn-quiet" onClick={() => ref.current?.close()}>
          Cancel
        </button>
      </div>
    </dialog>
  );
}
