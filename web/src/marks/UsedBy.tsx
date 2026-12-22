import { useApp } from '../state';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import { contractUrl, txUrl, usd } from '../lib/format';
import { markAge } from '../lib/markAge';
import { markCall, markUsd, rawMark } from './band';
import { GUARD_READS, LENDER_BORROW_TX, ORACLE_DOC_URL, guardIdOf, guardReads } from './onchain';
import { useMark } from './useMark';

/** "This price feeds other apps": the SEP-40 call, its answer now, and who reads it. */
export function UsedBy({ symbol }: { symbol: string }) {
  const { client } = useApp();
  const view = useMark(symbol);
  const testnet = client.mode === 'testnet';
  const live = testnet && guardReads(client.contractId);
  const guard = guardIdOf(client.deployments);
  const answer =
    view === undefined
      ? '…'
      : view === null
        ? 'unavailable'
        : view.price === null
          ? 'None'
          : `${rawMark(view.price, view.decimals)}  (${usd(markUsd(view.price, view.decimals))})`;

  return (
    <section className="card mk-sec usedby" aria-labelledby="usedby-h">
      <h2 id="usedby-h" className="mk-sec-title">
        This price feeds other apps
      </h2>
      <p className="muted">
        Weekend Bell publishes this market&rsquo;s expected open as a SEP-40 price feed. The Weekend Guard oracle reads it, and a demo
        lender uses it to value loans over the weekend.
      </p>
      <pre className="code">
        <code>
          {markCall(symbol)}
          {'\n'}→ {answer}
          {view?.timestamp != null && view.timestamp > 0n ? `\n   updated ${markAge(Number(view.timestamp) * 1000, Date.now()).text}` : ''}
        </code>
      </pre>
      {!testnet && <p className="muted small">Offline demo: this answer is simulated in your browser. The links below are the real testnet contracts.</p>}
      {testnet && !live && (
        <p className="muted small">
          Practice markets publish to the sandbox contract in the same way. The Weekend Guard reads the live contract, so practice prices never reach a
          lender.
        </p>
      )}
      <p className="usedby-links">
        <a href={contractUrl(testnet ? client.contractId : GUARD_READS)} target="_blank" rel="noreferrer">
          {testnet && !live ? 'Sandbox contract' : 'Price feed contract'} <Icon name="external" size={12} />
        </a>
        <a href={contractUrl(guard)} target="_blank" rel="noreferrer">
          Weekend Guard <Icon name="external" size={12} />
        </a>
        <a href={txUrl(LENDER_BORROW_TX)} target="_blank" rel="noreferrer">
          Demo loan (borrow tx) <Icon name="external" size={12} />
        </a>
        <a href={ORACLE_DOC_URL} target="_blank" rel="noreferrer">
          How it works <Icon name="external" size={12} />
        </a>
      </p>
      <PythCredit what="Prices" />
    </section>
  );
}
