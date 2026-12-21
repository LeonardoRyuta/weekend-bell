import { describe, expect, it } from 'vitest';
import { Address, Keypair, Networks, hash, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { computeEntryAuthDigest } from 'smart-account-kit';
import { TESTNET_AA } from './config';
import { buildDeploy, deriveAddress, deployerKeypair, saltFor } from './account';
import { addressCreds, contextsOf, isContractAddress, readAuthPayload, signWalletEntry } from './auth';
import { keypairOwner } from './owners';
import { ChannelsError } from './channels';
import { MAX_AUTH_RETRIES, OnchainFailed, PriceMovedError, isRetriable, signForWallet, smartInvoke, withAuthRetry, type SmartInvokeDeps } from './invoke';
import { QUICK_TRADES_CAP, QuickTradesStore, addRuleArgs, planQuickTrades, sessionCover, sessionRuleIds, type QuickTradesRecord } from './session';

const NP = Networks.TESTNET;
const WB = 'CDJUCKGKD6TI4VAH2C62KZ5N5Q2R634WO5CSZE7GKBO464JLPDFQZQ3Q';
const TOKEN = 'CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS';
const FAUCET = 'CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM';

const fixedKey = (n: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n));

describe('smart-account address derivation', () => {
  it('is deterministic: the same owner key always finds the same C-address', () => {
    const kp = fixedKey(7);
    const a = deriveAddress(kp.rawPublicKey(), TESTNET_AA, NP);
    expect(a).toBe(deriveAddress(Keypair.fromSecret(kp.secret()).rawPublicKey(), TESTNET_AA, NP));
    expect(isContractAddress(a)).toBe(true);
    expect(isContractAddress(kp.publicKey())).toBe(false);
    // Snapshot: changing the salt scheme or deployer would orphan every existing account.
    expect(a).toMatchInlineSnapshot(`"CBXD64CD2QQHBIFCJJAQ4WMT3ZAO4OR2AP757LG4N7LPTRBNNX3YMC3P"`);
  });

  it('differs per owner, per salt index and per network', () => {
    const p = fixedKey(1).rawPublicKey();
    const set = new Set([
      deriveAddress(p, TESTNET_AA, NP),
      deriveAddress(fixedKey(2).rawPublicKey(), TESTNET_AA, NP),
      deriveAddress(p, TESTNET_AA, NP, 1),
      deriveAddress(p, TESTNET_AA, Networks.PUBLIC),
    ]);
    expect(set.size).toBe(4);
    expect(saltFor(p, 0).equals(hash(Buffer.concat([Buffer.from('weekend-bell:'), Buffer.from(p)])))).toBe(true);
  });

  it('uses the kit\'s shared public deployer (sign-only)', () => {
    expect(deployerKeypair(TESTNET_AA).publicKey()).toBe('GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N');
  });

  it('builds a deploy whose contract id matches the derived address, signed by the deployer', async () => {
    const p = fixedKey(3).rawPublicKey();
    const d = await buildDeploy(p, TESTNET_AA, NP, 1000, 2);
    expect(d.address).toBe(deriveAddress(p, TESTNET_AA, NP, 2));
    expect(d.func.type).toBe('hostFunctionTypeCreateContractV2');
    expect(d.auth).toHaveLength(1);
    const ac = addressCreds(d.auth[0])!;
    expect(Address.fromScAddress(ac.creds.address).toString()).toBe(deployerKeypair(TESTNET_AA).publicKey());
    expect(ac.creds.signatureExpirationLedger).toBe(1120);
    expect(ac.creds.signature.type).toBe('scvVec');
  });
});

/** An auth entry like the one simulation returns for `buy`: WB.buy -> TOKEN.transfer. */
function buyEntry(wallet: string, v2: boolean, nonce = 42n): xdr.SorobanAuthorizationEntry {
  const call = (c: string, fn: string, args: xdr.ScVal[], subs: xdr.SorobanAuthorizedInvocation[] = []) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: new Address(c).toScAddress(), functionName: fn, args }),
      ),
      subInvocations: subs,
    });
  const w = new Address(wallet).toScVal();
  const root = call(WB, 'buy', [w, nativeToScVal(3, { type: 'u32' })], [call(TOKEN, 'transfer', [w, new Address(WB).toScVal(), nativeToScVal(1234n, { type: 'i128' })])]);
  const creds = new xdr.SorobanAddressCredentials({ address: new Address(wallet).toScAddress(), nonce, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() });
  return new xdr.SorobanAuthorizationEntry({
    credentials: v2 ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(creds) : xdr.SorobanCredentials.sorobanCredentialsAddress(creds),
    rootInvocation: root,
  });
}

