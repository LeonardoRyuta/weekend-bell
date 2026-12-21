import './wallet.css';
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
      <button className="btn btn-calm btn-sm" onClick={() => void connect()} disabled={connecting}>
        {connecting ? 'Signing in…' : client.mode === 'mock' ? 'Use demo wallet' : 'Sign in'}
      </button>
    );
  }

  const notSetUp = balance !== null && balance < 0n;
  // Bronze only when this is the thing to do next (nothing to bet with yet).
  const broke = balance !== null && balance >= 0n && toUsdc(balance) < 1;
  const getMoney = () => {
    setOpen(false);
    if (client.mode === 'mock') {
      if (client.faucet) void run('Get 1,000 test dollars', () => client.faucet!(address)).then(refreshWallet);
    } else void setupAccount();
  };
  const name = client.mode === 'mock' ? 'Demo wallet' : wallet?.kind === 'burner' ? 'Test wallet' : wallet?.account === 'smart' ? 'Your account' : short(address);

  return (
    <div className="wallet" ref={root}>
      <span className="wallet-bal" title="Test dollars (test USDC) in your account">
        {balance === null ? '…' : notSetUp ? 'Not set up' : `$${num(toUsdc(balance))}`}
      </span>
      <button
        ref={button}
        type="button"
        className="btn btn-calm btn-sm wallet-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {name}
      </button>
      <div id={panelId} className="wallet-pop" hidden={!open}>
        <p className="wallet-pop-bal">
          {balance === null ? 'Reading your balance…' : notSetUp ? 'Your account is not set up yet.' : <>You have <span className="fig">${num(toUsdc(balance))}</span> in test dollars.</>}
        </p>
        {client.mode === 'testnet' ? <AccountChip /> : <p className="wallet-who">A pretend wallet. Nothing here touches a network.</p>}
        <ul className="wallet-actions">
          <li>
            <button className={`btn btn-sm ${broke || notSetUp ? 'btn-act' : 'btn-calm'}`} onClick={getMoney}>
              {notSetUp ? 'Set up my account' : 'Get 1,000 test dollars'}
            </button>
          </li>
          {client.mode === 'testnet' && (
            <>
              <li>
                <button className="btn btn-calm btn-sm" onClick={() => void navigator.clipboard.writeText(address).then(() => setCopied(true))}>
                  {copied ? 'Address copied' : 'Copy address'}
                </button>
              </li>
              <li>
                <button
                  className="btn btn-calm btn-sm"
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
