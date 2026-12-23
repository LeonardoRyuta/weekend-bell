//! Contract tests. Synthetic data only: prices are made up and signed with the
//! public test key from `wb_pyth_sign`, verified by `wb_mock_verifier`.

use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger},
    Address, Bytes, BytesN, Env, Symbol,
};
use wb_pyth_sign::{self as signing, Feed, TEST_SECRET};

mod verifier {
    // The committed mock-verifier build (the same bytecode the demo deploys).
    soroban_sdk::contractimport!(file = "../mock-verifier/dist/wb_mock_verifier.wasm");
}

use crate::{
    default_config, rules::DAY, Asset, AssetConfig, BandPolicy, Closure, Config, Error, Mode,
    PriceData, Verdict, WeekendGuard, WeekendGuardClient,
};

// ----- a mock weekend-mark oracle (stands in for Weekend Bell's `lastprice`) -----

#[contracttype]
enum MockKey {
    Price(Asset),
    Broken,
}

#[contract]
pub struct MockMark;

#[contractimpl]
impl MockMark {
    pub fn set(env: Env, asset: Asset, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&MockKey::Price(asset), &PriceData { price, timestamp });
    }
    pub fn clear(env: Env, asset: Asset) {
        env.storage().instance().remove(&MockKey::Price(asset));
    }
    pub fn set_broken(env: Env, broken: bool) {
        env.storage().instance().set(&MockKey::Broken, &broken);
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        if env
            .storage()
            .instance()
            .get(&MockKey::Broken)
            .unwrap_or(false)
        {
            panic!("mark oracle down");
        }
        env.storage().instance().get(&MockKey::Price(asset))
    }
}

// ----- fixtures -----

/// 2026-12-18 00:00 UTC, a Friday.
const FRIDAY: u64 = 1_797_552_000;
const HOUR: u64 = 3_600;
/// Friday 21:00 UTC (US close in winter).
const FRI_CLOSE: u64 = FRIDAY + 21 * HOUR;
const SATURDAY_NOON: u64 = FRIDAY + DAY + 12 * HOUR;
const TSLA_FEED: u32 = 1435;
const QQQ_FEED: u32 = 1363;
/// $400.00000 with exponent -5 -> 4_000_000_000 at 7 decimals.
const REF_MANTISSA: i64 = 40_000_000;
const REF: i128 = 4_000_000_000;

struct T {
    env: Env,
    guard: WeekendGuardClient<'static>,
    mark: MockMarkClient<'static>,
    tsla: Address,
    qqq: Address,
}

fn other(env: &Env, s: &str) -> Asset {
    Asset::Other(Symbol::new(env, s))
}

fn setup_with(config: Option<Config>) -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(FRIDAY + 15 * HOUR);
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let verifier = env.register(verifier::WASM, (key,));
    let mark_id = env.register(MockMark, ());
    let admin = Address::generate(&env);
    let guard_id = env.register(WeekendGuard, (admin, verifier, mark_id.clone(), config));
    let guard = WeekendGuardClient::new(&env, &guard_id);
    let mark = MockMarkClient::new(&env, &mark_id);
    let tsla = Address::generate(&env);
    let qqq = Address::generate(&env);
    guard.set_asset(
        &tsla,
        &AssetConfig {
            feed_id: TSLA_FEED,
            mark_asset: other(&env, "TSLA"),
        },
    );
    guard.set_asset(
        &qqq,
        &AssetConfig {
            feed_id: QQQ_FEED,
            mark_asset: Asset::Stellar(qqq.clone()),
        },
    );
    T {
        env,
        guard,
        mark,
        tsla,
        qqq,
    }
}

fn setup() -> T {
    setup_with(None)
}

fn feed(feed_id: u32, price: i64, session: u16, publishers: u16) -> Feed {
    Feed {
        feed_id,
        price: Some(price),
        exponent: -5,
        publishers,
        session,
    }
}

fn signed(env: &Env, ts: u64, feeds: &[Feed]) -> Bytes {
    let payload = signing::encode_payload(ts * 1_000_000, signing::CHANNEL_200MS, feeds);
    Bytes::from_slice(env, &signing::sign_envelope(&TEST_SECRET, &payload))
}

fn tsla_update(env: &Env, ts: u64, mantissa: i64) -> Bytes {
    signed(env, ts, &[feed(TSLA_FEED, mantissa, 0, 10)])
}

impl T {
    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
    }
    fn st(&self) -> Asset {
        Asset::Stellar(self.tsla.clone())
    }
    /// Friday close reference stored at $400, then ledger at `now`.
    fn friday_ref(&self) {
        self.at(FRI_CLOSE);
        self.guard
            .refresh(&tsla_update(&self.env, FRI_CLOSE - 1, REF_MANTISSA));
    }
    fn set_mark(&self, price: i128) {
        let ts = self.env.ledger().timestamp();
        self.mark.set(&other(&self.env, "TSLA"), &price, &ts);
    }
    fn quote(&self) -> (Verdict, Option<PriceData>) {
        self.guard.quote(&self.st())
    }
}

fn pct(bps: i128) -> i128 {
    REF + REF * bps / 10_000
}

// ----- SEP-40 surface -----

