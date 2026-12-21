//! # wb_pyth_sign
//!
//! Host-side helpers that build and sign Pyth-format messages: the inner payload with Pyth Lazer's property encodings, wrapped in
//! the `leEcdsa` envelope and signed with secp256k1 over `keccak256(payload)`.
//! Deterministic (RFC 6979, low-s), so the bytes match `@noble/curves` in JS.

use k256::ecdsa::SigningKey;
use sha3::{Digest, Keccak256};

/// `leEcdsa` envelope magic `e4 bd 47 4d`.
pub const MAGIC: [u8; 4] = [0xe4, 0xbd, 0x47, 0x4d];

/// The demo/test signing key: 32 bytes of 0x42. **Public, test-only.**
pub const TEST_SECRET: [u8; 32] = [0x42; 32];

/// Payload magic `75 d3 c7 93`.
pub const PAYLOAD_MAGIC: [u8; 4] = [0x75, 0xd3, 0xc7, 0x93];
/// `fixed_rate@200ms`.
pub const CHANNEL_200MS: u8 = 3;

/// One feed of a payload. Properties are written in the order Pyth's API uses for
/// the Weekend Bell request: price, bestBidPrice, bestAskPrice, exponent,
/// publisherCount, marketSession, feedUpdateTimestamp, confidence.
#[derive(Clone, Copy, Debug)]
pub struct Feed {
    pub feed_id: u32,
    /// `None` is written as 0 (absent), as Pyth does.
    pub price: Option<i64>,
    pub exponent: i16,
    pub publishers: u16,
    /// 0 regular, 1 pre-market, 2 post-market, 3 overnight, 4 closed.
    pub session: u16,
}

/// Keccak-256.
pub fn keccak(data: &[u8]) -> [u8; 32] {
    Keccak256::digest(data).into()
}

/// Compressed (33-byte) public key of `secret`.
pub fn public_key(secret: &[u8; 32]) -> [u8; 33] {
    let key = SigningKey::from_bytes(secret.into()).unwrap();
    let point = key.verifying_key().to_encoded_point(true);
    point.as_bytes().try_into().unwrap()
}

/// Encodes an inner payload with `feedUpdateTimestamp` absent (exists-flag 0), as
/// in the published test vector. weekend_bell v3 treats such a price as stale; use
/// [`encode_payload_upd`] or [`signed_message`] for a settleable message.
pub fn encode_payload(timestamp_us: u64, channel: u8, feeds: &[Feed]) -> Vec<u8> {
    encode_payload_upd(timestamp_us, channel, feeds, None)
}

/// Encodes an inner payload whose feeds all carry `feedUpdateTimestamp = update_us`
/// (`None` = absent).
pub fn encode_payload_upd(
    timestamp_us: u64,
    channel: u8,
    feeds: &[Feed],
    update_us: Option<u64>,
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&PAYLOAD_MAGIC);
    out.extend_from_slice(&timestamp_us.to_le_bytes());
    out.push(channel);
    out.push(feeds.len() as u8);
    for f in feeds {
        let price = f.price.unwrap_or(0);
        out.extend_from_slice(&f.feed_id.to_le_bytes());
        out.push(8);
        out.push(0); // price
        out.extend_from_slice(&price.to_le_bytes());
        out.push(1); // bestBidPrice
        out.extend_from_slice(&(if price > 0 { price - 5 } else { 0 }).to_le_bytes());
        out.push(2); // bestAskPrice
        out.extend_from_slice(&(if price > 0 { price + 5 } else { 0 }).to_le_bytes());
        out.push(4); // exponent
        out.extend_from_slice(&f.exponent.to_le_bytes());
        out.push(3); // publisherCount
        out.extend_from_slice(&f.publishers.to_le_bytes());
        out.push(9); // marketSession
        out.extend_from_slice(&f.session.to_le_bytes());
        out.push(12); // feedUpdateTimestamp
        match update_us {
            Some(t) => {
                out.push(1);
                out.extend_from_slice(&t.to_le_bytes());
            }
            None => out.push(0),
        }
        out.push(5); // confidence
        out.extend_from_slice(&(if price > 0 { 1_000i64 } else { 0 }).to_le_bytes());
    }
    out
}

/// Wraps `payload` in a signed `leEcdsa` envelope.
pub fn sign_envelope(secret: &[u8; 32], payload: &[u8]) -> Vec<u8> {
    let key = SigningKey::from_bytes(secret.into()).unwrap();
    let (sig, recid) = key.sign_prehash_recoverable(&keccak(payload)).unwrap();
    let mut out = Vec::with_capacity(71 + payload.len());
    out.extend_from_slice(&MAGIC);
    out.extend_from_slice(&sig.to_bytes());
    out.push(recid.to_byte());
    out.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    out.extend_from_slice(payload);
    out
}

/// Builds and signs a single-feed message with the test key. The price is fresh:
/// `feedUpdateTimestamp` equals the message time.
pub fn signed_message(timestamp_us: u64, channel: u8, feed: Feed) -> Vec<u8> {
    signed_message_upd(timestamp_us, channel, feed, Some(timestamp_us))
}

/// Like [`signed_message`] with an explicit `feedUpdateTimestamp` (`None` = absent).
pub fn signed_message_upd(
    timestamp_us: u64,
    channel: u8,
    feed: Feed,
    update_us: Option<u64>,
) -> Vec<u8> {
    sign_envelope(
        &TEST_SECRET,
        &encode_payload_upd(timestamp_us, channel, &[feed], update_us),
    )
}
