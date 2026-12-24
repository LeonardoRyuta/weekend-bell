// #/verify: every headline claim, read now from Stellar testnet in this browser. The same list and checks
// as `npm run judge` (web/src/lib/proofs.ts). Read-only: Horizon and Soroban RPC, never Pyth.
import '../styles/verify.css';
import { useEffect, useState } from 'react';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import { PROOFS, allProofTxs, judgeProof, type Judged } from '../lib/proofs';
import { loadFacts, proofState, type Evidence } from '../lib/proofsChain';
import { verifyView, type RowStatus, type VerifyRow } from '../lib/verifyView';
import evidenceJson from '../../../deployments/proofs-evidence.json';

const evidence = evidenceJson as Evidence;
const REPO = 'https://github.com/LeonardoRyuta/weekend-bell';

function useProofs() {
  const [results, setResults] = useState<Map<string, Judged> | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let alive = true;
    (async () => {
      const facts = await loadFacts(allProofTxs(), evidence);
      const out = new Map<string, Judged>();
      await Promise.all(
        PROOFS.map(async (p) => {
          const { values, error: e } = await proofState(p);
          out.set(p.id, judgeProof(p, facts, values, e));
          if (alive) setResults(new Map(out));
        }),
      );
    })().catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);
  return { results, error };
}

function Mark({ status }: { status: RowStatus }) {
  if (status === 'pending') return <span className="vf-mark vf-pending" role="img" aria-label="Checking" />;
  if (status === 'off')
    return (
      <span className="vf-mark vf-off" role="img" aria-label="Simulation only">
        <Icon name="info" size={16} />
      </span>
    );
  return (
    <span className={`vf-mark vf-${status}`} role="img" aria-label={status === 'ok' ? 'Confirmed' : 'Does not match'}>
      <Icon name={status === 'ok' ? 'check' : 'x'} size={16} />
    </span>
  );
}

function Row({ r }: { r: VerifyRow }) {
  return (
    <li className={`vf-row vf-row-${r.status}`}>
      <Mark status={r.status} />
      <div className="vf-claim">
        <span>{r.claim}</span>
        {r.status === 'off' ? (
          <span className="muted small">{r.note}</span>
        ) : (
          <span className="muted small">Expected {r.expected}</span>
        )}
      </div>
      <div className="vf-value num">
        {r.status === 'pending' ? <span className="skeleton" style={{ height: 16, width: 120 }} /> : r.status === 'off' ? r.expected : r.onChain}
      </div>
      <div className="vf-links">
        {r.links.map((l) => (
          <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
            {l.label} <Icon name="external" size={12} />
          </a>
        ))}
      </div>
    </li>
  );
}

export function VerifyPage() {
  const { results, error } = useProofs();
  const v = verifyView(results, PROOFS, error);
  return (
    <div className="page vf">
      <header className="page-head">
        <div>
          <h1 className="page-title">Verify it yourself</h1>
          <p className="page-sub">
            Each claim, read now from Stellar testnet in your browser. Same checks as <code>npm run judge</code>.
          </p>
        </div>
        <span className={`pill ${!v.done ? 'pill-muted' : v.failed ? 'pill-down' : 'pill-live'}`} role="status">
          {v.summary}
        </span>
      </header>

      {v.groups.map((g) => (
        <section key={g.title} className="card vf-group" aria-label={g.title}>
          <h2 className="section-title">{g.title}</h2>
          <ul className="vf-rows">
            {g.rows.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </ul>
          {g.pyth && <PythCredit what="Settled and graded on prices" real />}
        </section>
      ))}

      <p className="muted small vf-foot">
        Horizon no longer serves a transaction&rsquo;s events, so they were saved once from Soroban RPC; each is checked here against the
        hash in the transaction&rsquo;s own result. Settles are checked from the call, Pyth&rsquo;s verifier in its footprint and the market&rsquo;s
        state, without Pyth&rsquo;s prices. <a href={`${REPO}/blob/main/web/src/lib/proofs.ts`} target="_blank" rel="noreferrer">The checks</a>
      </p>
    </div>
  );
}