#[test]
fn sep40_surface() {
    let t = setup();
    assert_eq!(t.guard.base(), other(&t.env, "USD"));
    assert_eq!(t.guard.decimals(), 7);
    assert_eq!(t.guard.resolution(), 300);
    let a = t.guard.assets();
    assert_eq!(a.len(), 2);
    assert_eq!(a.get(0).unwrap(), Asset::Stellar(t.tsla.clone()));
    // Unregistered and `Other` assets are unknown.
    assert_eq!(t.guard.lastprice(&other(&t.env, "TSLA")), None);
    assert_eq!(
        t.guard.quote(&Asset::Stellar(Address::generate(&t.env))).0,
        Verdict::UnknownAsset
    );
    assert_eq!(t.guard.prices(&t.st(), &5), None);
}

// ----- regular session -----

#[test]
fn regular_price_is_served_while_fresh() {
    let t = setup();
    let now = FRIDAY + 15 * HOUR;
    assert_eq!(
        t.guard.refresh(&tsla_update(&t.env, now - 2, 41_234_567)),
        1
    );
    let want = PriceData {
        price: 4_123_456_700,
        timestamp: now - 2,
    };
    assert_eq!(t.quote(), (Verdict::Regular, Some(want.clone())));
    assert_eq!(t.guard.lastprice(&t.st()), Some(want.clone()));
    // Exactly max_age old: still served. One second more: refused (Friday 15:05 is
    // a weekday, so there is no fallback).
    t.at(now - 2 + 300);
    assert_eq!(t.guard.lastprice(&t.st()), Some(want));
    t.at(now - 2 + 301);
    assert_eq!(t.quote(), (Verdict::StalePrice, None));
}

#[test]
fn weekday_overnight_is_refused() {
    let t = setup();
    t.at(FRIDAY - 2 * DAY + 20 * HOUR); // Wednesday close
    t.guard.refresh(&tsla_update(
        &t.env,
        FRIDAY - 2 * DAY + 20 * HOUR - 1,
        REF_MANTISSA,
    ));
    t.at(FRIDAY - DAY + 2 * HOUR); // Thursday 02:00 UTC
    assert_eq!(t.quote(), (Verdict::StalePrice, None));
    // Even with a weekend mark available, a weekday never uses it.
    t.set_mark(REF);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::NotWeekend))
    );
}

#[test]
fn refresh_rules() {
    let t = setup();
    let now = FRIDAY + 15 * HOUR;
    let e = &t.env;
    let r = |b: Bytes| t.guard.try_refresh(&b);
    // Wrong session (pre-market, post-market, overnight, closed).
    for s in 1..=4 {
        assert_eq!(
            r(signed(e, now, &[feed(TSLA_FEED, 1, s, 10)])),
            Err(Ok(Error::WrongSession))
        );
    }
    assert_eq!(
        r(signed(e, now, &[feed(TSLA_FEED, 1, 0, 2)])),
        Err(Ok(Error::TooFewPublishers))
    );
    assert_eq!(
        r(signed(e, now, &[feed(TSLA_FEED, -5, 0, 10)])),
        Err(Ok(Error::NoPrice))
    );
    let absent = Feed {
        price: None,
        ..feed(TSLA_FEED, 1, 0, 10)
    };
    assert_eq!(r(signed(e, now, &[absent])), Err(Ok(Error::NoPrice)));
    assert_eq!(
        r(signed(e, now, &[feed(9999, 1, 0, 10)])),
        Err(Ok(Error::WrongFeed))
    );
    assert_eq!(
        r(tsla_update(e, now + 61, 1)),
        Err(Ok(Error::FutureTimestamp))
    );
    assert_eq!(r(tsla_update(e, now + 60, 1)), Ok(Ok(1)));
    assert_eq!(r(tsla_update(e, now + 60, 2)), Err(Ok(Error::NotNewer)));
    assert_eq!(r(tsla_update(e, now - 10, 2)), Err(Ok(Error::NotNewer)));
    // Signed by another key, or garbage: the verifier rejects it.
    let payload = signing::encode_payload(now * 1_000_000, 3, &[feed(TSLA_FEED, 1, 0, 10)]);
    let forged = signing::sign_envelope(&[7u8; 32], &payload);
    assert_eq!(r(Bytes::from_slice(e, &forged)), Err(Ok(Error::BadPayload)));
    assert_eq!(
        r(Bytes::from_slice(e, &[1, 2, 3])),
        Err(Ok(Error::BadPayload))
    );
}

#[test]
fn one_message_updates_several_assets() {
    let t = setup();
    let now = FRIDAY + 15 * HOUR;
    let msg = signed(
        &t.env,
        now,
        &[
            feed(QQQ_FEED, 50_000_000, 0, 10),
            feed(TSLA_FEED, REF_MANTISSA, 0, 10),
        ],
    );
    assert_eq!(t.guard.refresh(&msg), 2);
    assert_eq!(t.guard.lastprice(&t.st()).unwrap().price, REF);
    assert_eq!(
        t.guard
            .lastprice(&Asset::Stellar(t.qqq.clone()))
            .unwrap()
            .price,
        5_000_000_000
    );
    // One good feed is enough; the bad one is skipped.
    let mixed = signed(
        &t.env,
        now + 1,
        &[
            feed(QQQ_FEED, 50_000_000, 1, 10),
            feed(TSLA_FEED, REF_MANTISSA, 0, 10),
        ],
    );
    assert_eq!(t.guard.refresh(&mixed), 1);
}

