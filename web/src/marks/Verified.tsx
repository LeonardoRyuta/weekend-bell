import { useCallback, useState } from 'react';
import { useApp } from '../state';
import { contractUrl, txUrl } from '../lib/format';
import { oracleKind } from '../lib/oracle';
import { Icon } from '../components/ui/Icon';
import type { Market } from '../lib/types';
import { Popover } from './Popover';
import { settledLate, verifiedWords } from './band';

/** "Verified on-chain" with a popover: what was checked, the settle tx (or the contract's history) and the verifier. */
export function VerifiedBadge({ market, compact = false }: { market: Market; compact?: boolean }) {
  const { client } = useApp();
  const kind = oracleKind(client);
  const late = settledLate(market);
  const w = verifiedWords(kind, late);
  const [hash, setHash] = useState<string | null | undefined>(undefined);
  const testnet = client.mode === 'testnet';
  const lookup = useCallback(() => {
    if (testnet) void client.settleTxHash(market.id).then(setHash, () => setHash(null));
  }, [client, market.id, testnet]);
  const verifier = client.deployments?.pythVerifier;

  return (
    <Popover
      className={`verified${compact ? ' verified-sm' : ''}`}
      panelClassName="verified-pop"
      align={compact ? 'start' : 'end'}
      ariaLabel="How this market was settled"
      onOpen={lookup}
      label={
        <>
          <Icon name="shieldCheck" size={compact ? 14 : 16} />
          {w.badge}
        </>
      }
    >
      <p className="pop-title">
        <Icon name="shieldCheck" size={16} />
        {w.badge}
      </p>
      <p className="muted">{w.body}</p>
      {testnet && (
        <p className="pop-links">
          {hash === undefined ? (
            <span className="muted">Finding the settle transaction…</span>
          ) : hash ? (
            <a href={txUrl(hash)} target="_blank" rel="noreferrer">
              Settle transaction <Icon name="external" size={12} />
            </a>
          ) : (
            <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer" title="The settle transaction is older than the RPC's event window. Its settle event is in the contract's history.">
              Contract history <Icon name="external" size={12} />
            </a>
          )}
          {verifier && (
            <a href={contractUrl(verifier)} target="_blank" rel="noreferrer">
              {kind === 'pyth' ? 'Pyth verifier' : 'Test verifier'} <Icon name="external" size={12} />
            </a>
          )}
        </p>
      )}
    </Popover>
  );
}
