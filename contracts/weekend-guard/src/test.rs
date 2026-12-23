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
    default_config, rules::DAY, Asset, AssetConfig, BandPolicy, Config, Error, PriceData, Verdict,
    WeekendGuard, WeekendGuardClient,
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
