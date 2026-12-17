//! Shared test environment: token, mock verifier, contract and three funded users.

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, Symbol, Vec,
};

use super::fixtures::{self, Fixture};
use super::mock_pyth::{self, MockPyth};
use crate::{WeekendBell, WeekendBellClient};

/// One token in base units.
pub const ONE: i128 = 10_000_000;
/// Default liquidity: 100 tokens.
pub const B: i128 = 100 * ONE;
pub const FEE_BPS: u32 = 100;
/// Trading window used by tests (seconds from creation to close).
pub const WINDOW: u64 = 600;

pub struct Ctx {
    pub env: Env,
    pub wb: WeekendBellClient<'static>,
    pub token: TokenClient<'static>,
    pub admin: Address,
    pub funder: Address,
    pub alice: Address,
    pub bob: Address,
    pub carol: Address,
}

pub fn default_edges(env: &Env) -> Vec<i32> {
    vec![env, -600, -400, -250, -150, -50, 50, 150, 250, 400, 600]
}

pub fn default_prior(env: &Env) -> Vec<u32> {
    vec![
        env, 100, 200, 600, 1000, 1500, 3200, 1500, 1000, 500, 250, 150,
    ]
}

/// Recovers the Pyth trusted signer from a genuine archived message.
pub fn pyth_signer(env: &Env) -> BytesN<33> {
    let fx = fixtures::load("TSLA_2026-01-05");
    let (_, key) = mock_pyth::recover(env, &fx.reference.bytes(env)).unwrap();
    let h = hex::encode(key.to_array());
    assert!(
        h.starts_with("03a4380f") && h.ends_with("155b"),
        "unexpected signer {h}"
    );
    key
}

impl Ctx {
    /// Ledger time is set to `now` (seconds).
    pub fn new(now: u64) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(now);
        let admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let pyth = env.register(MockPyth, (pyth_signer(&env),));
        let wb_id = env.register(WeekendBell, (admin.clone(), sac.address(), pyth));
        Self::finish(env, wb_id, sac.address(), admin)
    }

    /// Wraps an already registered contract (used by the Wasm budget test).
    /// Registers the TSLA, QQQ and VOO feeds.
    pub fn finish(env: Env, wb_id: Address, token: Address, admin: Address) -> Self {
        let mint = StellarAssetClient::new(&env, &token);
        let users: std::vec::Vec<Address> = (0..4).map(|_| Address::generate(&env)).collect();
        for u in &users {
            mint.mint(u, &(1_000_000 * ONE));
        }
        let wb = WeekendBellClient::new(&env, &wb_id);
        for (sym, feed) in [("TSLA", 1435u32), ("QQQ", 1363), ("VOO", 1472)] {
            wb.set_feed(&Symbol::new(&env, sym), &feed);
        }
        Ctx {
            wb,
            admin,
            token: TokenClient::new(&env, &token),
            funder: users[0].clone(),
            alice: users[1].clone(),
            bob: users[2].clone(),
            carol: users[3].clone(),
            env,
        }
    }

    /// A context for replaying `fx`: ledger time just after the real open, as the
    /// keeper's `replay` does.
    pub fn for_fixture(fx: &Fixture) -> Self {
        Self::new(fx.open.ts_us / 1_000_000 + 100)
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    pub fn advance(&self, secs: u64) {
        let t = self.now() + secs;
        self.env.ledger().set_timestamp(t);
    }

    /// A context for a live (non-replay) market on `fx`: ledger time just after
    /// the Friday reference.
    pub fn live_for_fixture(fx: &Fixture) -> Self {
        Self::new(fx.reference.ts_us / 1_000_000 + 100)
    }

    /// Creates the replay market for `fx`, closing `WINDOW` seconds from now.
    pub fn create(&self, fx: &Fixture) -> u32 {
        self.create_with_open(fx, fx.open.ts_us)
    }

    /// Creates a live market for `fx` that closes one hour before the open.
    pub fn create_live(&self, fx: &Fixture) -> u32 {
        let env = &self.env;
        self.wb.create_market(
            &self.funder,
            &Symbol::new(env, &fx.symbol),
            &fx.feed_id,
            &fx.reference.bytes(env),
            &fx.reference.ts_us,
            &fx.open.ts_us,
            &(fx.open.ts_us / 1_000_000 - 3_600),
            &B,
            &FEE_BPS,
            &default_edges(env),
            &default_prior(env),
            &false,
            &None,
        )
    }

    /// Moves ledger time to the fixture's real open (after a live market's close).
    pub fn to_open(&self, fx: &Fixture) {
        self.env.ledger().set_timestamp(fx.open.ts_us / 1_000_000);
    }

    pub fn create_with_open(&self, fx: &Fixture, open_ts_us: u64) -> u32 {
        let env = &self.env;
        self.wb.create_market(
            &self.funder,
            &Symbol::new(env, &fx.symbol),
            &fx.feed_id,
            &fx.reference.bytes(env),
            &fx.reference.ts_us,
            &open_ts_us,
            &(self.now() + WINDOW),
            &B,
            &FEE_BPS,
            &default_edges(env),
            &default_prior(env),
            &true,
            &None,
        )
    }

    /// Advances past the trading cutoff.
    pub fn close(&self) {
        self.advance(WINDOW);
    }

    /// An 11-entry vector with `amount` in bucket `i`.
    pub fn one(&self, i: u32, amount: i128) -> Vec<i128> {
        let mut v = crate::storage::zeros(&self.env);
        v.set(i, amount);
        v
    }

    pub fn balance(&self, a: &Address) -> i128 {
        self.token.balance(a)
    }
}
