//! End-to-end tests: the lender reads the real Weekend Guard Wasm (`../dist`), which
//! verifies synthetic Pyth messages through the committed mock-verifier Wasm and
//! snapshots a mock weekend mark. Synthetic prices only.

extern crate std;

use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, Symbol,
};

use crate::{Error, PriceData, WeekendLender, WeekendLenderClient};

mod guard {
    soroban_sdk::contractimport!(file = "../dist/wb_weekend_guard.wasm");
}
mod verifier {
    soroban_sdk::contractimport!(file = "../../mock-verifier/dist/wb_mock_verifier.wasm");
}

#[contracttype]
enum K {
    P,
}

/// Stand-in for Weekend Bell's `lastprice(Other(symbol))`.
#[contract]
pub struct MockMark;

#[contractimpl]
impl MockMark {
    pub fn set(env: Env, price: i128) {
        let ts = env.ledger().timestamp();
        env.storage().instance().set(
            &K::P,
            &PriceData {
                price,
                timestamp: ts,
            },
        );
    }
    pub fn lastprice(env: Env, _asset: guard::Asset) -> Option<PriceData> {
        env.storage().instance().get(&K::P)
    }
}

const DAY: u64 = 86_400;
const HOUR: u64 = 3_600;
/// 2026-12-18 00:00 UTC, a Friday.
const FRIDAY: u64 = 1_797_552_000;
const ONE: i128 = 10_000_000; // 1 token, 7 decimals

struct T {
    env: Env,
    lender: WeekendLenderClient<'static>,
    guard: guard::Client<'static>,
    mark: MockMarkClient<'static>,
    stock: Address,
    usdc: TokenClient<'static>,
    user: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(FRIDAY + 15 * HOUR);
    let admin = Address::generate(&env);
    let pk = wb_pyth_sign::public_key(&wb_pyth_sign::TEST_SECRET);
    let v = env.register(verifier::WASM, (BytesN::from_array(&env, &pk),));
    let mark_id = env.register(MockMark, ());
    let g = env.register(
        guard::WASM,
        (admin.clone(), v, mark_id.clone(), None::<guard::Config>),
    );
    let guard = guard::Client::new(&env, &g);

    let stock = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let usdc = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    guard.set_asset(
        &stock,
        &guard::AssetConfig {
            feed_id: 1435,
            mark_asset: guard::Asset::Other(Symbol::new(&env, "TSLA")),
        },
    );
    let lender_id = env.register(WeekendLender, (g, stock.clone(), usdc.clone(), 5_000u32));
    let user = Address::generate(&env);
    StellarAssetClient::new(&env, &stock).mint(&user, &(10 * ONE));
    StellarAssetClient::new(&env, &usdc).mint(&lender_id, &(100_000 * ONE));
    T {
        lender: WeekendLenderClient::new(&env, &lender_id),
        guard,
        mark: MockMarkClient::new(&env, &mark_id),
        usdc: TokenClient::new(&env, &usdc),
        stock,
        user,
        env,
    }
}

/// A synthetic signed TSLA message: regular session, 10 publishers, exponent -5,
/// signed with the public test key of `wb_pyth_sign`.
fn pyth(env: &Env, ts: u64, mantissa: i64) -> Bytes {
    let feed = wb_pyth_sign::Feed {
        feed_id: 1435,
        price: Some(mantissa),
        exponent: -5,
        publishers: 10,
        session: 0,
    };
    let msg = wb_pyth_sign::signed_message(ts * 1_000_000, wb_pyth_sign::CHANNEL_200MS, feed);
    Bytes::from_slice(env, &msg)
}

impl T {
    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
    }
}

