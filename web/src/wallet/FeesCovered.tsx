import './wallet.css';
import { useApp } from '../state';

/**
 * One quiet line: who pays the network fee. Shown under the trade button, in the wallet menu and in
 * the account-setup dialog. Renders nothing when fees are not sponsored (mock mode, AA off).
 */
export function FeesCovered({ className = '' }: { className?: string }) {
  const { feesCovered, wallet } = useApp();
  if (!feesCovered) return null;
  const classic = wallet?.account === 'classic' && wallet.kind === 'extension';
  return (
    <p className={`aa-fees ${className}`.trim()}>
      Network fees are covered (testnet, by{' '}
      <a href="https://docs.openzeppelin.com/relayer/plugins/channels" target="_blank" rel="noreferrer">
        OpenZeppelin Channels
      </a>
      ){classic ? ' when the sponsor is up; otherwise your wallet pays a fraction of a test XLM.' : '.'}
    </p>
  );
}
