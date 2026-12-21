// Weekend Bell smart accounts for ed25519 owners (Privy embedded wallet, the quick demo key).
//
// Address: C = contractId(deployer = the kit's shared public deployer, salt = sha256("weekend-bell:" ‖ ownerPubKey)).
// Logging in again with the same owner key finds the same account and funds, with no indexer.
// The deployer key is public (sign-only, pays nothing), so anyone could deploy *something* at our
// address first. After deploying (or finding) an account we check its code and its default rule's
// signers; on a mismatch we move to the next salt ("…:1", "…:2").

import { Address, Keypair, authorizeEntry, hash, rpc, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { signerToScVal } from 'smart-account-kit';
import { Client as WalletClient } from 'smart-account-kit-bindings';
import type { AaConfig } from './config';
import type { DigestSigner } from './auth';

export const SALT_PREFIX = 'weekend-bell:';
/** How many alternative salts we try if an address was squatted. */
export const MAX_SALT_INDEX = 3;

export function deployerKeypair(cfg: Pick<AaConfig, 'deployerSeed'>): Keypair {
  return Keypair.fromRawEd25519Seed(hash(Buffer.from(cfg.deployerSeed, 'utf8')));
}

/** Salt for owner key `pub` (32 bytes); index > 0 only after a squatted address. */
export function saltFor(pub: Uint8Array, index = 0): Buffer {
  const parts = [Buffer.from(SALT_PREFIX, 'utf8'), Buffer.from(pub)];
  if (index > 0) parts.push(Buffer.from(`:${index}`, 'utf8'));
  return Buffer.from(hash(Buffer.concat(parts)));
}

function preimageFor(deployer: string, salt: Buffer): xdr.ContractIdPreimage {
  return xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt }),
  );
}

/** Deterministic smart-account address for an owner key. Pure: no network. */
export function deriveAddress(pub: Uint8Array, cfg: Pick<AaConfig, 'deployerSeed'>, networkPassphrase: string, index = 0): string {
  const deployer = deployerKeypair(cfg).publicKey();
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({ networkId: hash(Buffer.from(networkPassphrase)), contractIdPreimage: preimageFor(deployer, saltFor(pub, index)) }),
  );
  return Address.contract(hash(Buffer.from(preimage.toXdr()))).toString();
}

/** The External signer an ed25519 owner key becomes on chain. */
export function ed25519Signer(pub: Uint8Array, verifier: string): DigestSigner['signer'] {
  return { tag: 'External', values: [verifier, Buffer.from(pub)] };
}

/**
 * Builds the sponsored deploy: CreateContractV2(account wasm, constructor(signers=[owner], policies={}))
 * and the deployer's signed auth entry. Submit `{func, auth}` through Channels.
 */
export function buildDeploy(
  pub: Uint8Array,
  cfg: AaConfig,
  networkPassphrase: string,
  latestLedger: number,
  index = 0,
): Promise<{ func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[]; address: string }> {
  const deployer = deployerKeypair(cfg);
  const create = new xdr.CreateContractArgsV2({
    contractIdPreimage: preimageFor(deployer.publicKey(), saltFor(pub, index)),
    executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(cfg.accountWasmHash, 'hex')),
    constructorArgs: [xdr.ScVal.scvVec([signerToScVal(ed25519Signer(pub, cfg.ed25519Verifier) as never)]), xdr.ScVal.scvMap([])],
  });
  const func = xdr.HostFunction.hostFunctionTypeCreateContractV2(create);
  const unsigned = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(deployer.publicKey()).toScAddress(),
        nonce: randomNonce(),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(create),
      subInvocations: [],
    }),
  });
  return authorizeEntry(unsigned, deployer, latestLedger + 120, networkPassphrase).then((signed) => ({
    func,
    auth: [signed],
    address: deriveAddress(pub, cfg, networkPassphrase, index),
  }));
}

function randomNonce(): bigint {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return Buffer.from(b).readBigInt64BE(0);
}

export type AccountState =
  /** Nothing deployed at this address yet. */
  | { kind: 'missing' }
  /** Deployed with our code and only our owner key on the default rule. */
  | { kind: 'ours' }
  /** Something else lives here (different code or signers): skip to the next salt. */
  | { kind: 'squatted'; why: string };

/** The WASM hash a contract instance runs, or null if there is no such contract. */
export async function contractWasmHash(server: rpc.Server, contractId: string): Promise<string | null> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const res = await server.getLedgerEntries(key);
  const data = res.entries[0]?.val;
  if (!data || data.type !== 'contractData') return null;
  const v = data.contractData.val;
  if (v.type !== 'scvContractInstance') return '';
  const exe = v.instance.executable;
  return exe.type === 'contractExecutableWasm' ? Buffer.from(exe.wasmHash.toBytes()).toString('hex') : '';
}

interface RuleSigner {
  tag: string;
  values: unknown[];
}

/** Front-run check: our code, a Default rule 0 whose only signer is `pub`, and no policies on it. */
export async function inspectAccount(server: rpc.Server, rpcUrl: string, networkPassphrase: string, address: string, pub: Uint8Array, cfg: AaConfig): Promise<AccountState> {
  const wasm = await contractWasmHash(server, address);
  if (wasm === null) return { kind: 'missing' };
  if (wasm !== cfg.accountWasmHash) return { kind: 'squatted', why: `runs code ${wasm.slice(0, 8)}…` };
  const wc = new WalletClient({ contractId: address, rpcUrl, networkPassphrase });
  const rule = (await wc.get_context_rule({ context_rule_id: 0 })).result as unknown as {
    context_type: { tag: string };
    signers: RuleSigner[];
    policies: string[];
  };
  const signers = rule.signers ?? [];
  const want = Buffer.from(pub).toString('hex');
  const only =
    signers.length === 1 &&
    signers[0].tag === 'External' &&
    String(signers[0].values[0]) === cfg.ed25519Verifier &&
    Buffer.from(signers[0].values[1] as Uint8Array).toString('hex') === want;
  if (rule.context_type?.tag !== 'Default' || !only || (rule.policies ?? []).length !== 0) return { kind: 'squatted', why: 'has different signers' };
  return { kind: 'ours' };
}