// ----- weekend routing -----

#[test]
fn weekend_serves_the_guarded_mark() {
    let t = setup();
    t.friday_ref();
    // Friday 21:30: Pyth regular price is stale, no snapshot yet.
    t.at(FRI_CLOSE + 1_800);
    assert_eq!(t.quote(), (Verdict::StaleMark, None));
    t.set_mark(pct(150)); // +1.5%
    let got = t.guard.refresh_mark(&t.tsla);
    assert_eq!(got.price, pct(150));
    assert_eq!(t.quote(), (Verdict::Weekend, Some(got.clone())));
    // The snapshot goes stale after mark_max_age.
    t.at(FRI_CLOSE + 1_800 + 3_600);
    assert_eq!(t.quote().0, Verdict::Weekend);
    t.at(FRI_CLOSE + 1_800 + 3_601);
    assert_eq!(t.quote(), (Verdict::StaleMark, None));
    // A keeper refreshes it on Saturday.
    t.at(SATURDAY_NOON);
    t.set_mark(pct(-100));
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, pct(-100));
    assert_eq!(t.quote().0, Verdict::Weekend);
}

#[test]
fn monday_open_switches_back_to_pyth() {
    let t = setup();
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(pct(100));
    t.guard.refresh_mark(&t.tsla);
    // Monday 14:30:00.2 UTC, first regular message: Pyth wins inside the window.
    let monday_open = FRIDAY + 3 * DAY + 14 * HOUR + 30 * 60;
    t.at(monday_open - 5);
    assert_eq!(t.guard.weekend_window(), Some(FRIDAY + 20 * HOUR));
    t.guard
        .refresh(&tsla_update(&t.env, monday_open - 6, 41_000_000));
    assert_eq!(t.quote().0, Verdict::Regular);
    assert_eq!(t.guard.lastprice(&t.st()).unwrap().price, 4_100_000_000);
}

#[test]
fn weekend_needs_a_fresh_reference() {
    let t = setup_with(Some(Config {
        ref_max_age: DAY,
        ..default_config()
    }));
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(REF);
    t.guard.refresh_mark(&t.tsla);
    assert_eq!(t.quote().0, Verdict::Weekend);
    // Sunday: the Friday reference is more than one day old.
    t.at(SATURDAY_NOON + DAY);
    assert_eq!(t.quote(), (Verdict::NoReference, None));
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::NoReference))
    );
    // No reference at all.
    let fresh = setup();
    fresh.at(SATURDAY_NOON);
    assert_eq!(fresh.quote(), (Verdict::NoReference, None));
}

#[test]
fn last_weekends_snapshot_is_never_served() {
    let t = setup_with(Some(Config {
        mark_max_age: 30 * DAY,
        ..default_config()
    }));
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(REF);
    t.guard.refresh_mark(&t.tsla);
    // Next Friday: new close reference, new window; old snapshot does not count.
    let next = FRI_CLOSE + 7 * DAY;
    t.at(next);
    t.guard
        .refresh(&tsla_update(&t.env, next - 1, REF_MANTISSA));
    t.at(next + 2 * HOUR);
    assert_eq!(t.quote(), (Verdict::StaleMark, None));
}

#[test]
fn mark_unavailable() {
    let t = setup();
    t.friday_ref();
    t.at(SATURDAY_NOON);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::MarkUnavailable))
    );
    t.set_mark(0);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::MarkUnavailable))
    );
    t.set_mark(REF);
    t.mark.set_broken(&true);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::MarkUnavailable))
    );
    let stranger = Address::generate(&t.env);
    assert_eq!(
        t.guard.try_refresh_mark(&stranger),
        Err(Ok(Error::UnknownAsset))
    );
}

#[test]
fn v3_style_stellar_mark_asset() {
    // QQQ is configured to ask the mark oracle for Asset::Stellar(token) (Weekend
    // Bell v3 with map_asset); TSLA for Asset::Other(symbol) (v2).
    let t = setup();
    t.at(FRI_CLOSE);
    t.guard.refresh(&signed(
        &t.env,
        FRI_CLOSE - 1,
        &[feed(QQQ_FEED, 50_000_000, 0, 10)],
    ));
    t.at(SATURDAY_NOON);
    let q = Asset::Stellar(t.qqq.clone());
    t.mark.set(&q, &5_050_000_000, &SATURDAY_NOON);
    assert_eq!(t.guard.refresh_mark(&t.qqq).price, 5_050_000_000);
    assert_eq!(t.guard.quote(&q).0, Verdict::Weekend);
}

// ----- move cap and band -----

