//! In-test stand-in for the Pyth Lazer verifier: the same logic as the deployable
//! `wb_mock_verifier` contract (that crate is a cdylib, which cannot be linked as a
//! host test dependency on Windows/MinGW, hence the copy).
//!
//! Parses the `leEcdsa` envelope (`magic e4bd474d | r||s | recovery id | u16 LE len |
//! payload`), recovers the secp256k1 signer of `keccak256(payload)` and accepts only
//! the trusted signer it was constructed with. Error numbers follow Pyth's.

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Bytes, BytesN, Env};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MockError {
    InvalidMagic = 3,
    TruncatedData = 4,
    InvalidPayloadLength = 5,
    SignerNotTrusted = 6,
    InvalidRecoveryId = 13,
}

#[contracttype]
enum Key {
    Signer,
}

const MAGIC: [u8; 4] = [0xe4, 0xbd, 0x47, 0x4d];
const HEADER: u32 = 71;

#[contract]
pub struct MockPyth;

#[contractimpl]
impl MockPyth {
    pub fn __constructor(env: Env, signer: BytesN<33>) {
        env.storage().instance().set(&Key::Signer, &signer);
    }

    /// Returns the inner payload if the message is signed by the trusted signer.
    pub fn verify_update(env: Env, data: Bytes) -> Result<Bytes, MockError> {
        let (payload, signer) = recover(&env, &data)?;
        let trusted: BytesN<33> = env.storage().instance().get(&Key::Signer).unwrap();
        if signer != trusted {
            return Err(MockError::SignerNotTrusted);
        }
        Ok(payload)
    }
}

/// Splits a `leEcdsa` message and returns `(payload, compressed signer key)`.
pub fn recover(env: &Env, data: &Bytes) -> Result<(Bytes, BytesN<33>), MockError> {
    if data.len() < HEADER {
        return Err(MockError::TruncatedData);
    }
    let mut head = [0u8; HEADER as usize];
    data.slice(0..HEADER).copy_into_slice(&mut head);
    if head[0..4] != MAGIC {
        return Err(MockError::InvalidMagic);
    }
    if head[68] > 3 {
        return Err(MockError::InvalidRecoveryId);
    }
    let len = u16::from_le_bytes([head[69], head[70]]) as u32;
    if HEADER + len != data.len() {
        return Err(MockError::InvalidPayloadLength);
    }
    let payload = data.slice(HEADER..);
    let mut sig = [0u8; 64];
    sig.copy_from_slice(&head[4..68]);
    let hash = env.crypto().keccak256(&payload);
    let full = env
        .crypto()
        .secp256k1_recover(&hash, &BytesN::from_array(env, &sig), head[68] as u32)
        .to_array();
    let mut compressed = [0u8; 33];
    compressed[0] = if full[64] & 1 == 0 { 2 } else { 3 };
    compressed[1..].copy_from_slice(&full[1..33]);
    Ok((payload, BytesN::from_array(env, &compressed)))
}
