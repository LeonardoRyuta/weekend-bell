//! Tests. Every settlement test uses real signed Pyth Pro messages from
//! `fixtures/pyth/`, verified by [`mock_pyth::MockPyth`], which checks the real
//! secp256k1 signature like the on-chain verifier does.

extern crate std;

mod budget;
mod fixtures;
mod flows;
mod mock_pyth;
mod props;
mod review;
mod settle;
mod setup;