#[test]
fn move_cap_and_min_interval() {
    let t = setup();
    t.friday_ref();
    t.at(SATURDAY_NOON);
    // The mark jumps 50% (thin market pushed in one transaction).
    t.set_mark(pct(5_000));
    let s1 = t.guard.refresh_mark(&t.tsla);
    assert_eq!(s1.price, pct(300)); // capped at +3% from the Friday reference
    let snap = t.guard.mark_snapshot(&t.tsla).unwrap();
    assert_eq!(snap.raw, pct(5_000));
    // Too soon for another step.
    t.at(SATURDAY_NOON + 299);
    assert_eq!(t.guard.try_refresh_mark(&t.tsla), Err(Ok(Error::TooSoon)));
    t.at(SATURDAY_NOON + 300);
    let s2 = t.guard.refresh_mark(&t.tsla);
    assert_eq!(s2.price, s1.price + s1.price * 300 / 10_000);
    // Moves inside the cap are taken as-is, in either direction.
    t.at(SATURDAY_NOON + 600);
    t.set_mark(s2.price - 1);
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, s2.price - 1);
}

#[test]
fn band_refuse_policy() {
    let t = setup(); // default: band 10%, Refuse
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(pct(5_000));
    // +3%, +6.09%, +9.27%: inside the band, served.
    for i in 0..3 {
        t.at(SATURDAY_NOON + i * 300);
        t.guard.refresh_mark(&t.tsla);
        assert_eq!(t.quote().0, Verdict::Weekend, "step {i}");
    }
    // +12.55%: outside the band, refused.
    t.at(SATURDAY_NOON + 900);
    t.guard.refresh_mark(&t.tsla);
    assert_eq!(t.quote(), (Verdict::Diverged, None));
    // The market comes back: served again.
    t.at(SATURDAY_NOON + 1_200);
    t.set_mark(pct(1_000));
    t.guard.refresh_mark(&t.tsla);
    assert_eq!(t.quote().0, Verdict::Weekend);
}

#[test]
fn band_clamp_policy() {
    let cfg = Config {
        policy: BandPolicy::Clamp,
        band_bps: 500,
        max_move_bps: 5_000,
        ..default_config()
    };
    let t = setup_with(Some(cfg));
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(pct(-2_000));
    t.guard.refresh_mark(&t.tsla);
    assert_eq!(
        t.quote(),
        (
            Verdict::WeekendClamped,
            Some(PriceData {
                price: pct(-500),
                timestamp: SATURDAY_NOON
            })
        )
    );
    t.at(SATURDAY_NOON + 300);
    t.set_mark(pct(800));
    t.guard.refresh_mark(&t.tsla);
    assert_eq!(t.guard.lastprice(&t.st()).unwrap().price, pct(500));
}

/// YieldBlox-style attack (Feb 2026): the collateral's price source is pushed 100x
/// in one transaction and the attacker borrows against it. Whatever the attacker
/// does to the mark, and however often they snapshot it, the guard never serves a
/// price outside the band.
#[test]
fn property_manipulation_is_bounded() {
    let mut seed: u64 = 0x9e37_79b9_7f4a_7c15;
    let mut rnd = |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    for policy in [BandPolicy::Refuse, BandPolicy::Clamp] {
        let cfg = Config {
            policy,
            ..default_config()
        };
        let t = setup_with(Some(cfg.clone()));
        t.friday_ref();
        let mut now = FRI_CLOSE + 600;
        let mut prev = REF;
        for _ in 0..150 {
            now += 1 + rnd(900);
            t.at(now);
            // Anything from 1/100x to 100x the reference.
            let mark = match rnd(4) {
                0 => REF * 100,
                1 => REF / 100,
                _ => REF / 2 + rnd(REF as u64) as i128,
            };
            t.set_mark(mark);
            match t.guard.try_refresh_mark(&t.tsla) {
                Ok(Ok(s)) => {
                    let step = (s.price - prev).abs() * 10_000;
                    assert!(step <= prev * cfg.max_move_bps as i128, "step too big");
                    prev = s.price;
                }
                Err(Ok(Error::TooSoon)) => {}
                other => panic!("unexpected {other:?}"),
            }
            let (v, p) = t.quote();
            if let Some(p) = p {
                assert!(
                    (p.price - REF).abs() * 10_000 <= REF * cfg.band_bps as i128,
                    "served {} outside band ({v:?})",
                    p.price
                );
            } else {
                assert!(matches!(v, Verdict::Diverged | Verdict::StaleMark));
                assert_eq!(
                    policy,
                    BandPolicy::Refuse,
                    "Clamp never refuses a fresh mark"
                );
            }
            if now > FRI_CLOSE + 2 * DAY {
                break;
            }
        }
    }
}

// ----- history (SEP-40 price / prices) -----

#[test]
fn history() {
    let t = setup();
    let base = FRIDAY + 15 * HOUR;
    for i in 0..40u64 {
        t.at(base + i * 10);
        t.guard
            .refresh(&tsla_update(&t.env, base + i * 10, REF_MANTISSA + i as i64));
    }
    let p = t.guard.prices(&t.st(), &3).unwrap();
    assert_eq!(p.len(), 3);
    assert_eq!(p.get(0).unwrap().timestamp, base + 390);
    assert_eq!(p.get(2).unwrap().timestamp, base + 370);
    assert_eq!(t.guard.prices(&t.st(), &100).unwrap().len(), 32);
    assert_eq!(
        t.guard.price(&t.st(), &(base + 375)).unwrap().timestamp,
        base + 370
    );
    assert_eq!(
        t.guard.price(&t.st(), &(base + 390)).unwrap().timestamp,
        base + 390
    );
    assert_eq!(t.guard.price(&t.st(), &(base + 10)), None); // rolled out
}

