// What #/verify shows, from the claims (proofs.ts) and their results so far. Pure, so it is tested
// without a network or a DOM.
import { PROOFS, tally, txLink, type Judged, type Proof } from './proofs';

export type RowStatus = 'pending' | 'ok' | 'fail' | 'off';

export interface VerifyRow {
  id: string;
  claim: string;
  expected: string;
  /** What the chain says; null while loading. */
  onChain: string | null;
  status: RowStatus;
  /** stellar.expert links, the first one labelled "tx". */
  links: { label: string; href: string }[];
  note?: string;
}

export interface VerifyGroup {
  title: string;
  rows: VerifyRow[];
  /** The group shows data verified by Pyth (credit it). */
  pyth: boolean;
}

export interface VerifyView {
  groups: VerifyGroup[];
  summary: string;
  done: boolean;
  failed: number;
}

const PYTH_GROUPS = /Pyth/;

function linksOf(p: Proof): VerifyRow['links'] {
  return p.txs.map((h, i) => ({ label: p.txs.length > 1 ? `tx ${i + 1}` : 'tx', href: txLink(h) }));
}

export function verifyView(results: Map<string, Judged> | null, proofs: Proof[] = PROOFS, error?: string): VerifyView {
  const groups: VerifyGroup[] = [];
  for (const p of proofs) {
    let g = groups.find((x) => x.title === p.group);
    if (!g) groups.push((g = { title: p.group, rows: [], pyth: false }));
    if (PYTH_GROUPS.test(p.group) || PYTH_GROUPS.test(p.claim)) g.pyth = true;
    const r = results?.get(p.id);
    g.rows.push({
      id: p.id,
      claim: p.claim,
      expected: p.expected,
      onChain: r ? r.onChain : null,
      status: !r ? 'pending' : r.verdict === 'ok' ? 'ok' : r.verdict === 'fail' ? 'fail' : 'off',
      links: linksOf(p),
      note: p.notOnChain,
    });
  }
  const judged = results ? proofs.map((p) => results.get(p.id)).filter((x): x is Judged => !!x) : [];
  const done = judged.length === proofs.length;
  const t = tally(judged);
  const onChain = proofs.filter((p) => !p.notOnChain).length;
  let summary: string;
  if (error && !done) summary = `Could not reach Stellar testnet: ${error}`;
  else if (!done && judged.length) summary = `Checked ${judged.length} of ${proofs.length}…`;
  else if (!done) summary = `Reading ${onChain} claims from Stellar testnet…`;
  else if (t.fail) summary = `${t.ok} of ${onChain} confirmed on chain, ${t.fail} did not match`;
  else summary = `${t.ok} of ${onChain} confirmed on chain`;
  if (done && t.offChain) summary += `; ${t.offChain} shown only in a simulation`;
  return { groups, summary, done, failed: t.fail };
}