#[test]
fn borrow_up_to_ltv_on_a_weekday() {
    let t = setup();
    let now = FRIDAY + 15 * HOUR;
    t.guard.refresh(&pyth(&t.env, now, 40_000_000)); // $400
    t.lender.deposit(&t.user, &(10 * ONE));
    // 10 x $400 x 50% = $2,000.
    assert_eq!(t.lender.available(&t.user), Some(2_000 * ONE));
    t.lender.borrow(&t.user, &(1_500 * ONE));
    assert_eq!(t.usdc.balance(&t.user), 1_500 * ONE);
    assert_eq!(
        t.lender.try_borrow(&t.user, &(501 * ONE)),
        Err(Ok(Error::ExceedsLtv))
    );
    t.lender.borrow(&t.user, &(500 * ONE));
    // Withdrawing any collateral now breaks the LTV.
    assert_eq!(
        t.lender.try_withdraw(&t.user, &ONE),
        Err(Ok(Error::ExceedsLtv))
    );
    t.lender.repay(&t.user, &(1_000 * ONE));
    t.lender.withdraw(&t.user, &(5 * ONE));
    assert_eq!(t.lender.position(&t.user).collateral, 5 * ONE);
}

#[test]
fn stale_price_blocks_borrowing_but_not_repaying() {
    let t = setup();
    let now = FRIDAY + 15 * HOUR;
    t.guard.refresh(&pyth(&t.env, now, 40_000_000));
    t.lender.deposit(&t.user, &(10 * ONE));
    t.lender.borrow(&t.user, &(100 * ONE));
    // Saturday, no weekend snapshot: the guard refuses, so does the lender.
    t.at(FRIDAY + DAY + 12 * HOUR);
    assert_eq!(t.lender.price(), None);
    assert_eq!(
        t.lender.try_borrow(&t.user, &ONE),
        Err(Ok(Error::PriceUnavailable))
    );
    assert_eq!(
        t.lender.try_withdraw(&t.user, &ONE),
        Err(Ok(Error::PriceUnavailable))
    );
    t.lender.repay(&t.user, &(100 * ONE));
    t.lender.withdraw(&t.user, &ONE); // no debt: no price needed
}

#[test]
fn weekend_mark_keeps_the_pool_open_and_bounds_an_attack() {
    let t = setup();
    let close = FRIDAY + 21 * HOUR;
    t.at(close);
    t.guard.refresh(&pyth(&t.env, close - 1, 40_000_000));
    t.lender.deposit(&t.user, &(10 * ONE));

    // Saturday: the weekend mark says $408 (+2%).
    let sat = FRIDAY + DAY + 12 * HOUR;
    t.at(sat);
    t.mark.set(&(4_080_000_000));
    t.guard.refresh_mark(&t.stock);
    assert_eq!(t.lender.available(&t.user), Some(2_040 * ONE));
    t.lender.borrow(&t.user, &(2_000 * ONE));

    // An attacker pushes the mark to 100x ($40,800) and snapshots it every 5 min,
    // trying to borrow the whole pool against 10 shares.
    t.mark.set(&(408_000_000_000));
    let mut best = 0i128;
    for i in 1..20u64 {
        t.at(sat + i * 300);
        let _ = t.guard.try_refresh_mark(&t.stock);
        if let Some(a) = t.lender.available(&t.user) {
            best = best.max(a);
        }
    }
    // Never more than the +10% band allows: 10 x $440 x 50% - 2,000 = 200.
    assert!(best <= 200 * ONE, "attacker could borrow {best}");
    // And once the capped mark leaves the band the guard refuses outright.
    assert_eq!(t.lender.price(), None);
    assert_eq!(
        t.lender.try_borrow(&t.user, &ONE),
        Err(Ok(Error::PriceUnavailable))
    );
}

#[test]
fn bad_amounts() {
    let t = setup();
    assert_eq!(t.lender.try_deposit(&t.user, &0), Err(Ok(Error::BadAmount)));
    assert_eq!(t.lender.try_borrow(&t.user, &-1), Err(Ok(Error::BadAmount)));
    assert_eq!(t.lender.try_repay(&t.user, &ONE), Err(Ok(Error::TooMuch)));
    assert_eq!(
        t.lender.try_withdraw(&t.user, &ONE),
        Err(Ok(Error::TooMuch))
    );
    assert_eq!(t.lender.ltv_bps(), 5_000);
}