#[test]
fn refused_weekend_marks_are_not_recorded() {
    let cfg = Config {
        max_move_bps: 5_000,
        ..default_config()
    };
    let t = setup_with(Some(cfg));
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(pct(2_000));
    t.guard.refresh_mark(&t.tsla);
    assert_eq!(t.quote().0, Verdict::Diverged);
    let h = t.guard.prices(&t.st(), &10).unwrap();
    assert_eq!(h.len(), 1);
    assert_eq!(h.get(0).unwrap().timestamp, FRI_CLOSE - 1);
}

// ----- admin -----

#[test]
fn admin_config_validation_and_auth() {
    let t = setup();
    let bad = Config {
        band_bps: 0,
        ..default_config()
    };
    assert_eq!(t.guard.try_set_config(&bad), Err(Ok(Error::BadConfig)));
    let bad = Config {
        fri_close: DAY,
        ..default_config()
    };
    assert_eq!(t.guard.try_set_config(&bad), Err(Ok(Error::BadConfig)));
    let good = Config {
        band_bps: 700,
        ..default_config()
    };
    t.guard.set_config(&good);
    assert_eq!(t.guard.config(), good);
    t.guard.remove_asset(&t.qqq);
    assert_eq!(t.guard.assets().len(), 1);
    assert_eq!(
        t.guard.try_remove_asset(&t.qqq),
        Err(Ok(Error::UnknownAsset))
    );

    // Without auth, admin calls fail.
    let env = Env::default();
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let v = env.register(verifier::WASM, (key,));
    let m = env.register(MockMark, ());
    let admin = Address::generate(&env);
    let id = env.register(WeekendGuard, (admin, v, m, None::<Config>));
    let g = WeekendGuardClient::new(&env, &id);
    assert!(g.try_set_config(&default_config()).is_err());
    let tok = Address::generate(&env);
    assert!(g
        .try_set_asset(
            &tok,
            &AssetConfig {
                feed_id: 1,
                mark_asset: Asset::Stellar(tok.clone())
            }
        )
        .is_err());
}

#[test]
fn constructor_rejects_bad_config() {
    let env = Env::default();
    let a = Address::generate(&env);
    let bad = Config {
        max_move_bps: 0,
        ..default_config()
    };
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(WeekendGuard, (a.clone(), a.clone(), a.clone(), Some(bad)));
    }));
    assert!(r.is_err());
}

// ----- budget -----

#[test]
fn budget() {
    let t = setup();
    let now = FRIDAY + 15 * HOUR;
    let msg = tsla_update(&t.env, now, REF_MANTISSA);
    t.env.cost_estimate().budget().reset_default();
    t.guard.refresh(&msg);
    let refresh = t.env.cost_estimate().budget().cpu_instruction_cost();
    t.env.cost_estimate().budget().reset_default();
    t.guard.lastprice(&t.st());
    let last_regular = t.env.cost_estimate().budget().cpu_instruction_cost();

    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(pct(100));
    t.env.cost_estimate().budget().reset_default();
    t.guard.refresh_mark(&t.tsla);
    let snap = t.env.cost_estimate().budget().cpu_instruction_cost();
    t.env.cost_estimate().budget().reset_default();
    t.guard.lastprice(&t.st());
    let last_weekend = t.env.cost_estimate().budget().cpu_instruction_cost();
    std::println!(
        "cpu insns: refresh {refresh}, lastprice(regular) {last_regular}, \
         refresh_mark {snap}, lastprice(weekend) {last_weekend}"
    );
    // Network limit is 100M per transaction; lastprice must be cheap enough to be
    // called by a pool for every reserve.
    assert!(refresh < 10_000_000);
    assert!(snap < 5_000_000);
    assert!(last_regular < 1_000_000);
    assert!(last_weekend < 1_000_000);
}

// ----- v2: Hold mode, market closures, fixed prices -----

/// Blend v2's `Pool::load_price` (blend-contracts-v2 `pool/src/pool/pool.rs`):
/// `lastprice(Asset::Stellar(asset)).unwrap_optimized()`, then `InvalidPrice` when
/// `timestamp + 24 h < now` or `price <= 0`.
fn blend_load_price(t: &T, asset: &Asset) -> Result<i128, &'static str> {
    let Some(p) = t.guard.lastprice(asset) else {
        return Err("unwrap on None (the whole transaction reverts)");
    };
    if p.timestamp + 24 * HOUR < t.env.ledger().timestamp() || p.price <= 0 {
        return Err("InvalidPrice");
    }
    Ok(p.price)
}

fn hold() -> T {
    let t = setup();
    t.guard.set_mode(&Mode::Hold);
    t
}

/// Thursday 2026-12-24 (early close at 13:00 ET = 18:00 UTC) and Christmas Day.
const XMAS_EVE: u64 = FRIDAY + 6 * DAY;
const XMAS_CLOSE: u64 = XMAS_EVE + 18 * HOUR;
const XMAS_WEEKEND: u64 = FRIDAY + 7 * DAY + 20 * HOUR;

