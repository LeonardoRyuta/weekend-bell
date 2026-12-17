extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

use crate::{Error, Faucet, FaucetClient, COOLDOWN_SECS, DEFAULT_AMOUNT};

struct Ctx {
    env: Env,
    f: FaucetClient<'static>,
    token: TokenClient<'static>,
    admin: Address,
}

fn setup(fund: i128) -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let id = env.register(Faucet, (admin.clone(), sac.address()));
    if fund > 0 {
        StellarAssetClient::new(&env, &sac.address()).mint(&id, &fund);
    }
    Ctx {
        f: FaucetClient::new(&env, &id),
        token: TokenClient::new(&env, &sac.address()),
        admin,
        env,
    }
}

#[test]
fn drip_needs_recipient_auth_and_pays() {
    let c = setup(10 * DEFAULT_AMOUNT);
    let user = Address::generate(&c.env);
    assert_eq!(c.f.drip(&user), DEFAULT_AMOUNT);
    let signers: std::vec::Vec<Address> = c.env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert_eq!(signers, std::vec![user.clone()]);
    assert_eq!(c.token.balance(&user), DEFAULT_AMOUNT);
}

#[test]
fn rate_limited_per_address_for_24h() {
    let c = setup(10 * DEFAULT_AMOUNT);
    let a = Address::generate(&c.env);
    let b = Address::generate(&c.env);
    c.f.drip(&a);
    assert_eq!(c.f.try_drip(&a), Err(Ok(Error::TooSoon)));
    assert_eq!(c.f.next_drip(&a), 1_800_000_000 + COOLDOWN_SECS);
    assert_eq!(c.f.drip(&b), DEFAULT_AMOUNT);
    c.env
        .ledger()
        .set_timestamp(1_800_000_000 + COOLDOWN_SECS - 1);
    assert_eq!(c.f.try_drip(&a), Err(Ok(Error::TooSoon)));
    c.env.ledger().set_timestamp(1_800_000_000 + COOLDOWN_SECS);
    assert_eq!(c.f.next_drip(&a), 0);
    assert_eq!(c.f.drip(&a), DEFAULT_AMOUNT);
    assert_eq!(c.token.balance(&a), 2 * DEFAULT_AMOUNT);
}

#[test]
fn empty_and_partial_balance() {
    let c = setup(0);
    let a = Address::generate(&c.env);
    assert_eq!(c.f.try_drip(&a), Err(Ok(Error::Empty)));
    let c = setup(DEFAULT_AMOUNT / 2);
    let a = Address::generate(&c.env);
    assert_eq!(c.f.drip(&a), DEFAULT_AMOUNT / 2);
    let b = Address::generate(&c.env);
    assert_eq!(c.f.try_drip(&b), Err(Ok(Error::Empty)));
}

#[test]
fn admin_set_amount_and_withdraw() {
    let c = setup(10 * DEFAULT_AMOUNT);
    c.f.set_amount(&5);
    let signers: std::vec::Vec<Address> = c.env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert_eq!(signers, std::vec![c.admin.clone()]);
    assert_eq!(c.f.amount(), 5);
    assert_eq!(c.f.try_set_amount(&0), Err(Ok(Error::BadAmount)));
    let a = Address::generate(&c.env);
    assert_eq!(c.f.drip(&a), 5);
    let to = Address::generate(&c.env);
    c.f.withdraw(&to, &DEFAULT_AMOUNT);
    let signers: std::vec::Vec<Address> = c.env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert_eq!(signers, std::vec![c.admin.clone()]);
    assert_eq!(c.token.balance(&to), DEFAULT_AMOUNT);
    assert_eq!(c.f.try_withdraw(&to, &-1), Err(Ok(Error::BadAmount)));
}

#[test]
#[should_panic]
fn drip_without_auth_fails() {
    let c = setup(10 * DEFAULT_AMOUNT);
    c.env.set_auths(&[]);
    let a = Address::generate(&c.env);
    c.f.drip(&a);
}
