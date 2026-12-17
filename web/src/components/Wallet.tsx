import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state';
import { accountUrl, num, shortAddr, toUsdc } from '../lib/format';

export function WalletButton() {
  const { client, address, balance, connect, connecting } = useApp();
  const [open, setOpen] = useState(false);
  if (!address) {
    return (
      <button className="btn btn-quiet" onClick={() => void connect()} disabled={connecting}>
        {connecting ? 'Connecting…' : client.mode === 'mock' ? 'Connect demo wallet' : 'Connect Freighter'}
      </button>
    );
  }
  return (
    <div className="wallet">
      <span className="wallet-bal" title="Test USDC balance">
        {balance === null ? '…' : balance < 0n ? 'No trustline' : `${num(toUsdc(balance))} tUSDC`}
      </span>
      <span className="wallet-addr" title={address}>
        {client.mode === 'mock' ? 'demo wallet' : shortAddr(address)}
      </span>
      <button className="btn btn-quiet btn-small" onClick={() => setOpen(true)}>
        Get test USDC
      </button>
      {open && <FaucetDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

function FaucetDialog({ onClose }: { onClose: () => void }) {
  const { client, address, balance, run, refreshWallet } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  const [funding, setFunding] = useState(false);
  const [xlmDone, setXlmDone] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  if (!address) return null;
  const hasTrust = balance !== null && balance >= 0n;
  const token = client.deployments?.token;
  const cmd = `cd keeper && npm run faucet -- ${address}`;

  const fundXlm = async () => {
    setFunding(true);
    try {
      const { friendbot } = await import('../lib/contract');
      await friendbot(address);
      setXlmDone(true);
    } finally {
      setFunding(false);
    }
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <h2>Get test USDC</h2>
      <p className="muted">
        Markets are paid in a test dollar token on Stellar testnet. It has no value. Three steps, each once per wallet.
      </p>
      <ol className="steps">
        <li>
          <div>
            <strong>Testnet XLM for fees.</strong> Friendbot sends 10,000 test XLM to a new account.
          </div>
          {client.mode === 'mock' ? (
            <span className="tick">Not needed in mock mode</span>
          ) : (
            <button className="btn btn-quiet btn-small" onClick={() => void fundXlm()} disabled={funding || xlmDone}>
              {xlmDone ? 'Funded' : funding ? 'Asking Friendbot…' : 'Fund with Friendbot'}
            </button>
          )}
        </li>
        <li>
          <div>
            <strong>Trust the test USDC asset.</strong>{' '}
            {token ? (
              <>
                Asset {token.code}, issued by{' '}
                <a href={accountUrl(token.issuer)} target="_blank" rel="noreferrer">
                  {shortAddr(token.issuer)}
                </a>
                . Freighter signs a one-line change-trust transaction.
              </>
            ) : (
              'A Stellar account must opt in to hold an asset.'
            )}
          </div>
          {hasTrust ? (
            <span className="tick">Trustline in place</span>
          ) : (
            <button
              className="btn btn-quiet btn-small"
              onClick={() => void run('Add trustline', () => client.addTrustline(address)).then(refreshWallet)}
            >
              Add trustline
            </button>
          )}
        </li>
        <li>
          <div>
            <strong>Receive 1,000 test USDC.</strong>{' '}
            {client.deployments?.faucet
              ? 'Freighter signs a claim from the faucet contract. It gives 1,000 once every 24 hours per wallet.'
              : client.faucet
                ? 'The faucet sends it straight to this wallet.'
                : 'The faucet runs from the keeper. Run this in the repo:'}
          </div>
          {client.faucet ? (
            <button
              className="btn btn-brass btn-small"
              disabled={!hasTrust && client.mode !== 'mock'}
              onClick={() => void run('Get 1,000 test USDC', () => client.faucet!(address)).then(refreshWallet)}
            >
              Send me 1,000
            </button>
          ) : (
            <div className="cmd">
              <code>{cmd}</code>
              <button
                className="btn btn-quiet btn-small"
                onClick={() => void navigator.clipboard.writeText(cmd).then(() => setCopied(true))}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </li>
      </ol>
      <div className="dialog-foot">
        <button className="btn btn-quiet" onClick={() => ref.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
