//! # wb_mock_verifier
//!
//! A drop-in stand-in for Pyth's Lazer verifier on Stellar
//! (`pyth-lazer-public/contracts/stellar/contracts/pyth-lazer-stellar`), trusting a
//! single secp256k1 signer chosen at deploy time. Weekend Bell's demo "synthetic
//! mode" deploys it with a test key so that it can sign its own price messages
//! without publishing Pyth's signed data.
//!
//! `verify_update` accepts exactly the `leEcdsa` envelope Pyth's verifier accepts:
//!
//! ```text
//! offset 0   4 bytes  magic e4 bd 47 4d (LE u32 1296547300)
//! offset 4  64 bytes  signature r || s (big-endian scalars, low-s)
//! offset 68  1 byte   recovery id (0..=3)
//! offset 69  2 bytes  payload length, LE u16
//! offset 71  N bytes  payload (returned on success)
//! ```
//!
//! The signer is recovered from `keccak256(payload)` (the hash Pyth's verifier
//! uses), compressed to 33 bytes, and compared with the configured key. Error codes
//! match Pyth's `ContractError` numbers. Unlike Pyth there is no signer expiry.

#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Bytes, BytesN, Env};

#[cfg(test)]
mod test;

/// Error numbers follow Pyth's Lazer verifier (`ContractError`).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidMagic = 3,
    TruncatedData = 4,
    InvalidPayloadLength = 5,
    SignerNotTrusted = 6,
    InvalidRecoveryId = 13,
}

/// `leEcdsa` magic as it appears on the wire.
pub const MAGIC: [u8; 4] = [0xe4, 0xbd, 0x47, 0x4d];
/// Envelope header size: magic + signature + recovery id + length.
pub const HEADER_LEN: u32 = 71;

#[contracttype]
enum DataKey {
    Signer,
}

#[contract]
pub struct MockVerifier;

#[contractimpl]
impl MockVerifier {
    /// Trusts `signer`, a compressed (33-byte) secp256k1 public key.
    pub fn __constructor(env: Env, signer: BytesN<33>) {
        env.storage().instance().set(&DataKey::Signer, &signer);
        env.storage()
            .instance()
            .extend_ttl(17_280 * 14, 17_280 * 60);
    }

    /// Returns the payload if `data` is a well-formed envelope signed by the
    /// trusted signer.
    pub fn verify_update(env: Env, data: Bytes) -> Result<Bytes, Error> {
        let (payload, signer) = recover(&env, &data)?;
        if signer != Self::signer(env.clone()) {
            return Err(Error::SignerNotTrusted);
        }
        Ok(payload)
    }

    /// The trusted signer.
    pub fn signer(env: Env) -> BytesN<33> {
        env.storage().instance().get(&DataKey::Signer).unwrap()
    }
}

/// Splits an envelope and returns `(payload, compressed signer key)`.
pub fn recover(env: &Env, data: &Bytes) -> Result<(Bytes, BytesN<33>), Error> {
    if data.len() < HEADER_LEN {
        return Err(Error::TruncatedData);
    }
    let mut head = [0u8; HEADER_LEN as usize];
    data.slice(0..HEADER_LEN).copy_into_slice(&mut head);
    if head[0..4] != MAGIC {
        return Err(Error::InvalidMagic);
    }
    let recovery_id = head[68] as u32;
    if recovery_id > 3 {
        return Err(Error::InvalidRecoveryId);
    }
    let len = u16::from_le_bytes([head[69], head[70]]) as u32;
    if HEADER_LEN + len != data.len() {
        return Err(Error::InvalidPayloadLength);
    }
    let payload = data.slice(HEADER_LEN..);
    let mut sig = [0u8; 64];
    sig.copy_from_slice(&head[4..68]);
    let hash = env.crypto().keccak256(&payload);
    let full = env
        .crypto()
        .secp256k1_recover(&hash, &BytesN::from_array(env, &sig), recovery_id)
        .to_array();
    let mut compressed = [0u8; 33];
    compressed[0] = if full[64] & 1 == 0 { 2 } else { 3 };
    compressed[1..].copy_from_slice(&full[1..33]);
    Ok((payload, BytesN::from_array(env, &compressed)))
}