describe('signing smart-account auth entries', () => {
  const owner = fixedKey(9);
  const wallet = deriveAddress(owner.rawPublicKey(), TESTNET_AA, NP);
  const signer = { signer: { tag: 'External' as const, values: [TESTNET_AA.ed25519Verifier, Buffer.from(owner.rawPublicKey())] as [string, Buffer] }, signAuthDigest: async (d: Uint8Array) => owner.sign(Buffer.from(d)) };

  it('lists auth contexts root-first, depth-first', () => {
    expect(contextsOf(buyEntry(wallet, true))).toEqual([
      { contract: WB, fn: 'buy' },
      { contract: TOKEN, fn: 'transfer' },
    ]);
  });

  for (const v2 of [true, false]) {
    it(`keeps the ${v2 ? 'Protocol 27 AddressV2' : 'classic Address'} credential variant and signs the preimage-v1 digest`, async () => {
      const e = buyEntry(wallet, v2);
      const signed = await signWalletEntry(e, wallet, [signer], { networkPassphrase: NP, expiration: 5000, ruleIds: [0, 0] });
      expect(signed.credentials.type).toBe(v2 ? 'sorobanCredentialsAddressV2' : 'sorobanCredentialsAddress');
      const ac = addressCreds(signed)!;
      expect(ac.creds.nonce).toBe(42n);
      expect(ac.creds.signatureExpirationLedger).toBe(5000);
      expect(readAuthPayload(signed)).toEqual({ ruleIds: [0, 0], signers: 1 });
      // The signature verifies against the digest the account contract recomputes.
      const { authDigest } = computeEntryAuthDigest(NP, signed.toXdr('base64'), 5000, [0, 0], 'preimage-v1');
      const sigMap = ac.creds.signature.type === 'scvMap' ? ac.creds.signature.map! : [];
      const signers = sigMap.find((m) => m.key.type === 'scvSymbol' && m.key.sym.toString() === 'signers')!.val;
      const sig = signers.type === 'scvMap' ? signers.map![0].val : null;
      expect(sig?.type).toBe('scvBytes');
      expect(owner.verify(Buffer.from(authDigest), Buffer.from(sig!.type === 'scvBytes' ? sig!.bytes.toBytes?.() ?? (sig!.bytes as unknown as Uint8Array) : []))).toBe(true);
    });
  }

  it('V1 and V2 entries produce different digests (address-bound credentials)', () => {
    const d1 = computeEntryAuthDigest(NP, buyEntry(wallet, false).toXdr('base64'), 5000, [0, 0], 'preimage-v1').authDigest;
    const d2 = computeEntryAuthDigest(NP, buyEntry(wallet, true).toXdr('base64'), 5000, [0, 0], 'preimage-v1').authDigest;
    expect(Buffer.from(d1).equals(Buffer.from(d2))).toBe(false);
  });

  it('leaves other addresses alone and insists on one rule id per context', async () => {
    const other = buyEntry(deriveAddress(fixedKey(10).rawPublicKey(), TESTNET_AA, NP), true);
    expect(await signWalletEntry(other, wallet, [signer], { networkPassphrase: NP, expiration: 1, ruleIds: [0, 0] })).toBe(other);
    await expect(signWalletEntry(buyEntry(wallet, true), wallet, [signer], { networkPassphrase: NP, expiration: 1, ruleIds: [0] })).rejects.toThrow(/2 context rule ids/);
  });
});

