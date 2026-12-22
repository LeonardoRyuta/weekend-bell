import './wallet.css';
import { useApp } from '../state';

/**
 * One quiet line: network fees are covered (testnet, sponsored through OpenZeppelin Channels).
 * Renders nothing when fees are not sponsored (mock mode, smart accounts off).
 */
export function FeesCovered({ className = '' }: { className?: string }) {
  const { feesCovered, wallet } = useApp();
  if (!feesCovered) return null;
  const classic = wallet?.account === 'classic' && wallet.kind === 'extension';
  return (
    <p className={`aa-fees ${className}`.trim()}>
      Network fees covered by{' '}
      <a href="https://docs.openzeppelin.com/relayer/plugins/channels" target="_blank" rel="noreferrer">
        OpenZeppelin Channels
      </a>
      .{classic ? ' If the sponsor is down, your wallet pays a tiny test fee.' : ''}
    </p>
  );
}
