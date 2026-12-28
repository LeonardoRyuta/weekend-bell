// The claims behind `npm run judge` and #/verify, checked offline: the snapshot decodes and every
// snapshot-based claim passes on it; a tampered snapshot, a missing or failed transaction, a settle
// without Pyth's verifier and a wrong grade all fail.
import { describe, expect, it } from 'vitest';
import evidenceJson from '../../../deployments/proofs-evidence.json';
import fixture from './proofs.fixture.json';
import { C, PROOFS, PROOF_TXS, WEEKEND1_OPEN_US, WEEKEND2_OPEN_US, allProofTxs, amount, evidenceTxs, judgeProof, tally, type Proof, type TxFacts } from './proofs';
import { decodeEvent, envelopeFacts, evidenceHash, factsLoader, judgeProgressively, successHash, txFacts, type Evidence, type HorizonTx } from './proofsChain';
import { verifyView } from './verifyView';
import { xdr } from '@stellar/stellar-sdk';

const evidence = evidenceJson as Evidence;
const horizon = fixture as unknown as Record<string, HorizonTx>;
const byId = (id: string) => PROOFS.find((p) => p.id === id) as Proof;

/** Facts straight from the snapshot, as if Horizon had confirmed each one. */
function snapshotFacts(): Map<string, TxFacts> {
  const m = new Map<string, TxFacts>();
  for (const [hash, ev] of Object.entries(evidence.txs)) {
    m.set(hash, {
      hash, found: true, successful: true, evidence: 'match', footprint: [],
      returnValue: undefined,
      events: ev.events.map((e) => decodeEvent(xdr.ContractEvent.fromXDR(e, 'base64'))),
    });
  }
  return m;
}

describe('amount', () => {
  it('formats 7-decimal amounts to cents with thousands separators', () => {
    expect(amount(102_590_000_000n)).toBe('10,259.00');
    expect(amount(9_000_000_075n)).toBe('900.00');
    expect(amount(1_125_508_810n)).toBe('112.55');
    expect(amount(1_092_727_000n)).toBe('109.27');
    expect(amount(-116_754_613n)).toBe('-11.68');
    expect(amount(0n)).toBe('0.00');
  });
});

describe('the snapshot', () => {
  it('holds every claim transaction except those whose events carry Pyth prices', () => {
    expect(Object.keys(evidence.txs).sort()).toEqual(evidenceTxs().sort());
    for (const h of [PROOF_TXS.settleTsla, PROOF_TXS.settleQqq, PROOF_TXS.settleVoo, PROOF_TXS.gradeTsla, PROOF_TXS.gradeQqq, PROOF_TXS.gradeVoo, PROOF_TXS.settle2Tsla, PROOF_TXS.settle2Qqq, PROOF_TXS.settle2Voo, PROOF_TXS.grade2Tsla, PROOF_TXS.grade2Qqq, PROOF_TXS.grade2Voo]) {
      expect(evidence.txs[h]).toBeUndefined();
      expect(allProofTxs()).toContain(h);
    }
  });

  it('hashes to the success hash in each fixture transaction result', async () => {
    for (const h of Object.keys(horizon).filter((k) => k.length === 64)) {
      expect(await evidenceHash(evidence.txs[h])).toBe(successHash(horizon[h].result_xdr));
    }
  });

  it('passes every snapshot-based claim (return values from the fixture where a claim needs one)', async () => {
    const facts = snapshotFacts();
    const atomic = await txFacts(PROOF_TXS.atomic, horizon[PROOF_TXS.atomic], evidence.txs[PROOF_TXS.atomic]);
    facts.set(PROOF_TXS.atomic, atomic);
    for (const p of PROOFS.filter((x) => x.meta !== false && !x.state && !x.notOnChain)) {
      const r = judgeProof(p, facts);
      expect([p.id, r.verdict, r.onChain]).toEqual([p.id, 'ok', r.onChain]);
    }
  });
});

