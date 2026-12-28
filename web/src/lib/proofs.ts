// The headline claims and the on-chain facts that prove them: one list, read by `npm run judge`
// (tools/judge.ts) and by the site's #/verify page. Pure: no network, no SDK. proofsChain.ts turns
// transactions into TxFacts; judgeProof() compares them with what each claim says.
//
// Every amount here has 7 decimals (test USDC and the guard's prices). Pyth-settled prices are not
// printed (Pyth's terms): the settle rows show the winning range and that Pyth's verifier was called.

/** One contract event, decoded: contract id (C…), topics and data as native values (bytes as hex). */
export interface ChainEvent {
  contract: string;
  topics: unknown[];
  data: unknown;
}

/** What a transaction did, as far as public data shows. */
export interface TxFacts {
  hash: string;
  /** Horizon has the transaction. */
  found: boolean;
  successful: boolean;
  createdAt?: string;
  /**
   * Horizon no longer serves transaction meta and Soroban RPC keeps 7 days, so return values and events
   * come from a snapshot taken from RPC (deployments/proofs-evidence.json). 'match': sha256 of that
   * snapshot equals the success hash in the transaction's own result on Horizon, so it is what ran.
   */
  evidence: 'match' | 'mismatch' | 'missing';
  returnValue?: unknown;
  events: ChainEvent[];
  /** The contract call in the envelope. */
  call?: { contract: string; fn: string; args: unknown[] };
  /** Contract ids in the transaction's footprint (read-only and read-write). */
  footprint: string[];
  error?: string;
}

/** A read of current contract state (simulation or ledger entry), done next to the transaction checks. */
export type ViewArg = { u32: number } | { address: string };
export type StateRead = { kind: 'view'; contract: string; method: string; args?: ViewArg[] } | { kind: 'wasm'; contract: string };

export type Verdict = 'ok' | 'fail' | 'not on chain';

export interface Outcome {
  verdict: Verdict;
  onChain: string;
}

export interface Proof {
  id: string;
  group: string;
  claim: string;
  expected: string;
  /** Transactions this claim rests on; the first is the one linked. Empty for state reads and simulation-only claims. */
  txs: string[];
  /** Live reads; the check gets their results in the same order. */
  state?: StateRead[];
  /**
   * false: this claim's events carry Pyth prices, which the repo does not store (Pyth's terms). It is
   * checked from the envelope (the call, Pyth's verifier in the footprint) and from contract state instead.
   */
  meta?: false;
  /** For a claim that was only ever shown in a simulation: why it can't be checked from public data, and how to see it. */
  notOnChain?: string;
  check?: (facts: TxFacts[], state: unknown[]) => Outcome;
}

export const EXPERT = 'https://stellar.expert/explorer/testnet';
export const txLink = (hash: string) => `${EXPERT}/tx/${hash}`;
export const contractLink = (id: string) => `${EXPERT}/contract/${id}`;

// Contracts the claims name (all testnet; ids from docs/TESTNET_LOG.md and deployments/).
export const C = {
  closureGuard: 'CBWX4G4F2YMKVELUTOEEKGK26ILY74BKUHNZSMHLEPXVCJBJYJI4XW7Y',
  closureRawLender: 'CBP3ZKNJS7FC5473DV4TLXQWMZJ2IOHRJBH3DWG7W2OTYPSVPGBBWCEB',
  closureGuardedLender: 'CDYF4JYOQ7AD7WRSLBVPLI3Q3SXEBMK2QXROOIMSM22KM6ZAFFI6FHZP',
  closureBell: 'CBMO4MXYE2LMPQGK3KAGWMNHXNUEAB6EZKDXBKT552GA7BIMQU4S4TZH',
  atomicBell: 'CBNMVIOZU7LWHZDKMBZOCJHQLPD23XMMMC746Q43XDA2M4ASWLHOMMUH',
  atomicGuardV2: 'CDJFEL7YW3ILFYMFN2ABVFUGSJVPX2F3YEFENESSHOH6VUM2PXH7YVLM',
  atomicGuardV21: 'CBUU5CKPBUVV7I6OCNBGE5VBEGM3OAXTCGVHQD3GVG6PFHP6LF64CCXP',
  blendRawPool: 'CDAQYRGREA4IWNK7A77CC2B7IIMSQXXEH3P3J7OUUZZ2ESGFPR4RZWEU',
  blendGuardedPool: 'CCJAYXPQAZZXOBQZOQOM4GYC5FTPQASR6PTXXARJ4RTAYPZHXXWIYIPK',
  blendDemoBell: 'CBIZWAMC4D4OR3M2CQ2EFBKY4YOSXYKBTNGCGKPAVYXAGOS6OI2ZVQ2J',
  blendDemoUsdc: 'CBPSLVVVAWUBN3WAP4YZJFOFNHKXLNYETVXP7DFXYSFRFY7Z4P6IV4NX',
  livePool: 'CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ',
  usdc: 'CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS',
  guardV2: 'CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5',
  bellV2: 'CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT',
  bellV3: 'CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D',
  pythVerifier: 'CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52',
  grader: 'CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH',
} as const;

