//! Tests. Settlement tests run on signed messages in Pyth's exact `leEcdsa` format:
//! the private archive of real Pyth Pro messages when `fixtures/pyth/` is present,
//! otherwise synthetic messages signed with a public test key (see [`fixtures`]).
//! [`mock_pyth::MockPyth`] (same logic as the deployable `wb_mock_verifier`) checks the secp256k1 signature over
//! keccak256(payload) exactly like Pyth's on-chain verifier.
//!
//! Force synthetic mode with `WB_SYNTHETIC=1 cargo test`.

extern crate std;

mod budget;
mod fixtures;
mod flows;
mod mock_pyth;
mod props;
mod proptests;
mod review;
mod settle;
mod setup;
mod synthetic;
mod v3;
