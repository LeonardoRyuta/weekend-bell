//! The adapter against the committed Weekend Bell v3 build: it passes a push
//! straight through (that is the point of the demo).

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Bytes, BytesN, Env, Symbol,
};
use wb_pyth_sign::{self as signing, Feed, TEST_SECRET};

use crate::{Asset, RawForecastOracle, RawForecastOracleClient, ONE_USD};

mod verifier {
    soroban_sdk::contractimport!(file = "../mock-verifier/dist/wb_mock_verifier.wasm");
}

#[allow(clippy::too_many_arguments)]
mod bell {
    soroban_sdk::contractimport!(file = "../weekend-bell/dist/weekend_bell.wasm");
}

const FRI_CLOSE: u64 = 1_797_552_000 + 21 * 3_600;
const FEED: u32 = 1435;

fn signed(env: &Env, ts: u64, mantissa: i64) -> Bytes {
    let feeds = [Feed {
        feed_id: FEED,
        price: Some(mantissa),
        exponent: -5,
        publishers: 10,
        session: 0,
    }];
    let payload = signing::encode_payload(ts * 1_000_000, signing::CHANNEL_200MS, &feeds);
    Bytes::from_slice(env, &signing::sign_envelope(&TEST_SECRET, &payload))
}

#[test]
fn passes_the_raw_forecast_through_and_prices_the_stablecoin_at_one_dollar() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(FRI_CLOSE + 40);
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let pyth = env.register(verifier::WASM, (key,));
    let bell_id = env.register(bell::WASM, (admin.clone(), sac.address(), pyth));
    let b = bell::Client::new(&env, &bell_id);
    let stock = Address::generate(&env);
    let sym = Symbol::new(&env, "SYN");
    b.set_feed(&sym, &FEED);
    b.map_asset(&stock, &sym);
    soroban_sdk::token::StellarAssetClient::new(&env, &sac.address())
        .mint(&admin, &(1_000_000 * ONE_USD));
    let open = FRI_CLOSE + 2 * 86_400;
    let edges = soroban_sdk::vec![&env, -2000, -600, -250, 0, 250, 600, 2000];
    let prior = soroban_sdk::vec![&env, 300, 900, 1_800, 2_000, 2_000, 1_800, 900, 300];
    let id = b.create_market(
        &admin,
        &sym,
        &FEED,
        &signed(&env, FRI_CLOSE - 1, 10_000_000),
        &((FRI_CLOSE - 1) * 1_000_000),
        &(open * 1_000_000),
        &(open - 3_600),
        &(300 * ONE_USD),
        &100,
        &edges,
        &prior,
        &false,
        &None,
    );
    let usd = Address::generate(&env);
    let raw = env.register(RawForecastOracle, (bell_id.clone(), usd.clone()));
    let o = RawForecastOracleClient::new(&env, &raw);
    let st = Asset::Stellar(stock.clone());
    assert_eq!(o.decimals(), 7);
    assert_eq!(o.base(), Asset::Other(Symbol::new(&env, "USD")));
    assert_eq!(o.bell(), bell_id);
    assert!(o.assets().contains(Asset::Stellar(usd.clone())));
    let before = o.lastprice(&st).unwrap();
    // A push moves the adapter at once, by the whole push.
    let push = b.mark_cost(&id, &2_000);
    let mut shares = soroban_sdk::Vec::new(&env);
    for i in 0..8 {
        shares.push_back(if i == push.bucket { push.shares } else { 0 });
    }
    env.ledger().set_timestamp(FRI_CLOSE + 100);
    b.buy(&admin, &id, &shares, &i128::MAX);
    let after = o.lastprice(&st).unwrap();
    assert_eq!(after.price, push.mark_after);
    assert!(
        after.price * 10_000 >= before.price * 11_900,
        "{before:?} {after:?}"
    );
    assert_eq!(o.price(&st, &(FRI_CLOSE + 50)).unwrap(), before);
    assert_eq!(o.prices(&st, &2).unwrap().len(), 2);
    // The stablecoin is $1, stamped now.
    let u = o.lastprice(&Asset::Stellar(usd.clone())).unwrap();
    assert_eq!((u.price, u.timestamp), (ONE_USD, FRI_CLOSE + 100));
    assert_eq!(o.prices(&Asset::Stellar(usd), &0), None);
}
