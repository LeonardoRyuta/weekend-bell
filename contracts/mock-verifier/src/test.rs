extern crate std;

use soroban_sdk::{Bytes, BytesN, Env};

use crate::{Error, MockVerifier, MockVerifierClient};
use wb_pyth_sign::{self as signing, Feed, TEST_SECRET};

/// Test vector shared with README.md (JS must produce the same bytes).
fn vector_payload() -> std::vec::Vec<u8> {
    signing::encode_payload(
        1_797_258_600_000_000,
        3,
        &[Feed {
            feed_id: 1435,
            price: Some(40_000_000),
            exponent: -5,
            publishers: 10,
            session: 0,
        }],
    )
}

const VECTOR_PUBKEY: &str = "0324653eac434488002cc06bbfb7f10fe18991e35f9fe4302dbea6d2353dc0ab1c";
const VECTOR_PAYLOAD: &str = "75d3c793002a6ce09862060003019b0500000800005a62020000000001fb5962020000000002055a62020000000004fbff030a000900000c0005e803000000000000";
const VECTOR_ENVELOPE: &str = "e4bd474d3983cf90d2532edef5ed99aca903b71155445bf417d97940376c0a1222a898555b945947ff10d6475e2db0959af3eef1e542c8f7c71bc4e6858116bff86111e801420075d3c793002a6ce09862060003019b0500000800005a62020000000001fb5962020000000002055a62020000000004fbff030a000900000c0005e803000000000000";

fn setup() -> (Env, MockVerifierClient<'static>) {
    let env = Env::default();
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let id = env.register(MockVerifier, (key,));
    (env.clone(), MockVerifierClient::new(&env, &id))
}

#[test]
fn verifies_and_returns_payload() {
    let (env, v) = setup();
    let payload = vector_payload();
    let env_bytes = signing::sign_envelope(&TEST_SECRET, &payload);
    let out = v.verify_update(&Bytes::from_slice(&env, &env_bytes));
    assert_eq!(out, Bytes::from_slice(&env, &payload));
}

#[test]
fn matches_published_vector() {
    let payload = vector_payload();
    assert_eq!(
        hex::encode(signing::public_key(&TEST_SECRET)),
        VECTOR_PUBKEY
    );
    assert_eq!(hex::encode(&payload), VECTOR_PAYLOAD);
    assert_eq!(
        hex::encode(signing::sign_envelope(&TEST_SECRET, &payload)),
        VECTOR_ENVELOPE
    );
}

#[test]
fn rejects_like_pyth() {
    let (env, v) = setup();
    let good = signing::sign_envelope(&TEST_SECRET, &vector_payload());
    let call = |b: &[u8]| v.try_verify_update(&Bytes::from_slice(&env, b));

    let mut tampered = good.clone();
    tampered[71 + 24] ^= 1;
    assert_eq!(call(&tampered), Err(Ok(Error::SignerNotTrusted)));
    let other = signing::sign_envelope(&[7u8; 32], &vector_payload());
    assert_eq!(call(&other), Err(Ok(Error::SignerNotTrusted)));
    let mut magic = good.clone();
    magic[0] ^= 1;
    assert_eq!(call(&magic), Err(Ok(Error::InvalidMagic)));
    assert_eq!(call(&good[..70]), Err(Ok(Error::TruncatedData)));
    assert_eq!(
        call(&good[..good.len() - 1]),
        Err(Ok(Error::InvalidPayloadLength))
    );
    let mut recid = good.clone();
    recid[68] = 4;
    assert_eq!(call(&recid), Err(Ok(Error::InvalidRecoveryId)));
}