describe('Quick trades (session rules)', () => {
  const rec: QuickTradesRecord = {
    wallet: 'CW',
    wb: WB,
    token: TOKEN,
    secret: fixedKey(4).secret(),
    ruleA: 5,
    ruleB: 6,
    validUntilLedger: 10_000,
    untilMs: Date.UTC(2026, 11, 28, 14, 30),
    cap: QUICK_TRADES_CAP.toString(),
  };

  it('expires at the next Monday 09:30 New York time, with the cap over the whole window', () => {
    // Monday 21 Dec 2026, 18:00 UTC (13:00 ET) -> next bell Mon 28 Dec 09:30 ET = 14:30 UTC.
    const now = Date.UTC(2026, 11, 21, 18, 0);
    const p = planQuickTrades(now, 1_000_000);
    expect(new Date(p.untilMs).toISOString()).toBe('2026-12-28T14:30:00.000Z');
    expect(p.periodLedgers).toBe(Math.ceil((p.untilMs - now) / 5000));
    expect(p.validUntilLedger).toBe(1_000_000 + p.periodLedgers);
    expect(p.cap).toBe(100n * 10_000_000n);
    // Saturday: the current weekend's Monday.
    expect(new Date(planQuickTrades(Date.UTC(2026, 11, 26, 12), 1).untilMs).toISOString()).toBe('2026-12-28T14:30:00.000Z');
  });

  it('maps buy to [A, B], sell/claim to [A], and anything else to the owner', () => {
    expect(sessionRuleIds(rec, [{ contract: WB, fn: 'buy' }, { contract: TOKEN, fn: 'transfer' }], 100)).toEqual([5, 6]);
    expect(sessionRuleIds(rec, [{ contract: WB, fn: 'claim' }], 100)).toEqual([5]);
    expect(sessionRuleIds(rec, [{ contract: FAUCET, fn: 'drip' }], 100)).toBeNull();
    expect(sessionRuleIds(rec, [{ contract: TOKEN, fn: 'approve' }], 100)).toBeNull();
    // Too close to expiry: the owner signs instead.
    expect(sessionRuleIds(rec, [{ contract: WB, fn: 'claim' }], 9_990)).toBeNull();
  });

  it('builds add_context_rule args: CallContract, name, valid_until, External signer, spending limit', () => {
    const args = addRuleArgs({
      target: TOKEN,
      name: 'usdc-cap',
      validUntilLedger: 777,
      sessionPub: fixedKey(4).rawPublicKey(),
      ed25519Verifier: TESTNET_AA.ed25519Verifier,
      spendingLimit: { policy: TESTNET_AA.spendingLimitPolicy, cap: 100n, periodLedgers: 50 },
    });
    expect(args.map((a) => a.type)).toEqual(['scvVec', 'scvString', 'scvU32', 'scvVec', 'scvMap']);
    const ctx = args[0].type === 'scvVec' ? args[0].vec! : [];
    expect(ctx[0].type === 'scvSymbol' && ctx[0].sym.toString()).toBe('CallContract');
    const pol = args[4].type === 'scvMap' ? args[4].map! : [];
    expect(pol).toHaveLength(1);
    const params = pol[0].val.type === 'scvMap' ? pol[0].val.map!.map((e) => (e.key.type === 'scvSymbol' ? e.key.sym.toString() : '')) : [];
    expect(params).toEqual(['period_ledgers', 'spending_limit']);
    const noPolicy = addRuleArgs({ target: WB, name: 'wb', validUntilLedger: 1, sessionPub: fixedKey(4).rawPublicKey(), ed25519Verifier: TESTNET_AA.ed25519Verifier });
    expect(noPolicy[4].type === 'scvMap' && noPolicy[4].map).toEqual([]);
  });

  it('stores one session per wallet and contract, and hides expired ones', () => {
    const m = new Map<string, string>();
    const s = new QuickTradesStore({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) });
    s.put(rec);
    expect(s.get('CW', WB, rec.untilMs - 1)?.ruleA).toBe(5);
    expect(s.get('CW', WB, rec.untilMs + 1)).toBeNull();
    expect(s.getAny('CW', WB)).not.toBeNull();
    expect(s.get('CW', 'COTHER')).toBeNull();
    s.remove('CW', WB);
    expect(s.getAny('CW', WB)).toBeNull();
  });

  it('signs a covered call with the session key under rules [A, B]', async () => {
    const owner = keypairOwner(fixedKey(9), TESTNET_AA.ed25519Verifier);
    const wallet = deriveAddress(fixedKey(9).rawPublicKey(), TESTNET_AA, NP);
    const ownerCalls: number[][] = [];
    const spyOwner = { ...owner, kind: owner.kind, label: owner.label, prompts: false, signEntry: async (e: xdr.SorobanAuthorizationEntry, o: { ruleIds: number[] }) => (ownerCalls.push(o.ruleIds), e) };
    const deps = { networkPassphrase: NP, owner: spyOwner, session: sessionCover({ ...rec, wallet }, TESTNET_AA.ed25519Verifier) } as unknown as SmartInvokeDeps;
    const s1 = await signForWallet(deps, wallet, [buyEntry(wallet, true)], 100);
    expect(s1.signedBy).toBe('session');
    expect(readAuthPayload(s1.auth[0])?.ruleIds).toEqual([5, 6]);
    // Admin calls (a host function is given) always go to the owner on rule 0.
    const s2 = await signForWallet(deps, wallet, [buyEntry(wallet, true)], 100, xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(wallet).toScAddress(), functionName: 'add_context_rule', args: [] })));
    expect(s2.signedBy).toBe('owner');
    expect(ownerCalls).toEqual([[0, 0]]);
  });
});