#[test]
fn mode_defaults_to_strict_and_is_admin_set() {
    let t = setup();
    assert_eq!(t.guard.mode(), Mode::Strict);
    t.guard.set_mode(&Mode::Hold);
    assert_eq!(t.guard.mode(), Mode::Hold);
    assert_eq!(t.guard.closures().len(), 0);
    // Without auth the v2 admin calls fail too.
    let env = Env::default();
    let a = Address::generate(&env);
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let v = env.register(verifier::WASM, (key,));
    let id = env.register(WeekendGuard, (a.clone(), v, a.clone(), None::<Config>));
    let g = WeekendGuardClient::new(&env, &id);
    assert!(g.try_set_mode(&Mode::Hold).is_err());
    assert!(g.try_set_closures(&soroban_sdk::vec![&env]).is_err());
    assert!(g.try_set_fixed_price(&a, &10_000_000).is_err());
}

#[test]
fn weeknight_strict_refuses_but_hold_serves_the_close_with_its_true_timestamp() {
    let t = setup();
    let wed_close = FRIDAY - 2 * DAY + 21 * HOUR;
    t.at(wed_close);
    t.guard
        .refresh(&tsla_update(&t.env, wed_close - 1, REF_MANTISSA));
    let close = PriceData {
        price: REF,
        timestamp: wed_close - 1,
    };
    // Thursday 02:00 UTC: v1 behaviour, and what Blend does with it.
    t.at(FRIDAY - DAY + 2 * HOUR);
    assert_eq!(t.quote(), (Verdict::StalePrice, None));
    assert!(blend_load_price(&t, &t.st()).is_err());
    // Hold: Wednesday's close, stamped with Wednesday's time.
    t.guard.set_mode(&Mode::Hold);
    assert_eq!(t.quote(), (Verdict::Held, Some(close.clone())));
    assert_eq!(blend_load_price(&t, &t.st()), Ok(REF));
    // Blend's own 24 h rule takes over: still fine at 24 h, refused one second later.
    // The guard keeps answering; the consumer decides.
    t.at(close.timestamp + 24 * HOUR);
    assert_eq!(blend_load_price(&t, &t.st()), Ok(REF));
    t.at(close.timestamp + 24 * HOUR + 1);
    assert_eq!(blend_load_price(&t, &t.st()), Err("InvalidPrice"));
    assert_eq!(t.quote(), (Verdict::Held, Some(close)));
    // The next regular message wins at once.
    let thu = FRIDAY - DAY + 15 * HOUR;
    t.at(thu);
    t.guard.refresh(&tsla_update(&t.env, thu - 1, 41_000_000));
    assert_eq!(t.quote().0, Verdict::Regular);
    assert_eq!(blend_load_price(&t, &t.st()), Ok(4_100_000_000));
}

#[test]
fn hold_never_invents_a_price() {
    // No served price yet: Hold has nothing to hold.
    let t = hold();
    t.at(FRIDAY - DAY + 2 * HOUR);
    assert_eq!(t.quote(), (Verdict::StalePrice, None));
    t.at(SATURDAY_NOON);
    assert_eq!(t.quote(), (Verdict::NoReference, None));
    // Unknown assets stay unknown.
    assert_eq!(
        t.guard.quote(&Asset::Stellar(Address::generate(&t.env))),
        (Verdict::UnknownAsset, None)
    );
    assert_eq!(t.guard.lastprice(&other(&t.env, "TSLA")), None);
    // One asset's price is never held for another.
    t.friday_ref();
    t.at(SATURDAY_NOON);
    assert_eq!(
        t.guard.quote(&Asset::Stellar(t.qqq.clone())),
        (Verdict::NoReference, None)
    );
}

#[test]
fn weekend_hold_covers_stale_and_refused_marks_with_the_last_good_snapshot() {
    let t = hold();
    t.friday_ref();
    // Friday 21:30, no snapshot yet: Friday's close is held.
    t.at(FRI_CLOSE + 1_800);
    assert_eq!(
        t.quote(),
        (
            Verdict::Held,
            Some(PriceData {
                price: REF,
                timestamp: FRI_CLOSE - 1
            })
        )
    );
    t.set_mark(pct(200));
    let good = t.guard.refresh_mark(&t.tsla);
    assert_eq!(t.quote(), (Verdict::Weekend, Some(good.clone())));
    // The snapshot goes stale (keeper missed a beat): held with its own timestamp.
    t.at(FRI_CLOSE + 1_800 + 3_601);
    assert_eq!(t.quote(), (Verdict::Held, Some(good.clone())));
    // Pushes walk the snapshot out of the band (+2%, +5.1%, +8.2%, +11.5%). The refused
    // ones are never served; Hold serves the last in-band snapshot instead.
    let mut last_in_band = good;
    for i in 1..=4u64 {
        t.at(SATURDAY_NOON + i * 600);
        t.set_mark(REF * 100);
        let snap = t.guard.refresh_mark(&t.tsla);
        let (v, p) = t.quote();
        if v == Verdict::Weekend {
            last_in_band = p.clone().unwrap();
            assert_eq!(last_in_band, snap);
        } else {
            assert_eq!(v, Verdict::Held);
            assert_eq!(p, Some(last_in_band.clone()));
        }
        assert!(!crate::rules::diverges(p.unwrap().price, REF, 1_000));
    }
    assert_eq!(t.quote().0, Verdict::Held);
    // 1.02 * 1.03 * 1.03 = +8.2%, the third step; the fourth (+11.5%) was refused.
    assert_eq!(last_in_band.price, 4_328_472_000);
}

