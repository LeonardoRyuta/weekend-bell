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
    let fx = fixtures::load("TSLA_2026-02-09");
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
    c.wb.buy(
        &c.alice,
        &mid,
        &c.one(fx.bucket(), 50 * ONE),
        &(1_000 * ONE),
    );
    let buy1 = cpu(&c);
    // A wide 11-bucket buy is the worst case for the maths.
    let all = soroban_sdk::Vec::from_array(&c.env, [ONE; 11]);
    c.wb.buy(&c.bob, &mid, &all, &(1_000 * ONE));
    let buy11 = cpu(&c);
    c.wb.sell(&c.alice, &mid, &c.one(fx.bucket(), 10 * ONE), &0);
    let sell = cpu(&c);
    c.wb.odds(&mid);
    let odds = cpu(&c);
    let mc = c.wb.mark_cost(&mid, &100);
    let _ = mc;
    let mark_cost = cpu(&c);
    c.wb.lastprice(&crate::Asset::Other(soroban_sdk::Symbol::new(
        &c.env, "TSLA",
    )));
    let lastprice = cpu(&c);
    c.close();
    c.wb.settle(&mid, &fx.open.bytes(&c.env));
    let settle = cpu(&c);
    c.wb.claim(&c.alice, &mid);
    let claim = cpu(&c);

    // v3: a 12-bucket market with a 0 bps edge, and an "Up" span over 6 buckets.
    c.env
        .ledger()
        .set_timestamp(fx.open.ts_us / 1_000_000 + 100);
    let env = &c.env;
    let edges = soroban_sdk::vec![env, -600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600];
    let prior =
        soroban_sdk::vec![env, 100, 200, 600, 1000, 1500, 1600, 1600, 1500, 1000, 500, 250, 150];
    let m12 = c.wb.create_market(
        &c.funder,
        &soroban_sdk::Symbol::new(env, &fx.symbol),
        &fx.feed_id,
        &fx.reference.bytes(env),
        &fx.reference.ts_us,
        &fx.open.ts_us,
        &(c.now() + WINDOW),
        &B,
        &FEE_BPS,
        &edges,
        &prior,
        &true,
        &None,
    );
    let mut up = soroban_sdk::Vec::new(env);
    for i in 0..12 {
        up.push_back(if i >= 6 { ONE } else { 0 });
    }
    c.wb.buy(&c.carol, &m12, &up, &(1_000 * ONE));
    let buy12 = cpu(&c);

    // v3: settle_late on a stale open (VOO).
    let voo = fixtures::load("VOO_2026-04-13");
    let late = match &voo.fallback {
        Some(fb) if voo.open_stale => {
            c.env
                .ledger()
                .set_timestamp(voo.open.ts_us / 1_000_000 + 100);
            let vid = c.create(&voo);
            c.close();
            c.wb.settle_late(&vid, &voo.open.bytes(&c.env), &fb.bytes(&c.env));
            cpu(&c)
        }
        _ => 0,
    };

    std::println!(
        "budget (cpu instructions): create_market {create}, buy(1 bucket) {buy1}, buy(11 buckets) {buy11}, \
         buy(12-bucket market, 6-bucket span) {buy12}, sell {sell}, odds {odds}, mark_cost {mark_cost}, \
         lastprice {lastprice}, settle {settle}, settle_late {late}, claim {claim}"
    );
    for v in [
        create, buy1, buy11, buy12, sell, odds, mark_cost, lastprice, settle, late, claim,
    ] {
        assert!(v < LIMIT, "{v} >= {LIMIT}");
    }
}