describe('txFacts', () => {
  it('matches a real transaction: envelope call, events and return value', async () => {
    const f = await txFacts(PROOF_TXS.atomic, horizon[PROOF_TXS.atomic], evidence.txs[PROOF_TXS.atomic]);
    expect(f.evidence).toBe('match');
    expect(f.call?.fn).toBe('push');
    expect(f.events.some((e) => e.contract === C.atomicGuardV21 && e.topics[1] === 'mark')).toBe(true);
    expect(judgeProof(byId('atomic-v21'), new Map([[f.hash, f]])).onChain).toBe('$100.00; forecast mid-tx $106.00');
    expect(judgeProof(byId('atomic-fees'), new Map([[f.hash, f]])).verdict).toBe('ok');
  });

  it('rejects a snapshot that is not what the transaction emitted', async () => {
    const ev = evidence.txs[PROOF_TXS.atomic];
    const tampered = { ...ev, events: [...ev.events].reverse() };
    const f = await txFacts(PROOF_TXS.atomic, horizon[PROOF_TXS.atomic], tampered);
    expect(f.evidence).toBe('mismatch');
    expect(f.events).toEqual([]);
    const r = judgeProof(byId('atomic-v2'), new Map([[f.hash, f]]));
    expect(r.verdict).toBe('fail');
    expect(r.onChain).toMatch(/don't match its result hash/);
  });

  it('a snapshot from another transaction does not match either', async () => {
    const f = await txFacts(PROOF_TXS.closure103, horizon[PROOF_TXS.closure103], evidence.txs[PROOF_TXS.closureDiverged]);
    expect(f.evidence).toBe('mismatch');
  });

  it('reads the upgrade from the envelope and the snapshot', async () => {
    const f = await txFacts(PROOF_TXS.upgrade, horizon[PROOF_TXS.upgrade], evidence.txs[PROOF_TXS.upgrade]);
    expect(f.call).toMatchObject({ contract: C.guardV2, fn: 'upgrade' });
    expect(envelopeFacts(horizon[PROOF_TXS.upgrade].envelope_xdr).footprint).toContain(C.guardV2);
    expect(judgeProof(byId('upgrade'), new Map([[f.hash, f]])).verdict).toBe('ok');
  });

  it('not found and failed transactions fail', async () => {
    const missing = await txFacts(PROOF_TXS.closure103, undefined, evidence.txs[PROOF_TXS.closure103]);
    expect(judgeProof(byId('closure-103'), new Map([[missing.hash, missing]])).onChain).toMatch(/not found/);
    const failed = { ...(await txFacts(PROOF_TXS.closure103, horizon[PROOF_TXS.closure103], evidence.txs[PROOF_TXS.closure103])), successful: false };
    expect(judgeProof(byId('closure-103'), new Map([[failed.hash, failed]])).onChain).toMatch(/failed on chain/);
  });
});

describe('claims checked without Pyth data', () => {
  const settleFacts = (footprint: string[], marketId = 2): Map<string, TxFacts> =>
    new Map([[PROOF_TXS.settleTsla, { hash: PROOF_TXS.settleTsla, found: true, successful: true, evidence: 'missing', events: [], footprint, call: { contract: C.bellV2, fn: 'settle', args: [marketId, 'bytes'] } }]]);
  const market = { symbol: 'TSLA', status: ['Settled'], winning: 7 };

  it('a settle passes on the call, Pyth in the footprint and the market state', () => {
    const r = judgeProof(byId('settle-tsla'), settleFacts([C.bellV2, C.pythVerifier]), [market]);
    expect(r).toMatchObject({ verdict: 'ok', onChain: "TSLA Settled, range 7, Pyth's verifier called" });
  });
  it('fails without the verifier, on another market, or with another winning range', () => {
    expect(judgeProof(byId('settle-tsla'), settleFacts([C.bellV2]), [market]).verdict).toBe('fail');
    expect(judgeProof(byId('settle-tsla'), settleFacts([C.bellV2, C.pythVerifier], 3), [market]).verdict).toBe('fail');
    expect(judgeProof(byId('settle-tsla'), settleFacts([C.bellV2, C.pythVerifier]), [{ ...market, winning: 6 }]).verdict).toBe('fail');
    expect(judgeProof(byId('settle-tsla'), settleFacts([C.bellV2, C.pythVerifier]), [], 'contract instance not found').onChain).toBe('contract instance not found');
  });

  const gradeFacts = () =>
    new Map(
      [PROOF_TXS.gradeTsla, PROOF_TXS.gradeQqq, PROOF_TXS.gradeVoo].map((h, i) => [
        h,
        { hash: h, found: true, successful: true, evidence: 'missing' as const, events: [], footprint: [], call: { contract: C.grader, fn: 'grade', args: [C.bellV2, i + 2] } },
      ]),
    );
  const grades = ['TSLA', 'QQQ', 'VOO'].map((symbol) => ({ symbol, scored: false, open_ts_us: WEEKEND1_OPEN_US }));
  it('weekend 1: graded 3, scored 0, at the 09:30:00.000 open', () => {
    expect(judgeProof(byId('grader-w1'), gradeFacts(), grades)).toMatchObject({ verdict: 'ok', onChain: 'graded 3 (TSLA, QQQ, VOO), scored 0, open 09:30:00.000 ET' });
    expect(judgeProof(byId('grader-w1'), gradeFacts(), [grades[0], grades[1], { ...grades[2], scored: true }]).verdict).toBe('fail');
    expect(judgeProof(byId('grader-w1'), gradeFacts(), [grades[0], grades[1], { ...grades[2], open_ts_us: WEEKEND1_OPEN_US + 1n }]).verdict).toBe('fail');
  });

  it('weekend 2: scored 3, forecast closer on 3 of 3, at the 09:30:00.000 open, on bell v3', () => {
    const facts = new Map(
      [PROOF_TXS.grade2Tsla, PROOF_TXS.grade2Qqq, PROOF_TXS.grade2Voo].map((h, i) => [
        h,
        { hash: h, found: true, successful: true, evidence: 'missing' as const, events: [], footprint: [], call: { contract: C.grader, fn: 'grade', args: [C.bellV3, i + 2] } },
      ]),
    );
    const g2 = ['TSLA', 'QQQ', 'VOO'].map((symbol) => ({ symbol, scored: true, beat_close: true, open_ts_us: WEEKEND2_OPEN_US }));
    expect(judgeProof(byId('grader-w2'), facts, g2)).toMatchObject({ verdict: 'ok', onChain: 'scored 3 (TSLA, QQQ, VOO), closer on 3 of 3, open 09:30:00.000 ET' });
    expect(judgeProof(byId('grader-w2'), facts, [g2[0], g2[1], { ...g2[2], beat_close: false }]).verdict).toBe('fail');
    expect(judgeProof(byId('grader-w2'), facts, [g2[0], g2[1], { ...g2[2], open_ts_us: WEEKEND1_OPEN_US }]).verdict).toBe('fail');
    expect(judgeProof(byId('grader-w2'), gradeFacts(), g2).verdict).toBe('fail'); // v2 calls are not weekend 2
  });

  it('state-only claims: scorecard and the live guard code', () => {
    expect(judgeProof(byId('grader-now'), new Map(), [{ graded: 6, scored: 3 }]).verdict).toBe('ok');
    expect(judgeProof(byId('grader-now'), new Map(), [{ graded: 6, scored: 0 }]).verdict).toBe('fail');
    expect(judgeProof(byId('grader-now'), new Map(), [{ graded: 2 }]).verdict).toBe('fail');
    expect(judgeProof(byId('upgrade-now'), new Map(), ['6274006cb99be150' + '0'.repeat(48)]).verdict).toBe('ok');
    expect(judgeProof(byId('upgrade-now'), new Map(), ['a35ce13a0bf991d0' + '0'.repeat(48)]).verdict).toBe('fail');
  });

  it('simulation-only claims are reported as such, never as a pass', () => {
    const off = PROOFS.filter((p) => p.notOnChain);
    expect(off.map((p) => p.id)).toEqual(['blend-1205', 'pool-187']);
    for (const p of off) expect(judgeProof(p, new Map())).toMatchObject({ verdict: 'not on chain', onChain: 'simulation only' });
    expect(tally(off.map((p) => judgeProof(p, new Map())))).toEqual({ ok: 0, fail: 0, offChain: 2 });
  });
});

describe('verifyView', () => {
  it('starts with every claim pending, grouped as in the README', () => {
    const v = verifyView(null);
    expect(v.done).toBe(false);
    expect(v.summary).toBe(`Reading ${PROOFS.length - 2} claims from Stellar testnet…`);
    expect(v.groups.map((g) => g.title)[0]).toMatch(/^Closure staircase/);
    expect(v.groups.flatMap((g) => g.rows).every((r) => r.status === 'pending' && r.onChain === null)).toBe(true);
    expect(v.groups.filter((g) => g.pyth).map((g) => g.title)).toEqual(["Weekend 1 settled on Pyth's open", "Weekend 2 settled on Pyth's open (bell v3, 28 Dec)", 'The report card is a contract']);
  });

  it('shows results, links and the tally once everything is in', () => {
    const results = new Map(PROOFS.map((p) => [p.id, { proof: p, verdict: p.notOnChain ? ('not on chain' as const) : ('ok' as const), onChain: p.notOnChain ? 'simulation only' : p.expected }]));
    const v = verifyView(results);
    expect(v.done).toBe(true);
    expect(v.summary).toBe(`${PROOFS.length - 2} of ${PROOFS.length - 2} confirmed on chain; 2 shown only in a simulation`);
    const row = v.groups.flatMap((g) => g.rows).find((r) => r.id === 'blend-net');
    expect(row?.links.map((l) => l.label)).toEqual(['tx 1', 'tx 2']);
    expect(row?.links[0].href).toBe(`https://stellar.expert/explorer/testnet/tx/${PROOF_TXS.blendSell}`);
    expect(v.groups.flatMap((g) => g.rows).find((r) => r.id === 'pool-187')?.status).toBe('off');
  });

  it('says how many did not match, and when the network is down', () => {
    const results = new Map(PROOFS.map((p) => [p.id, { proof: p, verdict: p.id === 'closure-103' ? ('fail' as const) : ('ok' as const), onChain: 'x' }]));
    const v = verifyView(results);
    expect(v.failed).toBe(1);
    expect(v.summary).toMatch(/1 did not match/);
    expect(verifyView(null, PROOFS, 'Failed to fetch').summary).toBe('Could not reach Stellar testnet: Failed to fetch');
  });
});

describe('progressive loading (#/verify)', () => {
  const fakeFetch = (calls: string[]) =>
    (async (url: string | URL | Request) => {
      const h = String(url).split('/').pop() as string;
      calls.push(h);
      const rec = horizon[h];
      return new Response(rec ? JSON.stringify(rec) : '{}', { status: rec ? 200 : 404 });
    }) as typeof fetch;

  it('reports each claim as soon as its own transactions are in, fetching each transaction once', async () => {
    const calls: string[] = [];
    const proofs = ['closure-103', 'atomic-v2', 'atomic-v21', 'atomic-fees', 'upgrade', 'blend-1205'].map(byId);
    const seen: string[] = [];
    await judgeProgressively(proofs, evidence, (j) => seen.push(`${j.proof.id}:${j.verdict}`), { fetch: fakeFetch(calls) });
    expect(seen.sort()).toEqual(['atomic-fees:ok', 'atomic-v2:ok', 'atomic-v21:ok', 'blend-1205:not on chain', 'closure-103:ok', 'upgrade:ok'].sort());
    expect(calls.sort()).toEqual([PROOF_TXS.closure103, PROOF_TXS.atomic, PROOF_TXS.upgrade].sort());
  });

  it('a claim whose transaction is missing fails without holding up the others', async () => {
    const seen: string[] = [];
    await judgeProgressively([byId('closure-10609'), byId('closure-103')], evidence, (j) => seen.push(`${j.proof.id}:${j.verdict}`), { fetch: fakeFetch([]) });
    expect(seen.sort()).toEqual(['closure-103:ok', 'closure-10609:fail']);
  });

  it('stops reporting once the page is gone', async () => {
    const seen: string[] = [];
    await judgeProgressively([byId('closure-103')], evidence, (j) => seen.push(j.proof.id), { fetch: fakeFetch([]), isAlive: () => false });
    expect(seen).toEqual([]);
  });

  it('never runs more fetches at once than its limit, and starts them in the order asked', async () => {
    let open = 0;
    let peak = 0;
    const order: string[] = [];
    const slow = (async (url: string | URL | Request) => {
      order.push(String(url).split('/').pop() as string);
      open++;
      peak = Math.max(peak, open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    const get = factsLoader(evidence, { fetch: slow, concurrency: 2 });
    const hashes = ['a', 'b', 'c', 'd', 'e'].map((x) => x.repeat(64));
    await Promise.all(hashes.map(get));
    expect(peak).toBe(2);
    expect(order).toEqual(hashes);
  });

  it('the summary counts claims as they come in', () => {
    const p = byId('closure-103');
    const v = verifyView(new Map([[p.id, { proof: p, verdict: 'ok' as const, onChain: '$103.00, served' }]]));
    expect(v.summary).toBe(`Checked 1 of ${PROOFS.length}…`);
    expect(v.groups[0].rows.find((r) => r.id === 'closure-103')?.status).toBe('ok');
  });
});