export const WASM = {
  guardV2: 'a35ce13a0bf991d0',
  guardV21: '6274006cb99be150',
} as const;

/** Mon 21 Dec 2026 09:30:00.000 ET, in µs: the open weekend 1 settled on. */
export const WEEKEND1_OPEN_US = 1_797_863_400_000_000n;
/** Mon 28 Dec 2026 09:30:00.000 ET, in µs: the open weekend 2 settled on. */
export const WEEKEND2_OPEN_US = 1_798_468_200_000_000n;

// ---------- helpers (exported for tests) ----------

const UNIT = 10_000_000n;

/** 7-decimal integer → "10,259.00" (rounded to cents). */
export function amount(x: bigint): string {
  const neg = x < 0n;
  const cents = ((neg ? -x : x) * 100n + UNIT / 2n) / UNIT;
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${whole}.${(cents % 100n).toString().padStart(2, '0')}`;
}
export const dollars = (x: bigint) => `$${amount(x)}`;

export function big(v: unknown): bigint | undefined {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isInteger(v)) return BigInt(v);
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return BigInt(v);
  return undefined;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The first event from `contract` (any contract if undefined) whose leading topics equal `topics`. */
export function findEvent(f: TxFacts, contract: string | undefined, ...topics: unknown[]): ChainEvent | undefined {
  return f.events.find((e) => (contract === undefined || e.contract === contract) && topics.every((t, i) => e.topics[i] === t));
}

/** Field `k` of an event's map data, as bigint. */
export const dataBig = (e: ChainEvent | undefined, k: string) => (e ? big(rec(e.data)[k]) : undefined);
export const dataOf = (e: ChainEvent | undefined, k: string) => (e ? rec(e.data)[k] : undefined);

/** A SAC transfer event: topics ["transfer", from, to, asset], data = amount. */
export function transfer(f: TxFacts, token: string | undefined, from: string, to?: string): bigint | undefined {
  const e = f.events.find((x) => (token === undefined || x.contract === token) && x.topics[0] === 'transfer' && x.topics[1] === from && (to === undefined || x.topics[2] === to));
  return e ? big(e.data) : undefined;
}

const ok = (onChain: string): Outcome => ({ verdict: 'ok', onChain });
const fail = (onChain: string): Outcome => ({ verdict: 'fail', onChain });
const when = (cond: boolean, onChain: string) => (cond ? ok(onChain) : fail(onChain));

/** The guard's `mark` event from `guard`: price and whether it diverged. */
function guardMark(f: TxFacts, guard: string, want: bigint, diverged: boolean): Outcome {
  const e = findEvent(f, guard, 'guard', 'mark');
  const price = dataBig(e, 'price');
  const div = dataOf(e, 'diverged');
  if (price === undefined) return fail('no guard mark event');
  const shown = `${dollars(price)}${div === true ? ', diverged: not served' : ', served'}`;
  return when(price === want && div === diverged, shown);
}

/** A lender's `borrow` event: total debt. */
function lenderDebt(f: TxFacts, lender: string, want: bigint): Outcome {
  const e = findEvent(f, lender, 'lender', 'borrow');
  const debt = dataBig(e, 'debt');
  if (debt === undefined) return fail('no borrow event');
  // Debts carry a few stroops of rounding (900.0000075): compare at cents.
  return when(amount(debt) === amount(want), `debt ${amount(debt)} USDC at ${dollars(dataBig(e, 'price') ?? 0n)}`);
}

// ---------- the claims ----------

const T = {
  closurePush: '2376916196df2b62a668a2192160b45e41ca7f7b5f27be9b4411a62f8dce6095',
  closureRaw900: '00b5b742ba7f36c2ee3fc8720c58529b9f052c646b571c3f5e4c1c8d040f7eb6',
  closure103: '403deab829e28aa0fad873f50b927b3a29105f697e8566f3915e1705b4adc47d',
  closureLend772: '942c4e86eeade29f5d09ea414b24be7ea0ac9f4f5e646910cb2e0212ce5324e3',
  closure10609: '79c39a551b57cc6a644360034419340137cea8e7c7cdc49ea5272dcb83131082',
  closure10927: 'f18a6c6598592ecff3773d388f2fb41a18f414684b9312d53f20fa0186daf406',
  closureLend819: '44751351544cd6c5c561eac206bfda37e278ce66b75cc270d835937f2ebc6eb3',
  closureDiverged: '79acec84302b9a37620abb675b3f42de3d639a614775c8ba00cf716785665b8c',
  atomic: '75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df',
  blendPush: 'b9660b920118478154c93cfa3fffb0787337feb177b6ef9bb8bb76cc16976c27',
  blendRaw: '54498a034a6bf4a1b75f5b5daedcdc8745c21d52f8a9ebe58882ec9fcb2cf8a4',
  blendGuarded: '399cf9d632bb448ae36fd7d0beb8f84af8a0a9b94e1b04fe2327069761053ede',
  blendSell: 'b841a550f95095344dd2236b1761ff71248a0bab72734e8cd936e72859d55ed8',
  pool186: 'ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa',
  settleTsla: 'bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8',
  settleQqq: '9425fe45e3cc8680d93b2182ac148ec89fc68c92d55b8e8e1175ecd1166cf23d',
  settleVoo: 'adbfa757ce0cda84d7640842fbe93cfeecad84df43fd0df5d687420c66e8730f',
  gradeTsla: '11de9c2b171c1b19a5cac4387e45544d4b3f3038d158777628f3d528a1a63a4f',
  gradeQqq: 'f71eb68eae36ac00634fa6bbdc9f85ee6b1c8eac13653a65a6e856e81c3d5442',
  gradeVoo: '01d74bfce21201f94b4e531cdd7fe6e2b1fc105fd1ed26c446a11e9ec91782ba',
  settle2Tsla: '392e7b287fee44c246debefe30eff4cbb8f894f07311b9bc12d5c878bacdc36c',
  settle2Qqq: '11cc3f59fdf2360b9bd78c8de0280f995b292f520ce0cabf71ce4d33875863d1',
  settle2Voo: '661abfc7e7bd944edd72a99a66e09a2b6fcf7c781f53e4eb9e8e3bf97c5b87d9',
  grade2Tsla: 'ca63ceb434719b5ff95f6ff98b2521b51b835b3ffbcfdede59ac44087ee1f080',
  grade2Qqq: '68d8ba7c9724877be439dec1c0a2f0685826b1f887ba7b810275a38930365e87',
  grade2Voo: '536320b42c3b1662af54b36ad91a58a9d9e423feaf82378853221d578a79a27f',
  upgrade: '688cbdf29845cc32a944ff79d65aef1537140369414ef0a4d55a1ee20ce7ce28',
} as const;
export const PROOF_TXS = T;

/** A settle on bell v2 or v3, checked without Pyth's data: the call in the envelope, Pyth's verifier in its
 * footprint, and the market's state now (Settled, winning range). */
function settled(symbol: string, marketId: number, winning: number, bell: string = C.bellV2): Pick<Proof, 'meta' | 'state' | 'check'> {
  return {
    meta: false,
    state: [{ kind: 'view', contract: bell, method: 'get_market', args: [{ u32: marketId }] }],
    check: ([f], [m]) => {
      const call = f.call;
      if (!call || call.contract !== bell || call.fn !== 'settle' || big(call.args[0]) !== BigInt(marketId)) return fail(`not a settle of market #${marketId}`);
      const pyth = f.footprint.includes(C.pythVerifier);
      const st = rec(m);
      const status = Array.isArray(st.status) ? st.status[0] : st.status;
      const w = big(st.winning);
      const shown = `${String(st.symbol ?? '?')} ${String(status ?? '?')}, range ${w ?? '?'}${pyth ? ", Pyth's verifier called" : ', no Pyth verifier in footprint'}`;
      return when(st.symbol === symbol && status === 'Settled' && w === BigInt(winning) && pyth, shown);
    },
  };
}

