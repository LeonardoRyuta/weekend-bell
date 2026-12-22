import './wallet.css';
import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../state';
import { shortAddr, toUsdc, usd } from '../lib/format';
import { addressUrl } from '../lib/aa/explorer';
import { FeesCovered } from './FeesCovered';
import { QuickTradesToggle } from './QuickTradesToggle';
import { WIcon } from './icons';

/** A small gradient dot from the address, so the account button looks like a wallet's. */
function Blob({ address, size = 20 }: { address: string; size?: number }) {
  let h = 0;
  for (const ch of address) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const a = h % 360;
  return <span className="wb-blob" style={{ width: size, height: size, background: `linear-gradient(135deg, hsl(${a} 80% 60%), hsl(${(a + 90) % 360} 75% 50%))` }} aria-hidden="true" />;
}

/**
 * The header's account control. Signed out: one "Sign in" button. Signed in: the balance (with
 * "+ Get test $" when it's empty) and an account button that opens a menu like a normal wallet's:
 * address with copy, balance, get test dollars, Quick trades, sign out. A disclosure, not an ARIA
 * menu: plain buttons and links, Tab moves through them, Escape or a click outside closes it.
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
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  if (!address) {
    return (
      <button className="btn btn-primary btn-sm" onClick={() => void connect()} disabled={connecting}>
        {connecting ? 'Signing in…' : 'Sign in'}
      </button>
    );
  }

  const notSetUp = balance !== null && balance < 0n;
  const bal = balance === null || notSetUp ? null : toUsdc(balance);
  const broke = notSetUp || (bal !== null && bal < 1);
  const testnet = client.mode === 'testnet';
  const getMoney = () => {
    setOpen(false);
    if (client.mode === 'mock') {
      if (client.faucet) void run('Get 1,000 test dollars', () => client.faucet!(address)).then(refreshWallet);
    } else void setupAccount();
  };
  const kind =
    client.mode === 'mock'
      ? 'Demo wallet'
      : wallet?.kind === 'burner'
        ? 'Test wallet'
        : wallet?.kind === 'passkey'
          ? 'Passkey account'
          : wallet?.kind === 'privy'
            ? 'Google or email'
            : (wallet?.label ?? 'Stellar wallet');

  return (
    <div className="wb" ref={root}>
      {broke ? (
        <button type="button" className="btn btn-sm btn-secondary wb-fund" onClick={getMoney}>
          + Get test $
        </button>
      ) : (
        <span className="wb-bal num" title="Test dollars in your account">
          {bal === null ? '…' : usd(bal)}
        </span>
      )}
      <button
        ref={button}
        type="button"
        className="btn btn-sm btn-secondary wb-acct"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Account ${shortAddr(address)}`}
        onClick={() => setOpen((o) => !o)}
      >
        <Blob address={address} />
        <span className="wb-addr">{shortAddr(address)}</span>
        <WIcon name="chevron" size={16} />
      </button>
      <div id={panelId} className="wb-menu" hidden={!open}>
        <div className="wb-head">
          <Blob address={address} size={36} />
          <div className="wb-who">
            <span className="wb-kind">{kind}</span>
            <span className="wb-line">
              <span className="mono" title={address}>
                {shortAddr(address)}
              </span>
              <button
                type="button"
                className="wb-icon-btn"
                aria-label={copied ? 'Address copied' : 'Copy address'}
                title={copied ? 'Copied' : 'Copy address'}
                onClick={() => void navigator.clipboard?.writeText(address).then(() => setCopied(true))}
              >
                <WIcon name={copied ? 'check' : 'copy'} size={14} />
              </button>
              {testnet && (
                <a className="wb-icon-btn" href={addressUrl(address)} target="_blank" rel="noreferrer" aria-label="View on stellar.expert" title="View on stellar.expert">
                  <WIcon name="external" size={14} />
                </a>
              )}
            </span>
          </div>
        </div>
        <div className="wb-balance">
          <span className="wb-balance-num num">{bal === null ? (notSetUp ? 'Not set up' : '…') : usd(bal)}</span>
          <span className="muted small">Test dollars</span>
        </div>
        <ul className="wb-list">
          <li>
            <button type="button" className="wb-row" onClick={getMoney}>
              <WIcon name="coins" size={18} />
              {notSetUp ? 'Set up account' : 'Get test dollars'}
            </button>
          </li>
          {testnet && (
            <li>
              <button
                type="button"
                className="wb-row"
                onClick={() => {
                  setOpen(false);
                  void disconnect();
                }}
              >
                <WIcon name="logout" size={18} />
                Sign out
              </button>
            </li>
          )}
        </ul>
        <QuickTradesToggle />
        <FeesCovered className="wb-fees" />
      </div>
    </div>
  );
}
