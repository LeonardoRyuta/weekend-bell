import { describe, expect, it } from 'vitest';
import { Account, Keypair, Networks, Operation, TransactionBuilder, Asset } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { AppSigner, FreighterSigner, KeypairSigner, PrivySigner, appSigner, decorate, type SignRawHashFn } from './signer';

const PASS = Networks.TESTNET;

function sampleTx(source: string): string {
  return new TransactionBuilder(new Account(source, '41'), { fee: '100', networkPassphrase: PASS })
    .addOperation(Operation.changeTrust({ asset: new Asset('USDC', Keypair.random().publicKey()) }))
    .setTimeout(60)
    .build()
    .toXDR();
}

/** A fake of Privy's signRawHash backed by a local Keypair (ed25519 over the raw 32-byte hash). */
function fakeRawHash(kp: Keypair, calls: string[] = []): SignRawHashFn {
  return async ({ address, chainType, hash }) => {
    expect(chainType).toBe('stellar');
    expect(address).toBe(kp.publicKey());
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    calls.push(hash);
    const sig = kp.sign(Buffer.from(hash.slice(2), 'hex'));
    return { signature: `0x${Buffer.from(sig).toString('hex')}` };
  };
}

describe('PrivySigner (raw-hash signing)', () => {
  it('produces the same envelope as signing with the keypair directly', async () => {
    const kp = Keypair.random();
    const xdr = sampleTx(kp.publicKey());
    const calls: string[] = [];
    const viaPrivy = await new PrivySigner(kp.publicKey(), fakeRawHash(kp, calls)).sign(xdr, PASS, kp.publicKey());
    const viaKeypair = await new KeypairSigner(kp).sign(xdr, PASS, kp.publicKey());
    expect(viaPrivy).toBe(viaKeypair);
    expect(calls).toHaveLength(1);

    const tx = TransactionBuilder.fromXDR(viaPrivy, PASS);
    expect(tx.signatures).toHaveLength(1);
    // The hash Privy was asked to sign is the network-bound transaction hash.
    expect(calls[0]).toBe(`0x${Buffer.from(tx.hash()).toString('hex')}`);
  });

  it('rejects a signature from the wrong key', async () => {
    const kp = Keypair.random();
    const other = Keypair.random();
    const bad: SignRawHashFn = async ({ hash }) => ({
      signature: `0x${Buffer.from(other.sign(Buffer.from(hash.slice(2), 'hex'))).toString('hex')}`,
    });
    await expect(new PrivySigner(kp.publicKey(), bad).sign(sampleTx(kp.publicKey()), PASS, kp.publicKey())).rejects.toThrow(/does not match/);
  });

  it('rejects a signature of the wrong length and a different address', async () => {
    const kp = Keypair.random();
    expect(() => decorate(kp.publicKey(), Buffer.alloc(32), '0xabcd')).toThrow(/64-byte/);
    await expect(new PrivySigner(kp.publicKey(), fakeRawHash(kp)).sign(sampleTx(kp.publicKey()), PASS, Keypair.random().publicKey())).rejects.toThrow(
      /not G/,
    );
  });
});

describe('AppSigner', () => {
  it('fails clearly with no wallet, then forwards to the active one', async () => {
    const s = new AppSigner();
    await expect(s.connect(PASS)).rejects.toThrow(/Choose a wallet/);
    const kp = Keypair.random();
    s.use(new KeypairSigner(kp));
    expect(await s.connect(PASS)).toBe(kp.publicKey());
    const signed = await s.sign(sampleTx(kp.publicKey()), PASS, kp.publicKey());
    expect(TransactionBuilder.fromXDR(signed, PASS).signatures).toHaveLength(1);
  });

  it('the legacy FreighterSigner default routes to appSigner', async () => {
    const kp = Keypair.random();
    appSigner.use(new KeypairSigner(kp));
    expect(await new FreighterSigner().connect(PASS)).toBe(kp.publicKey());
    appSigner.use(null);
    await expect(new FreighterSigner().connect(PASS)).rejects.toThrow();
  });
});