#[test]
fn hold_keeps_the_caps_under_a_100x_push_for_a_whole_weekend() {
    for policy in [BandPolicy::Refuse, BandPolicy::Clamp] {
        let t = setup_with(Some(Config {
            policy,
            ..default_config()
        }));
        t.guard.set_mode(&Mode::Hold);
        t.friday_ref();
        let mut prev = REF;
        let mut now = FRI_CLOSE + 300;
        let end = FRIDAY + 3 * DAY + 14 * HOUR;
        while now < end {
            t.at(now);
            t.set_mark(if (now / 300) & 1 == 0 { REF * 100 } else { 1 });
            let _ = t.guard.try_refresh_mark(&t.tsla);
            let p = t
                .guard
                .lastprice(&t.st())
                .expect("Hold never returns None here");
            assert!(
                !crate::rules::diverges(p.price, REF, 1_000),
                "{policy:?} {now}"
            );
            // Served prices move at most one 3% step (plus rounding) between reads.
            assert!(
                (p.price - prev).abs() * 10_000 <= prev * 300 + 10_000,
                "{now}"
            );
            prev = p.price;
            now += 1_800;
        }
    }
}

#[test]
fn monday_handoff_strict_gap_hold_bridges_then_pyth_wins() {
    let t = hold();
    t.friday_ref();
    let monday = FRIDAY + 3 * DAY;
    t.at(monday + 14 * HOUR + 25 * 60);
    t.set_mark(pct(-300));
    let last = t.guard.refresh_mark(&t.tsla);
    // 14:30 the window closes; the first regular message is late (14:36).
    t.at(monday + 14 * HOUR + 31 * 60);
    assert_eq!(t.guard.weekend_window(), None);
    assert_eq!(t.quote(), (Verdict::Held, Some(last.clone())));
    t.guard.set_mode(&Mode::Strict);
    assert_eq!(t.quote(), (Verdict::StalePrice, None));
    t.guard.set_mode(&Mode::Hold);
    // The regular session takes over as soon as Pyth is fresh, even if it is lower.
    let open = monday + 14 * HOUR + 36 * 60;
    t.at(open);
    t.guard.refresh(&tsla_update(&t.env, open - 1, 38_500_000));
    let pyth = PriceData {
        price: 3_850_000_000,
        timestamp: open - 1,
    };
    assert_eq!(t.quote(), (Verdict::Regular, Some(pyth.clone())));
    // Monday night: the newest served price is the Pyth one, not the weekend mark.
    t.at(monday + DAY + 2 * HOUR);
    assert_eq!(t.quote(), (Verdict::Held, Some(pyth)));
    assert_eq!(t.guard.prices(&t.st(), &3).unwrap().len(), 3);
}

#[test]
fn christmas_closure_joins_the_weekend() {
    let t = hold();
    // Thursday 24 Dec early close: the last regular price is the reference.
    t.at(XMAS_CLOSE);
    t.guard
        .refresh(&tsla_update(&t.env, XMAS_CLOSE - 1, REF_MANTISSA));
    // Without a closure, Christmas Day is an ordinary weekday: no snapshots.
    let xmas_noon = FRIDAY + 7 * DAY + 12 * HOUR;
    t.at(xmas_noon);
    assert_eq!(t.guard.weekend_window(), None);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::NotWeekend))
    );
    assert_eq!(t.quote().0, Verdict::Held); // still priced, from Thursday's close
    t.guard.set_closures(&soroban_sdk::vec![
        &t.env,
        Closure {
            start: XMAS_CLOSE,
            end: XMAS_WEEKEND
        }
    ]);
    // Thursday evening, Christmas Day and the weekend are one window.
    for at in [
        XMAS_CLOSE,
        XMAS_CLOSE + 6 * HOUR,
        xmas_noon,
        XMAS_WEEKEND,
        XMAS_WEEKEND + DAY,
    ] {
        t.at(at);
        assert_eq!(t.guard.weekend_window(), Some(XMAS_CLOSE), "{at}");
    }
    t.at(XMAS_CLOSE - 1);
    assert_eq!(t.guard.weekend_window(), None);
    // The forecast is served on Christmas Day, and the cap chain carries on.
    t.at(xmas_noon);
    t.set_mark(pct(250));
    let a = t.guard.refresh_mark(&t.tsla);
    assert_eq!(t.quote(), (Verdict::Weekend, Some(a.clone())));
    t.at(XMAS_WEEKEND + HOUR);
    t.set_mark(pct(900));
    let b = t.guard.refresh_mark(&t.tsla);
    // Capped from Christmas Day's snapshot (+3% of it), not from the reference.
    assert_eq!(b.price, a.price + a.price * 300 / 10_000);
    assert_eq!(t.quote(), (Verdict::Weekend, Some(b)));
    // Monday 28 Dec 14:30 the joined window ends.
    t.at(FRIDAY + 10 * DAY + 14 * HOUR + 30 * 60);
    assert_eq!(t.guard.weekend_window(), None);
}