const STAIR = 'Closure staircase (demo:attack:closure, 23 Dec)';
const ATOMIC = 'One-transaction push (demo:attack:atomic, 23 Dec)';
const BLEND = 'Two Blend pools, one push (demo:attack:blend, 23 Dec)';
const POOL = 'A Blend v2 pool priced by the guard';
const SETTLE = "Weekend 1 settled on Pyth's open";
const SETTLE2 = "Weekend 2 settled on Pyth's open (bell v3, 28 Dec)";
const GRADER = 'The report card is a contract';
const UPGRADE = 'Guard v2 → v2.1';

export const PROOFS: Proof[] = [
  {
    id: 'closure-push', group: STAIR, claim: 'Attacker pushes the forecast +20%', expected: 'buys for 3,074.97 USDC',
    txs: [T.closurePush],
    check: ([f]) => {
      const total = dataBig(findEvent(f, C.closureBell, 'wb', 'buy'), 'total');
      return total === undefined ? fail('no buy event') : when(total === 30_749_676_624n, `bought for ${amount(total)} USDC`);
    },
  },
  {
    id: 'closure-raw-900', group: STAIR, claim: 'Raw-price lender lends on the pushed $120', expected: 'debt 900.00 USDC at $120.00',
    txs: [T.closureRaw900], check: ([f]) => lenderDebt(f, C.closureRawLender, 9_000_000_000n),
  },
  { id: 'closure-103', group: STAIR, claim: 'Guard step 1', expected: '$103.00, served', txs: [T.closure103], check: ([f]) => guardMark(f, C.closureGuard, 1_030_000_000n, false) },
  {
    id: 'closure-772', group: STAIR, claim: 'Guarded lender lends at $103.00', expected: 'debt 772.50 USDC at $103.00',
    txs: [T.closureLend772], check: ([f]) => lenderDebt(f, C.closureGuardedLender, 7_725_000_000n),
  },
  { id: 'closure-10609', group: STAIR, claim: 'Guard step 2', expected: '$106.09, served', txs: [T.closure10609], check: ([f]) => guardMark(f, C.closureGuard, 1_060_900_000n, false) },
  { id: 'closure-10927', group: STAIR, claim: 'Guard step 3', expected: '$109.27, served', txs: [T.closure10927], check: ([f]) => guardMark(f, C.closureGuard, 1_092_727_000n, false) },
  {
    id: 'closure-diverged', group: STAIR, claim: 'Guard step 4 is past ±10% of $100', expected: '$112.55, diverged: not served',
    txs: [T.closureDiverged], check: ([f]) => guardMark(f, C.closureGuard, 1_125_508_810n, true),
  },
  {
    id: 'closure-819', group: STAIR, claim: 'Guarded lender in all (raw lender: 900)', expected: 'debt 819.55 USDC at $109.27',
    txs: [T.closureLend819], check: ([f]) => lenderDebt(f, C.closureGuardedLender, 8_195_452_500n),
  },
  {
    id: 'atomic-v2', group: ATOMIC, claim: 'Guard v2 stores the in-transaction push', expected: '$103.00, served',
    txs: [T.atomic], check: ([f]) => guardMark(f, C.atomicGuardV2, 1_030_000_000n, false),
  },
  {
    id: 'atomic-v21', group: ATOMIC, claim: 'Guard v2.1, the live code, stores the honest price', expected: '$100.00 (forecast mid-tx $106.00)',
    txs: [T.atomic],
    check: ([f]) => {
      const m = guardMark(f, C.atomicGuardV21, 1_000_000_000n, false);
      const pushed = big(rec(f.returnValue).mark_pushed);
      if (pushed === undefined) return fail('no mark_pushed in return value');
      return { verdict: m.verdict === 'ok' && amount(pushed) === '106.00' ? 'ok' : 'fail', onChain: `${m.onChain.replace(', served', '')}; forecast mid-tx ${dollars(pushed)}` };
    },
  },
  {
    id: 'atomic-fees', group: ATOMIC, claim: 'What the push cost the attacker', expected: '11.68 USDC (2 × 1% fee)',
    txs: [T.atomic],
    check: ([f]) => {
      const r = rec(f.returnValue);
      const paid = big(r.paid);
      const back = big(r.returned);
      if (paid === undefined || back === undefined) return fail('no paid/returned in return value');
      return when(amount(paid - back) === '11.68', `paid ${amount(paid)}, got back ${amount(back)}: ${amount(paid - back)} USDC`);
    },
  },
  {
    id: 'blend-push', group: BLEND, claim: 'Push the forecast $100 → $120', expected: '922.49 USDC of capital',
    txs: [T.blendPush],
    check: ([f]) => {
      const total = dataBig(findEvent(f, C.blendDemoBell, 'wb', 'buy'), 'total');
      return total === undefined ? fail('no buy event') : when(total === 9_224_902_990n, `bought for ${amount(total)} USDC`);
    },
  },
  {
    id: 'blend-raw', group: BLEND, claim: 'Raw-price pool lends on $10,000 of collateral', expected: '10,259.00 USDC',
    txs: [T.blendRaw],
    check: ([f]) => {
      const out = transfer(f, C.blendDemoUsdc, C.blendRawPool);
      return out === undefined ? fail('no transfer from the pool') : when(out === 102_590_000_000n, `pool sent ${amount(out)} USDC`);
    },
  },
  {
    id: 'blend-1205', group: BLEND, claim: 'Guarded pool refuses that 10,259 borrow', expected: "Blend's #1205",
    txs: [],
    notOnChain: 'A refused transaction is only simulated, never stored. Re-run it: npm run demo:attack:blend',
  },
  {
    id: 'blend-guarded', group: BLEND, claim: 'Guarded pool still lends at the real price', expected: '8,549.00 USDC',
    txs: [T.blendGuarded],
    check: ([f]) => {
      const out = transfer(f, C.blendDemoUsdc, C.blendGuardedPool);
      return out === undefined ? fail('no transfer from the pool') : when(out === 85_490_000_000n, `pool sent ${amount(out)} USDC`);
    },
  },
  {
    id: 'blend-net', group: BLEND, claim: 'Push sold back: what it cost', expected: '18.27 USDC of fees',
    txs: [T.blendSell, T.blendPush],
    check: ([sell, buy]) => {
      const net = dataBig(findEvent(sell, C.blendDemoBell, 'wb', 'sell'), 'net');
      const total = dataBig(findEvent(buy, C.blendDemoBell, 'wb', 'buy'), 'total');
      if (net === undefined || total === undefined) return fail('no buy or sell event');
      return when(amount(total - net) === '18.27', `${amount(total)} in, ${amount(net)} back: ${amount(total - net)} USDC`);
    },
  },
  {
    id: 'pool-186', group: POOL, claim: "Blend's own code lends against 1 wbTSLA", expected: '186.00 USDC',
    txs: [T.pool186],
    check: ([f]) => {
      const out = transfer(f, C.usdc, C.livePool);
      return out === undefined ? fail('no transfer from the pool') : when(out === 1_860_000_000n, `pool sent ${amount(out)} USDC`);
    },
  },
  {
    id: 'pool-187', group: POOL, claim: 'and refuses 187', expected: "Blend's #1205",
    txs: [],
    notOnChain: "Simulated at the time (a refused transaction is never stored); the limit moves with TSLA's price since.",
  },
  { id: 'settle-tsla', group: SETTLE, claim: 'TSLA market settled', expected: "range 7, Pyth's verifier called", txs: [T.settleTsla], ...settled('TSLA', 2, 7) },
  { id: 'settle-qqq', group: SETTLE, claim: 'QQQ market settled', expected: "range 5, Pyth's verifier called", txs: [T.settleQqq], ...settled('QQQ', 3, 5) },
  { id: 'settle-voo', group: SETTLE, claim: 'VOO market settled', expected: "range 5, Pyth's verifier called", txs: [T.settleVoo], ...settled('VOO', 4, 5) },
  { id: 'settle2-tsla', group: SETTLE2, claim: 'TSLA market settled', expected: "range 4, Pyth's verifier called", txs: [T.settle2Tsla], ...settled('TSLA', 2, 4, C.bellV3) },
  { id: 'settle2-qqq', group: SETTLE2, claim: 'QQQ market settled', expected: "range 4, Pyth's verifier called", txs: [T.settle2Qqq], ...settled('QQQ', 3, 4, C.bellV3) },
  { id: 'settle2-voo', group: SETTLE2, claim: 'VOO market settled', expected: "range 5, Pyth's verifier called", txs: [T.settle2Voo], ...settled('VOO', 4, 5, C.bellV3) },
  {
    id: 'grader-w1', group: GRADER, claim: "Weekend 1 graded against Pyth's 09:30:00.000 open", expected: 'graded 3, scored 0 (no trades)',
    txs: [T.gradeTsla, T.gradeQqq, T.gradeVoo],
    meta: false,
    state: [2, 3, 4].map((id) => ({ kind: 'view' as const, contract: C.grader, method: 'grade_of', args: [{ address: C.bellV2 }, { u32: id }] })),
    check: (facts, grades) => {
      const calls = facts.every((f, i) => f.call?.contract === C.grader && f.call.fn === 'grade' && f.call.args[0] === C.bellV2 && big(f.call.args[1]) === BigInt(i + 2));
      if (!calls) return fail('not grade calls for v2 #2, #3, #4');
      const gs = grades.map(rec);
      const syms = gs.map((g) => String(g.symbol ?? '?'));
      const scored = gs.filter((g) => g.scored !== false).length;
      const atOpen = gs.every((g) => big(g.open_ts_us) === WEEKEND1_OPEN_US);
      return when(syms.join(',') === 'TSLA,QQQ,VOO' && scored === 0 && atOpen, `graded ${gs.length} (${syms.join(', ')}), scored ${scored}${atOpen ? ', open 09:30:00.000 ET' : ', open time differs'}`);
    },
  },
  {
    id: 'grader-w2', group: GRADER, claim: 'Weekend 2 graded: forecast vs Friday close', expected: 'scored 3, forecast closer on 3 of 3',
    txs: [T.grade2Tsla, T.grade2Qqq, T.grade2Voo],
    meta: false,
    state: [2, 3, 4].map((id) => ({ kind: 'view' as const, contract: C.grader, method: 'grade_of', args: [{ address: C.bellV3 }, { u32: id }] })),
    check: (facts, grades) => {
      const calls = facts.every((f, i) => f.call?.contract === C.grader && f.call.fn === 'grade' && f.call.args[0] === C.bellV3 && big(f.call.args[1]) === BigInt(i + 2));
      if (!calls) return fail('not grade calls for v3 #2, #3, #4');
      const gs = grades.map(rec);
      const syms = gs.map((g) => String(g.symbol ?? '?'));
      const scored = gs.filter((g) => g.scored === true).length;
      const beat = gs.filter((g) => g.beat_close === true).length;
      const atOpen = gs.every((g) => big(g.open_ts_us) === WEEKEND2_OPEN_US);
      return when(syms.join(',') === 'TSLA,QQQ,VOO' && scored === 3 && beat === 3 && atOpen, `scored ${scored} (${syms.join(', ')}), closer on ${beat} of ${gs.length}${atOpen ? ', open 09:30:00.000 ET' : ', open time differs'}`);
    },
  },
  {
    id: 'grader-now', group: GRADER, claim: 'Grader tally now (scorecard)', expected: 'graded ≥ 6, scored ≥ 3',
    txs: [], state: [{ kind: 'view', contract: C.grader, method: 'scorecard' }],
    check: (_f, [s]) => {
      const graded = big(rec(s).graded);
      const scored = big(rec(s).scored);
      return graded === undefined ? fail('scorecard unreadable') : when(graded >= 6n && (scored ?? 0n) >= 3n, `graded ${graded}, scored ${scored ?? '?'}`);
    },
  },
  {
    id: 'upgrade', group: UPGRADE, claim: 'Live Guard v2 upgraded in place', expected: `code ${WASM.guardV2.slice(0, 8)}… → ${WASM.guardV21.slice(0, 8)}…`,
    txs: [T.upgrade],
    check: ([f]) => {
      const e = findEvent(f, C.guardV2, 'executable_update');
      const hex = (t: unknown) => (Array.isArray(t) && typeof t[1] === 'string' ? t[1] : '');
      if (!e) return fail('no executable_update event');
      const from = hex(e.topics[1]);
      const to = hex(e.topics[2]);
      return when(from.startsWith(WASM.guardV2) && to.startsWith(WASM.guardV21), `code ${from.slice(0, 8)}… → ${to.slice(0, 8)}…`);
    },
  },
  {
    id: 'upgrade-now', group: UPGRADE, claim: 'Guard v2 runs v2.1 code now', expected: `code ${WASM.guardV21.slice(0, 8)}…`,
    txs: [], state: [{ kind: 'wasm', contract: C.guardV2 }],
    check: (_f, [s]) => (typeof s === 'string' ? when(s.startsWith(WASM.guardV21), `code ${s.slice(0, 8)}…`) : fail('code unreadable')),
  },
];

