//! The demo against the committed builds: Weekend Bell v3, Guard v2 and Guard v2.1
//! (synthetic prices signed by the public test key, checked by the mock verifier).

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, Symbol,
};
use wb_pyth_sign::{self as signing, Feed, TEST_SECRET};

use crate::{Asset, DemoAttacker, DemoAttackerClient};

mod verifier {
    soroban_sdk::contractimport!(file = "../mock-verifier/dist/wb_mock_verifier.wasm");
}
#[allow(clippy::too_many_arguments)]
mod bell {
    soroban_sdk::contractimport!(file = "../weekend-bell/dist/weekend_bell.wasm");
}
mod v2 {
    soroban_sdk::contractimport!(file = "../weekend-guard/dist/wb_weekend_guard_v2.wasm");
}
mod v21 {
    soroban_sdk::contractimport!(file = "../weekend-guard/dist/wb_weekend_guard_v2_1.wasm");
}

/// Fri 18 Dec 2026 21:00 UTC (winter close), inside the weekend window.
const FRI_CLOSE: u64 = 1_797_552_000 + 21 * 3_600;
const ONE: i128 = 10_000_000;

fn msg(env: &Env, ts: u64, mantissa: i64) -> Bytes {
    let feed = Feed {
        feed_id: 1435,
        price: Some(mantissa),
        exponent: -5,
        publishers: 10,
        session: 0,
    };
    let payload = signing::encode_payload(ts * 1_000_000, signing::CHANNEL_200MS, &[feed]);
    Bytes::from_slice(env, &signing::sign_envelope(&TEST_SECRET, &payload))
}

#[test]
fn one_transaction_push_moves_v2_but_not_v2_1() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(FRI_CLOSE);
    let admin = Address::generate(&env);
    let user = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let mint = StellarAssetClient::new(&env, &sac.address());
    mint.mint(&admin, &(100_000 * ONE));
    mint.mint(&user, &(100_000 * ONE));
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let pyth = env.register(verifier::WASM, (key,));
    let bell_id = env.register(bell::WASM, (admin.clone(), sac.address(), pyth.clone()));
    let b = bell::Client::new(&env, &bell_id);
    let sym = Symbol::new(&env, "TSLA");
    b.set_feed(&sym, &1435);
    let stock = Address::generate(&env);

    let g2 = env.register(
        v2::WASM,
        (
            admin.clone(),
            pyth.clone(),
            bell_id.clone(),
            None::<v2::Config>,
        ),
    );
    let g21 = env.register(
        v21::WASM,
        (
            admin.clone(),
            pyth.clone(),
            bell_id.clone(),
            None::<v21::Config>,
        ),
    );
    let c2 = v2::Client::new(&env, &g2);
    let c21 = v21::Client::new(&env, &g21);
    c2.set_asset(
        &stock,
        &v2::AssetConfig {
            feed_id: 1435,
            mark_asset: v2::Asset::Other(sym.clone()),
        },
    );
    c21.set_asset(
        &stock,
        &v21::AssetConfig {
            feed_id: 1435,
            mark_asset: v21::Asset::Other(sym.clone()),
        },
    );
    let reference = msg(&env, FRI_CLOSE - 1, 40_000_000);
    c2.refresh(&reference);
    c21.refresh(&reference);

    let open = FRI_CLOSE + 2 * 86_400 + 17 * 3_600 + 1_800;
    env.ledger().set_timestamp(FRI_CLOSE + 40);
    let id = b.create_market(
        &admin,
        &sym,
        &1435,
        &reference,
        &((FRI_CLOSE - 1) * 1_000_000),
        &(open * 1_000_000),
        &(open - 3_600),
        &(300 * ONE),
        &100,
        &vec![&env, -600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600],
        &vec![
            &env, 150, 300, 600, 900, 1_300, 1_750, 1_750, 1_300, 900, 600, 300, 150,
        ],
        &false,
        &None,
    );
    // Honest snapshots on both, then the push 5 minutes later.
    env.ledger().set_timestamp(FRI_CLOSE + 340);
    let honest = c21.refresh_mark(&stock).price;
    assert_eq!(c2.refresh_mark(&stock).price, honest);
    env.ledger().set_timestamp(FRI_CLOSE + 640);
    let mc = b.mark_cost(&id, &600);
    let mut shares = soroban_sdk::Vec::new(&env);
    for i in 0..12 {
        shares.push_back(if i == mc.bucket { mc.shares } else { 0 });
    }
    let attacker = env.register(DemoAttacker, ());
    let before = TokenClient::new(&env, &sac.address()).balance(&user);
    let out = DemoAttackerClient::new(&env, &attacker).push(
        &user,
        &bell_id,
        &id,
        &Asset::Other(sym.clone()),
        &shares,
        &(mc.cost * 2),
        &vec![&env, g2.clone(), g21.clone()],
        &stock,
    );
    let lost = before - TokenClient::new(&env, &sac.address()).balance(&user);
    assert_eq!(out.mark_before, honest);
    assert!(out.mark_pushed > honest * 105 / 100);
    assert_eq!(out.mark_after, honest);
    // v2 took the pushed mark (capped at +3%); v2.1 kept the honest one.
    assert_eq!(
        out.snapshots.get_unchecked(0).price,
        honest + honest * 300 / 10_000
    );
    assert_eq!(out.snapshots.get_unchecked(1).price, honest);
    assert_eq!(lost, out.paid - out.returned);
    assert!(lost * 100 < out.paid * 3, "lost {lost} of {}", out.paid);
    std::println!(
        "push +{} bps for one transaction: v2 stored {}, v2.1 stored {}, round trip cost {lost} of {} capital",
        (out.mark_pushed - honest) * 10_000 / honest,
        out.snapshots.get_unchecked(0).price,
        out.snapshots.get_unchecked(1).price,
        out.paid
    );
}
