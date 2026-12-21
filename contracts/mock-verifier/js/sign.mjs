// Pyth Lazer `leEcdsa` message builder/signer for Weekend Bell's synthetic mode.
// Byte-for-byte compatible with contracts/mock-verifier/src/signing.rs and the
// wb_mock_verifier contract. Needs @noble/curves@2 and @noble/hashes@2.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

/** Demo/test key: 32 bytes of 0x42. PUBLIC, test-only. */
export const TEST_SECRET = new Uint8Array(32).fill(0x42);
export const PAYLOAD_MAGIC = Uint8Array.of(0x75, 0xd3, 0xc7, 0x93);
export const ENVELOPE_MAGIC = Uint8Array.of(0xe4, 0xbd, 0x47, 0x4d);
export const CHANNEL_200MS = 3;

/** Compressed (33-byte) public key, to pass as the verifier's `signer`. */
export function publicKey(secret = TEST_SECRET) {
  return secp256k1.getPublicKey(secret, true);
}

/**
 * Encode an inner payload. feeds: [{ feedId, price (bigint|null), exponent, publishers, session, updateUs? }].
 * Property order: price, bestBid, bestAsk, exponent, publisherCount, marketSession,
 * feedUpdateTimestamp (absent unless updateUs is given), confidence.
 * weekend_bell v3 settles only on a fresh feedUpdateTimestamp, so pass updateUs. price null => 0 (absent), as Pyth does.
 */
export function encodePayload(timestampUs, channel, feeds) {
  const parts = [PAYLOAD_MAGIC, u64(BigInt(timestampUs)), Uint8Array.of(channel, feeds.length)];
  for (const f of feeds) {
    const price = f.price == null ? 0n : BigInt(f.price);
    const has = price > 0n;
    parts.push(
      u32(f.feedId), Uint8Array.of(8),
      Uint8Array.of(0), i64(price),
      Uint8Array.of(1), i64(has ? price - 5n : 0n),
      Uint8Array.of(2), i64(has ? price + 5n : 0n),
      Uint8Array.of(4), i16(f.exponent),
      Uint8Array.of(3), u16(f.publishers),
      Uint8Array.of(9), u16(f.session ?? 0),
      f.updateUs == null ? Uint8Array.of(12, 0) : concat([Uint8Array.of(12, 1), u64(BigInt(f.updateUs))]),
      Uint8Array.of(5), i64(has ? 1000n : 0n),
    );
  }
  return concat(parts);
}

/** Wrap a payload: magic | r||s (64) | recovery id (1) | u16 LE length | payload. */
export function signEnvelope(payload, secret = TEST_SECRET) {
  const hash = keccak_256(payload);
  // 'recovered' = [recid, r(32), s(32)]; deterministic RFC 6979, low-s.
  const rec = secp256k1.sign(hash, secret, { prehash: false, format: 'recovered' });
  return concat([ENVELOPE_MAGIC, rec.subarray(1, 65), rec.subarray(0, 1), u16(payload.length), payload]);
}

/** Convenience: one regular-session feed on fixed_rate@200ms, signed with the test key.
 *  feedUpdateTimestamp defaults to timestampUs (a fresh price). */
export function signedMessage({ timestampUs, feedId, price, exponent = -5, publishers = 10, session = 0, channel = CHANNEL_200MS, updateUs = timestampUs }, secret = TEST_SECRET) {
  return signEnvelope(encodePayload(timestampUs, channel, [{ feedId, price, exponent, publishers, session, updateUs }]), secret);
}

export const toHex = (b) => Buffer.from(b).toString('hex');

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function u16(v) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); return b; }
function i16(v) { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, v, true); return b; }
function u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; }
function u64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, v, true); return b; }
function i64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, v, true); return b; }
