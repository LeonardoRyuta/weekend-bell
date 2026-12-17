//! CPU instruction budget, measured on the optimised Wasm so that guest
//! instructions are metered. Uses the freshly built Wasm (`stellar contract build
//! --optimize`) or else `dist/weekend_bell.wasm`; skipped with a note if neither exists.
//!
//! The mock verifier runs natively, so the real verifier's secp256k1 recovery and
//! keccak (host functions, metered here too) are included but its own Wasm VM
//! overhead is not. Run with `--nocapture` to see the numbers.

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Env,
};

use super::fixtures;
use super::mock_pyth::MockPyth;
use super::setup::*;

const LIMIT: i64 = 50_000_000;

fn wasm() -> Option<std::vec::Vec<u8>> {
    let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    // Freshly built Wasm first, then the committed release artifact.
    [
        root.join("../target/wasm32v1-none/release/weekend_bell.wasm"),
        root.join("dist/weekend_bell.wasm"),
    ]
    .iter()
    .find_map(|p| std::fs::read(p).ok())
}

#[test]
fn wasm_instruction_costs() {
    let Some(code) = wasm() else {
        std::println!("budget: wasm not built, skipping");
        return;
    };
    let fx = fixtures::load("TSLA_2026-01-05");
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(fx.open.ts_us / 1_000_000 + 100);
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let pyth = env.register(MockPyth, (fixtures::signer(&env),));
    let id = env.register(code.as_slice(), (admin.clone(), sac.address(), pyth));
    let c = Ctx::finish(env, id, sac.address(), admin);

    let cpu = |c: &Ctx| c.env.cost_estimate().resources().instructions;
    let mid = c.create(&fx);
    let create = cpu(&c);
    c.wb.buy(&c.alice, &mid, &c.one(7, 50 * ONE), &(1_000 * ONE));
    let buy1 = cpu(&c);
    // A wide 11-bucket buy is the worst case for the maths.
    let all = soroban_sdk::Vec::from_array(&c.env, [ONE; 11]);
    c.wb.buy(&c.bob, &mid, &all, &(1_000 * ONE));
    let buy11 = cpu(&c);
    c.wb.sell(&c.alice, &mid, &c.one(7, 10 * ONE), &0);
    let sell = cpu(&c);
    c.wb.odds(&mid);
    let odds = cpu(&c);
    c.close();
    c.wb.settle(&mid, &fx.open.bytes(&c.env));
    let settle = cpu(&c);
    c.wb.claim(&c.alice, &mid);
    let claim = cpu(&c);

    std::println!(
        "budget (cpu instructions): create_market {create}, buy(1 bucket) {buy1}, buy(11 buckets) {buy11}, \
         sell {sell}, odds {odds}, settle {settle}, claim {claim}"
    );
    for v in [create, buy1, buy11, sell, odds, settle, claim] {
        assert!(v < LIMIT, "{v} >= {LIMIT}");
    }
}
