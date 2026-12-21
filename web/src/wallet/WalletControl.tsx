import './aa.css';
import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../state';
import { num, toUsdc } from '../lib/format';
import { AccountChip } from './AccountChip';
import { FeesCovered } from './FeesCovered';
import { QuickTradesToggle } from './QuickTradesToggle';

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * The top-bar wallet control: "Sign in to trade" when signed out; otherwise the balance and a
 * disclosure button that opens a small panel (account, get test dollars, copy address, Quick
 * trades, fees line, sign out). A disclosure, not an ARIA menu: plain buttons and links in a list,
 * Tab moves through them, Escape or a click outside closes it and returns focus to the button.
 * Drop-in replacement for WalletButton in components/Wallet.tsx.
 */
export function WalletControl() {
  const { client, address, balance, wallet, connect, connecting, disconnect, setupAccount, run, refreshWallet } = useApp();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  useEffect(() => setCopied(false), [open]);

  if (!address) {
    return (
      <button className="btn btn-brass btn-small" onClick={() => void connect()} disabled={connecting}>
        {connecting ? 'Signing in…' : client.mode === 'mock' ? 'Use the demo wallet' : 'Sign in to trade'}
      </button>
    );
  }

  const notSetUp = balance !== null && balance < 0n;
  const getMoney = () => {
    setOpen(false);
    if (client.mode === 'mock') {
      if (client.faucet) void run('Get 1,000 test dollars', () => client.faucet!(address)).then(refreshWallet);
    } else void setupAccount();
  };
  const name = client.mode === 'mock' ? 'Demo wallet' : wallet?.account === 'smart' ? 'Your account' : short(address);

  return (
    <div className="wallet" ref={root}>
      <span className="wallet-bal" title="Test dollars (test USDC) in your account">
        {balance === null ? '…' : notSetUp ? 'Not set up' : `$${num(toUsdc(balance))}`}
      </span>
      <button
        ref={button}
        type="button"
        className="btn btn-quiet btn-small wallet-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {wallet?.kind === 'burner' && <span className="wallet-tag">TEST</span>}
        {name}
      </button>
      <div id={panelId} className="wallet-pop" hidden={!open}>
        {client.mode === 'testnet' ? <AccountChip /> : <p className="wallet-who">Simulated wallet (mock mode). Nothing touches a network.</p>}
        <ul className="wallet-actions">
          <li>
            <button className="btn btn-brass btn-small" onClick={getMoney}>
              {notSetUp ? 'Set up my account' : 'Get 1,000 test dollars'}
            </button>
          </li>
          {client.mode === 'testnet' && (
            <>
              <li>
                <button className="btn btn-quiet btn-small" onClick={() => void navigator.clipboard.writeText(address).then(() => setCopied(true))}>
                  {copied ? 'Address copied' : 'Copy address'}
                </button>
              </li>
              <li>
                <button
                  className="btn btn-quiet btn-small"
                  onClick={() => {
                    setOpen(false);
                    void disconnect();
                  }}
                >
                  Sign out
                </button>
              </li>
            </>
          )}
        </ul>
        <QuickTradesToggle />
        <FeesCovered />
      </div>
    </div>
  );
}