/** Every transaction any claim needs, once. */
export const allProofTxs = (proofs: Proof[] = PROOFS) => [...new Set(proofs.flatMap((p) => p.txs))];
/** Transactions whose return value and events are kept in the snapshot (none that carry Pyth prices). */
export const evidenceTxs = (proofs: Proof[] = PROOFS) => [...new Set(proofs.filter((p) => p.meta !== false).flatMap((p) => p.txs))];

export interface Judged {
  proof: Proof;
  verdict: Verdict;
  onChain: string;
}

/** Apply a claim's check to its facts, after the checks every claim shares (found, successful, evidence). */
export function judgeProof(proof: Proof, facts: Map<string, TxFacts>, state: unknown[] = [], stateError?: string): Judged {
  if (proof.notOnChain) return { proof, verdict: 'not on chain', onChain: 'simulation only' };
  const fs: TxFacts[] = [];
  for (const h of proof.txs) {
    const f = facts.get(h);
    if (!f || !f.found) return { proof, verdict: 'fail', onChain: `tx ${h.slice(0, 8)}… not found${f?.error ? ` (${f.error})` : ''}` };
    if (!f.successful) return { proof, verdict: 'fail', onChain: `tx ${h.slice(0, 8)}… failed on chain` };
    if (proof.meta !== false && f.evidence !== 'match') return { proof, verdict: 'fail', onChain: `tx ${h.slice(0, 8)}…: events ${f.evidence === 'missing' ? 'not in the snapshot' : "don't match its result hash"}` };
    fs.push(f);
  }
  if (proof.state && stateError) return { proof, verdict: 'fail', onChain: stateError };
  if (!proof.check) return { proof, verdict: 'fail', onChain: 'no check defined' };
  try {
    return { proof, ...proof.check(fs, state) };
  } catch (e) {
    return { proof, verdict: 'fail', onChain: e instanceof Error ? e.message : String(e) };
  }
}

export function tally(rows: Judged[]) {
  return {
    ok: rows.filter((r) => r.verdict === 'ok').length,
    fail: rows.filter((r) => r.verdict === 'fail').length,
    offChain: rows.filter((r) => r.verdict === 'not on chain').length,
  };
}