#[test]
fn a_weekday_holiday_on_its_own_and_closure_validation() {
    let t = hold();
    let wed = FRIDAY - 2 * DAY;
    let c = Closure {
        start: wed - 3 * HOUR,
        end: wed + DAY + 14 * HOUR + 30 * 60,
    };
    t.guard.set_closures(&soroban_sdk::vec![&t.env, c]);
    t.at(wed + 12 * HOUR);
    assert_eq!(t.guard.weekend_window(), Some(c.start));
    t.at(c.end);
    assert_eq!(t.guard.weekend_window(), None);
    let bad = |v: soroban_sdk::Vec<Closure>| t.guard.try_set_closures(&v);
    assert_eq!(
        bad(soroban_sdk::vec![&t.env, Closure { start: 5, end: 5 }]),
        Err(Ok(Error::BadConfig))
    );
    assert_eq!(
        bad(soroban_sdk::vec![
            &t.env,
            Closure {
                start: 0,
                end: 7 * DAY + 1
            }
        ]),
        Err(Ok(Error::BadConfig))
    );
    let mut many = soroban_sdk::Vec::new(&t.env);
    for i in 0..17u64 {
        many.push_back(Closure {
            start: i * DAY,
            end: i * DAY + HOUR,
        });
    }
    assert_eq!(bad(many.clone()), Err(Ok(Error::BadConfig)));
    many.pop_back();
    t.guard.set_closures(&many);
    assert_eq!(t.guard.closures().len(), 16);
    t.guard.set_closures(&soroban_sdk::vec![&t.env]);
    assert_eq!(t.guard.closures().len(), 0);
}

#[test]
fn fixed_price_assets() {
    let t = hold();
    let usdc = Address::generate(&t.env);
    let one = 10_000_000i128; // $1.0000000
    t.guard.set_fixed_price(&usdc, &one);
    let a = Asset::Stellar(usdc.clone());
    assert_eq!(t.guard.fixed_price(&usdc), Some(one));
    assert_eq!(t.guard.assets().len(), 3);
    assert_eq!(t.guard.assets().get(2).unwrap(), a);
    for at in [
        FRIDAY + 15 * HOUR,
        FRI_CLOSE + HOUR,
        SATURDAY_NOON,
        XMAS_EVE + 2 * HOUR,
    ] {
        t.at(at);
        let want = PriceData {
            price: one,
            timestamp: at,
        };
        assert_eq!(t.guard.quote(&a), (Verdict::Fixed, Some(want.clone())));
        assert_eq!(t.guard.lastprice(&a), Some(want.clone()));
        assert_eq!(blend_load_price(&t, &a), Ok(one));
        assert_eq!(
            t.guard.price(&a, &(at - 5)),
            Some(PriceData {
                price: one,
                timestamp: at - 5
            })
        );
        assert_eq!(
            t.guard.prices(&a, &4),
            Some(soroban_sdk::vec![&t.env, want])
        );
        assert_eq!(t.guard.prices(&a, &0), None);
    }
    // Not a feed asset: no snapshots, no Pyth.
    assert_eq!(
        t.guard.try_refresh_mark(&usdc),
        Err(Ok(Error::UnknownAsset))
    );
    assert_eq!(t.guard.asset_config(&usdc), None);
    // Re-pricing works; bad prices and feed tokens are refused.
    t.guard.set_fixed_price(&usdc, &9_990_000);
    assert_eq!(t.guard.lastprice(&a).unwrap().price, 9_990_000);
    assert_eq!(t.guard.assets().len(), 3);
    assert_eq!(
        t.guard.try_set_fixed_price(&usdc, &0),
        Err(Ok(Error::BadConfig))
    );
    assert_eq!(
        t.guard.try_set_fixed_price(&t.tsla, &one),
        Err(Ok(Error::BadConfig))
    );
    assert!(t
        .guard
        .try_set_asset(
            &usdc,
            &AssetConfig {
                feed_id: 1,
                mark_asset: other(&t.env, "USDC")
            }
        )
        .is_err());
    // remove_asset drops it completely.
    t.guard.remove_asset(&usdc);
    assert_eq!(t.guard.fixed_price(&usdc), None);
    assert_eq!(t.guard.quote(&a), (Verdict::UnknownAsset, None));
    assert_eq!(t.guard.assets().len(), 2);
    t.guard.extend_ttl();
}

#[test]
fn hold_budget() {
    let t = hold();
    t.friday_ref();
    t.at(FRIDAY + 4 * DAY + 2 * HOUR); // Tuesday night: held
    t.guard.set_closures(&soroban_sdk::vec![
        &t.env,
        Closure {
            start: XMAS_CLOSE,
            end: XMAS_WEEKEND
        }
    ]);
    t.env.cost_estimate().budget().reset_default();
    assert_eq!(t.quote().0, Verdict::Held);
    let held = t.env.cost_estimate().budget().cpu_instruction_cost();
    std::println!("cpu insns: lastprice(held, 1 closure) {held}");
    assert!(held < 1_000_000);
}
