// SYNTHETIC ORACLE: not Pyth data.
// Builds messages in the Pyth Lazer leEcdsa layout, signed by a LOCAL TEST SIGNER generated at demo
// time, for use with the mock verifier (contracts/mock-verifier). Prices are fake round numbers.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { LE_ECDSA_MAGIC, PAYLOAD_MAGIC, type FeedData } from "./pyth.ts";

export const SYNTHETIC_BANNER = "SYNTHETIC ORACLE: not Pyth data";
export const SYNTHETIC_SYMBOL = "SYNTH";
export const SYNTHETIC_FEED_ID = 990001;

/** Inner payload, same encoding as Pyth Lazer (all little-endian, 8 properties). */
export function encodePayload(tsUs: bigint, f: Required<Omit<FeedData, "feedUpdateTimestamp">> & { feedUpdateTimestamp: bigint | null }, channel = 3): Buffer {
  const parts: Buffer[] = [];
  const u8 = (n: number) => Buffer.from([n]);
  const le = (bytes: number, write: (b: Buffer) => void) => { const b = Buffer.alloc(bytes); write(b); return b; };
  parts.push(le(4, (b) => b.writeUInt32LE(PAYLOAD_MAGIC)), le(8, (b) => b.writeBigUInt64LE(tsUs)), u8(channel), u8(1));
  parts.push(le(4, (b) => b.writeUInt32LE(f.feedId)), u8(8));
  parts.push(u8(0), le(8, (b) => b.writeBigInt64LE(f.price)));
  parts.push(u8(1), le(8, (b) => b.writeBigInt64LE(f.bestBidPrice)));
  parts.push(u8(2), le(8, (b) => b.writeBigInt64LE(f.bestAskPrice)));
  parts.push(u8(4), le(2, (b) => b.writeInt16LE(f.exponent)));
  parts.push(u8(3), le(2, (b) => b.writeUInt16LE(f.publisherCount)));
  parts.push(u8(9), le(2, (b) => b.writeInt16LE(f.marketSession)));
  parts.push(u8(12), f.feedUpdateTimestamp === null ? u8(0) : Buffer.concat([u8(1), le(8, (b) => b.writeBigUInt64LE(f.feedUpdateTimestamp!))]));
  parts.push(u8(5), le(8, (b) => b.writeBigUInt64LE(f.confidence)));
  return Buffer.concat(parts);
}

export class TestSigner {
  readonly secret: Uint8Array;
  constructor(secret?: Uint8Array) { this.secret = secret ?? secp256k1.utils.randomSecretKey(); }
  /** 33-byte compressed public key: the mock verifier's trusted signer. */
  get publicKey(): Buffer { return Buffer.from(secp256k1.getPublicKey(this.secret, true)); }

  /** leEcdsa envelope: magic | r||s (64) | recovery id (1) | payload len u16 LE | payload; signs keccak256(payload). */
  sign(payload: Buffer): Buffer {
    const rec = secp256k1.sign(keccak_256(payload), this.secret, { prehash: false, format: "recovered" }); // [recid, r, s]
    const head = Buffer.alloc(71);
    head.writeUInt32LE(LE_ECDSA_MAGIC, 0);
    Buffer.from(rec.slice(1)).copy(head, 4);
    head[68] = rec[0];
    head.writeUInt16LE(payload.length, 69);
    return Buffer.concat([head, payload]);
  }
}

const SESSION = { regular: 0, preMarket: 1 } as const;

/** A synthetic signed message; `dollars` is a fake round price, exponent -5. */
export function syntheticMessage(signer: TestSigner, tsUs: bigint, dollars: number, session: keyof typeof SESSION = "regular", feedId = SYNTHETIC_FEED_ID) {
  const price = BigInt(Math.round(dollars * 1e5));
  const payload = encodePayload(tsUs, {
    feedId, price, bestBidPrice: price - 1000n, bestAskPrice: price + 1000n, exponent: -5,
    publisherCount: 10, marketSession: SESSION[session], feedUpdateTimestamp: tsUs, confidence: 1000n,
  });
  return signer.sign(payload).toString("hex");
}