describe('retry on price drift', () => {
  const authFail = () => new ChannelsError('moved', 'auth', 'SIMULATION_SIGNED_AUTH_VALIDATION_FAILED');

  it('re-runs up to 3 times on auth drift, then gives up', async () => {
    let n = 0;
    await expect(
      withAuthRetry(async () => {
        n++;
        throw authFail();
      }),
    ).rejects.toBeInstanceOf(ChannelsError);
    expect(n).toBe(1 + MAX_AUTH_RETRIES);
  });

  it('succeeds on a later attempt and stops on non-retriable errors', async () => {
    let n = 0;
    expect(await withAuthRetry(async () => (++n < 3 ? Promise.reject(authFail()) : 'ok'))).toBe('ok');
    expect(n).toBe(3);
    let m = 0;
    await expect(withAuthRetry(async () => (m++, Promise.reject(new ChannelsError('no', 'rejected', undefined, undefined, 'Error(Contract, #3)'))))).rejects.toThrow();
    expect(m).toBe(1);
  });

  it('treats on-chain auth failures as retriable but contract errors as final', () => {
    expect(isRetriable(new OnchainFailed('h'))).toBe(true);
    expect(isRetriable(new ChannelsError('x', 'onchain', 'ONCHAIN_FAILED', 'h', 'Error(Auth, InvalidAction)'))).toBe(true);
    expect(isRetriable(new ChannelsError('x', 'onchain', 'ONCHAIN_FAILED', 'h', 'Error(Contract, #2)'))).toBe(false);
    expect(isRetriable(new ChannelsError('x', 'unavailable'))).toBe(false);
  });

  /** A fake RPC + Channels: simulation returns the buy entry; Channels rejects `fails` times. */
  function fakeNet(wallet: string, fails: number) {
    let sims = 0;
    let posts = 0;
    const server = {
      simulateTransaction: async () => {
        sims++;
        return { latestLedger: 100, result: { auth: [buyEntry(wallet, true, BigInt(sims))], retval: xdr.ScVal.scvVoid() }, transactionData: {}, minResourceFee: '1', events: [], _parsed: true };
      },
      getTransaction: async () => ({ status: 'SUCCESS', returnValue: xdr.ScVal.scvU32(7) }),
    };
    const channels = {
      submitSoroban: async () => {
        posts++;
        if (posts <= fails) throw authFail();
        return { hash: `h${posts}` };
      },
    };
    return { server, channels, counts: () => ({ sims, posts }) };
  }

  it('silently re-simulates, re-signs and resubmits for a silent owner', async () => {
    const kp = fixedKey(12);
    const wallet = deriveAddress(kp.rawPublicKey(), TESTNET_AA, NP);
    const net = fakeNet(wallet, 2);
    const retries: number[] = [];
    const r = await smartInvoke(
      { server: net.server, channels: net.channels, networkPassphrase: NP, simSource: kp.publicKey(), owner: keypairOwner(kp, TESTNET_AA.ed25519Verifier), sleep: async () => {}, onRetry: (n: number) => retries.push(n) } as unknown as SmartInvokeDeps,
      wallet,
      WB,
      'buy',
      [],
    );
    expect(r).toMatchObject({ hash: 'h3', sponsored: true, signedBy: 'owner', attempts: 3 });
    expect(net.counts()).toEqual({ sims: 3, posts: 3 });
    expect(retries).toEqual([2, 3]);
  });

  it('asks a passkey user to confirm again instead of prompting by itself', async () => {
    const kp = fixedKey(13);
    const wallet = deriveAddress(kp.rawPublicKey(), TESTNET_AA, NP);
    const net = fakeNet(wallet, 1);
    const passkeyLike = { ...keypairOwner(kp, TESTNET_AA.ed25519Verifier), kind: 'passkey', prompts: true, signEntry: async (e: xdr.SorobanAuthorizationEntry) => e };
    await expect(
      smartInvoke({ server: net.server, channels: net.channels, networkPassphrase: NP, simSource: kp.publicKey(), owner: passkeyLike, sleep: async () => {} } as unknown as SmartInvokeDeps, wallet, WB, 'buy', []),
    ).rejects.toBeInstanceOf(PriceMovedError);
    expect(net.counts()).toEqual({ sims: 1, posts: 1 });
  });
});
