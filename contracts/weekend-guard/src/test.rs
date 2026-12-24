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
    default_config, rules, rules::DAY, Asset, AssetConfig, BandPolicy, Closure, CocConfig, Config,
    Error, Mode, PriceData, Verdict, WeekendGuard, WeekendGuardClient,
};

mod proptests;

// ----- a mock weekend-mark oracle (stands in for Weekend Bell's mark history) -----

#[contracttype]
enum MockKey {
    History(Asset),
    Broken,
}

/// Keeps an append-only mark history per asset, like Weekend Bell v3, and serves
/// SEP-40 `prices` (newest first) and `lastprice`.
#[contract]
pub struct MockMark;

#[contractimpl]
impl MockMark {
    /// Appends a point.
    pub fn set(env: Env, asset: Asset, price: i128, timestamp: u64) {
        let mut h = Self::history(env.clone(), asset.clone());
        h.push_back(PriceData { price, timestamp });
        while h.len() > 32 {
            h.pop_front();
        }
        env.storage().instance().set(&MockKey::History(asset), &h);
    }
    pub fn set_broken(env: Env, broken: bool) {
        env.storage().instance().set(&MockKey::Broken, &broken);
    }
    pub fn history(env: Env, asset: Asset) -> soroban_sdk::Vec<PriceData> {
        env.storage()
            .instance()
            .get(&MockKey::History(asset))
            .unwrap_or(soroban_sdk::Vec::new(&env))
    }
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<soroban_sdk::Vec<PriceData>> {
        if env
            .storage()
            .instance()
            .get(&MockKey::Broken)
            .unwrap_or(false)
        {
            panic!("mark oracle down");
        }
        let h = Self::history(env.clone(), asset);
        if h.is_empty() || records == 0 {
            return None;
        }
        let mut out = soroban_sdk::Vec::new(&env);
        let mut i = h.len();
        while i > 0 && out.len() < records {
            i -= 1;
            out.push_back(h.get_unchecked(i));
        }
        Some(out)
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        Self::history(env, asset).last()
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
    /// The TSLA mark moves to `price` one averaging period ago (so `refresh_mark`
    /// now averages exactly `price`).
    fn set_mark(&self, price: i128) {
        let ts = self.env.ledger().timestamp() - crate::DEFAULT_MARK_TWAP;
        self.mark.set(&other(&self.env, "TSLA"), &price, &ts);
    }
    /// The TSLA mark moves to `price` at ledger time `ts`.
    fn mark_at(&self, price: i128, ts: u64) {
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
    t.mark.set(&q, &5_050_000_000, &(SATURDAY_NOON - 300));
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

// ----- v2.1: a time-weighted mark, the window rule -----

#[test]
fn a_push_in_the_same_transaction_has_no_weight() {
    let t = setup();
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(pct(100)); // +1% since noon - 300
                          // A push stamped now (a trade in the refresh_mark transaction).
    t.mark_at(pct(2_000), SATURDAY_NOON);
    let got = t.guard.refresh_mark(&t.tsla);
    assert_eq!(got.price, pct(100));
    let snap = t.guard.mark_snapshot(&t.tsla).unwrap();
    assert_eq!((snap.raw, snap.source_ts), (pct(100), SATURDAY_NOON - 300));
    // The oracle's spot is the push; the guard ignored it.
    assert_eq!(
        t.mark.lastprice(&other(&t.env, "TSLA")).unwrap().price,
        pct(2_000)
    );
}

#[test]
fn a_held_push_moves_the_average_by_the_fraction_of_the_period_it_was_held() {
    let t = setup();
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.set_mark(REF);
    // +2% held for the last 60 s of 300: +0.4%.
    t.mark_at(pct(200), SATURDAY_NOON - 60);
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, pct(40));
    // Held through the whole next period: +2% (inside the 3% cap).
    t.at(SATURDAY_NOON + 300);
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, pct(200));
}

#[test]
fn the_history_must_cover_the_whole_period() {
    let t = setup();
    t.friday_ref();
    t.at(SATURDAY_NOON);
    // A market created 100 s ago is the only point: not enough history yet.
    t.mark_at(REF, SATURDAY_NOON - 100);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::MarkUnavailable))
    );
    t.at(SATURDAY_NOON + 200);
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, REF);
    // A flood of 32 trades inside one period evicts the older points: refused
    // (the guard keeps its last snapshot; it never averages a partial period).
    t.at(SATURDAY_NOON + 600);
    for i in 0..32u64 {
        t.mark_at(pct(150), SATURDAY_NOON + 400 + i);
    }
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::MarkUnavailable))
    );
    assert_eq!(t.quote().0, Verdict::Weekend);
}

#[test]
fn an_earlier_windows_mark_is_never_snapshotted() {
    let t = setup();
    // Last Monday's settled open is the newest point (Mon 14 Dec 14:30 UTC).
    let last_monday_open = FRIDAY - 4 * DAY + 14 * HOUR + 1_800;
    t.mark_at(pct(-250), last_monday_open);
    t.friday_ref();
    // Friday 21:00:30: the window is open, this weekend's market not created yet.
    t.at(FRI_CLOSE + 30);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::MarkBeforeWindow))
    );
    // The market is created at 21:00:40; once it has been in force for a whole
    // period, its mark is taken.
    t.mark_at(pct(50), FRI_CLOSE + 40);
    t.at(FRI_CLOSE + 40 + 299);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::MarkBeforeWindow))
    );
    // Nothing was stored: the Friday price has aged out and no snapshot exists.
    assert_eq!(t.quote(), (Verdict::StaleMark, None));
    t.at(FRI_CLOSE + 40 + 300);
    let got = t.guard.refresh_mark(&t.tsla);
    assert_eq!(got.price, pct(50));
    assert_eq!(
        t.guard.mark_snapshot(&t.tsla).unwrap().source_ts,
        FRI_CLOSE + 40
    );
}

#[test]
fn christmas_early_close_refuses_last_mondays_open() {
    // Thu 24 Dec 2026 18:00 UTC early close joined to the weekend window.
    let t = hold();
    let thu = FRIDAY + 6 * DAY;
    let close = thu + 18 * HOUR;
    t.guard.set_closures(&soroban_sdk::vec![
        &t.env,
        Closure {
            start: close,
            end: thu + DAY + 20 * HOUR
        }
    ]);
    // Last settled open: Mon 21 Dec 14:30 UTC.
    t.mark_at(pct(-300), FRIDAY + 3 * DAY + 14 * HOUR + 1_800);
    t.at(close - 1);
    t.guard
        .refresh(&tsla_update(&t.env, close - 2, REF_MANTISSA));
    for dt in [40, 400, 3_600, 6 * HOUR] {
        t.at(close + dt);
        assert_eq!(
            t.guard.try_refresh_mark(&t.tsla),
            Err(Ok(Error::MarkBeforeWindow))
        );
    }
    // Hold serves the Thursday close, never last Monday's open.
    assert_eq!(t.quote().0, Verdict::Held);
    assert_eq!(t.guard.lastprice(&t.st()).unwrap().price, REF);
}

#[test]
fn mark_twap_is_admin_set_and_validated() {
    let t = setup();
    assert_eq!(t.guard.mark_twap(), crate::DEFAULT_MARK_TWAP);
    for bad in [0u64, 59, 3_601, u64::MAX] {
        assert_eq!(t.guard.try_set_mark_twap(&bad), Err(Ok(Error::BadConfig)));
    }
    t.guard.set_mark_twap(&60);
    assert_eq!(t.guard.mark_twap(), 60);
    t.friday_ref();
    t.at(SATURDAY_NOON);
    t.mark_at(pct(100), SATURDAY_NOON - 60);
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, pct(100));
    t.guard.set_mark_twap(&3_600);
    assert_eq!(t.guard.mark_twap(), 3_600);
    // Only the admin.
    let env = Env::default();
    let a = Address::generate(&env);
    let g = WeekendGuardClient::new(
        &env,
        &env.register(
            WeekendGuard,
            (a.clone(), a.clone(), a.clone(), None::<Config>),
        ),
    );
    assert!(g.try_set_mark_twap(&600).is_err());
}

#[test]
fn admin_changes_emit_events() {
    use soroban_sdk::testutils::Events as _;
    let t = setup();
    let x = Address::generate(&t.env);
    t.guard.set_mark_twap(&600);
    assert_eq!(t.env.events().all().events().len(), 1);
    t.guard.set_verifier(&x);
    assert_eq!(t.env.events().all().events().len(), 1);
    t.guard.set_mark_oracle(&x);
    assert_eq!(t.env.events().all().events().len(), 1);
    t.guard.set_admin(&x);
    assert_eq!(t.env.events().all().events().len(), 1);
    assert_eq!(t.guard.admin(), x);
}

// ----- v2.1 against the deployed Weekend Bell v3 bytecode -----

#[allow(clippy::too_many_arguments)]
mod bell {
    // The committed Weekend Bell v3 build; its sha256 matches the live contract
    // CBY7KWF4…SZ6D (fetched back from testnet).
    soroban_sdk::contractimport!(file = "../weekend-bell/dist/weekend_bell.wasm");
}

/// What an attacker contract does in one transaction: buy, `refresh_mark`, sell.
#[contract]
pub struct Attacker;

#[contractimpl]
impl Attacker {
    /// Returns (the bell's spot mark after the buy, the guard's snapshot).
    pub fn push(
        env: Env,
        bell: Address,
        guard: Address,
        user: Address,
        market_id: u32,
        token: Address,
        shares: soroban_sdk::Vec<i128>,
    ) -> (i128, PriceData) {
        let b = bell::Client::new(&env, &bell);
        b.buy(&user, &market_id, &shares, &i128::MAX);
        let spot = b
            .lastprice(&bell::Asset::Stellar(token.clone()))
            .unwrap()
            .price;
        let snap = WeekendGuardClient::new(&env, &guard).refresh_mark(&token);
        b.sell(&user, &market_id, &shares, &0);
        (spot, snap)
    }
}

struct Live {
    t: T,
    bell: bell::Client<'static>,
    market: u32,
    trader: Address,
    token: Address,
}

/// Guard v2.1 reading a real Weekend Bell v3: a live TSLA market (b = 300 tokens,
/// the v3 edges) created Friday 21:00:40 from a $400 reference, `tsla` mapped to it.
fn live_bell() -> Live {
    live_bell_b(300)
}

/// [`live_bell`] with a market depth of `b_tokens` (whole tokens).
fn live_bell_b(b_tokens: i128) -> Live {
    let t = setup();
    let env = &t.env;
    env.mock_all_auths_allowing_non_root_auth();
    let admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let key = BytesN::from_array(env, &signing::public_key(&TEST_SECRET));
    let pyth = env.register(verifier::WASM, (key,));
    let bell_id = env.register(bell::WASM, (admin.clone(), sac.address(), pyth));
    let bell = bell::Client::new(env, &bell_id);
    let mint = soroban_sdk::token::StellarAssetClient::new(env, &sac.address());
    let trader = Address::generate(env);
    mint.mint(&admin, &(1_000_000 * 10_000_000));
    mint.mint(&trader, &(1_000_000 * 10_000_000));
    let sym = Symbol::new(env, "TSLA");
    bell.set_feed(&sym, &TSLA_FEED);
    bell.map_asset(&t.tsla, &sym);
    t.guard.set_mark_oracle(&bell_id);
    t.guard.set_asset(
        &t.tsla,
        &AssetConfig {
            feed_id: TSLA_FEED,
            mark_asset: Asset::Stellar(t.tsla.clone()),
        },
    );
    t.friday_ref(); // guard reference: Fri 20:59:59, $400
    t.at(FRI_CLOSE + 40);
    let ref_ts = FRI_CLOSE - 1;
    let open = FRIDAY + 3 * DAY + 14 * HOUR + 30 * 60;
    let market = bell.create_market(
        &admin,
        &sym,
        &TSLA_FEED,
        &tsla_update(env, ref_ts, REF_MANTISSA),
        &(ref_ts * 1_000_000),
        &(open * 1_000_000),
        &(open - 3_600),
        &(b_tokens * 10_000_000),
        &100,
        &soroban_sdk::vec![env, -600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600],
        &soroban_sdk::vec![env, 150, 300, 600, 900, 1_300, 1_750, 1_750, 1_300, 900, 600, 300, 150],
        &false,
        &None,
    );
    Live {
        t,
        bell,
        market,
        trader,
        token: sac.address(),
    }
}

fn top_bucket(env: &Env, amount: i128) -> soroban_sdk::Vec<i128> {
    let mut v = soroban_sdk::Vec::new(env);
    for i in 0..12 {
        v.push_back(if i == 11 { amount } else { 0 });
    }
    v
}

#[test]
fn atomic_buy_refresh_sell_on_the_real_bell_is_ignored() {
    let l = live_bell();
    let t = &l.t;
    let env = &t.env;
    let mark_of = || {
        l.bell
            .lastprice(&bell::Asset::Stellar(t.tsla.clone()))
            .unwrap()
            .price
    };
    let honest = mark_of();
    // First snapshot, once the market's creation point has been in force for 300 s.
    t.at(FRI_CLOSE + 40 + 300);
    let first = t.guard.refresh_mark(&t.tsla);
    assert_eq!(first.price, honest);

    // Five minutes later: buy 400 shares of the top bucket, refresh_mark, sell, all
    // in one invocation of the attacker contract.
    t.at(FRI_CLOSE + 40 + 600);
    let attacker = env.register(Attacker, ());
    let before = t.token_balance(&l, &l.trader);
    let (spot, snap) = AttackerClient::new(env, &attacker).push(
        &l.bell.address,
        &t.guard.address,
        &l.trader,
        &l.market,
        &t.tsla,
        &top_bucket(env, 2_000 * 10_000_000),
    );
    let paid = before - t.token_balance(&l, &l.trader);
    // The spot mark moved more than the guard's 3% step...
    assert!(
        spot * 10_000 > honest * 10_300,
        "spot {spot} honest {honest}"
    );
    // ...but the guard stored the honest mark, and the trader paid only fees.
    assert_eq!(snap.price, honest);
    let stored = t.guard.mark_snapshot(&t.tsla).unwrap();
    assert_eq!((stored.raw, stored.price), (honest, honest));
    assert_eq!(t.quote().1.unwrap().price, honest);
    assert_eq!(mark_of(), honest);
    assert!(paid > 0 && paid < 25 * 10_000_000, "paid {paid}");
    std::println!(
        "atomic push: spot {spot} vs honest {honest} ({:+} bps), guard stored {}, trader paid {paid} (fees)",
        (spot - honest) * 10_000 / honest,
        snap.price
    );
}

#[test]
fn a_push_held_in_the_open_on_the_real_bell_counts_by_the_time_it_was_held() {
    let l = live_bell();
    let t = &l.t;
    let env = &t.env;
    let honest = l
        .bell
        .lastprice(&bell::Asset::Stellar(t.tsla.clone()))
        .unwrap()
        .price;
    // The trader buys at 21:10:40 and holds it; the guard refreshes 100 s later.
    t.at(FRI_CLOSE + 40 + 600);
    l.bell.buy(
        &l.trader,
        &l.market,
        &top_bucket(env, 100 * 10_000_000),
        &i128::MAX,
    );
    let pushed = l
        .bell
        .lastprice(&bell::Asset::Stellar(t.tsla.clone()))
        .unwrap()
        .price;
    assert!(pushed > honest);
    t.at(FRI_CLOSE + 40 + 700);
    let got = t.guard.refresh_mark(&t.tsla);
    assert_eq!(got.price, (pushed * 100 + honest * 200) / 300);
}

impl T {
    fn token_balance(&self, l: &Live, who: &Address) -> i128 {
        soroban_sdk::token::TokenClient::new(&self.env, &l.token).balance(who)
    }
}

// ----- upgrade from the live v2 bytecode -----

mod guard_v2 {
    // The committed v2 build, the code of the live Guard v2 instance CCIMYFD6…JXQV5
    // before its upgrade.
    soroban_sdk::contractimport!(file = "dist/wb_weekend_guard_v2.wasm");
}

/// The committed v2.1 build (what `upgrade` installs on the live instance).
const V2_1_WASM: &[u8] = include_bytes!("../dist/wb_weekend_guard_v2_1.wasm");

#[test]
fn upgrade_from_v2_keeps_every_stored_price_and_setting() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(FRI_CLOSE);
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let verifier = env.register(verifier::WASM, (key,));
    let mark_id = env.register(MockMark, ());
    let mark = MockMarkClient::new(&env, &mark_id);
    let admin = Address::generate(&env);
    let id = env.register(
        guard_v2::WASM,
        (
            admin.clone(),
            verifier.clone(),
            mark_id.clone(),
            None::<guard_v2::Config>,
        ),
    );
    let old = guard_v2::Client::new(&env, &id);
    let tsla = Address::generate(&env);
    let usdc = Address::generate(&env);
    old.set_asset(
        &tsla,
        &guard_v2::AssetConfig {
            feed_id: TSLA_FEED,
            mark_asset: guard_v2::Asset::Other(Symbol::new(&env, "TSLA")),
        },
    );
    old.set_fixed_price(&usdc, &10_000_000);
    old.set_mode(&guard_v2::Mode::Hold);
    old.set_closures(&soroban_sdk::vec![
        &env,
        guard_v2::Closure {
            start: FRIDAY + 6 * DAY + 18 * HOUR,
            end: FRIDAY + 7 * DAY + 20 * HOUR
        }
    ]);
    old.refresh(&tsla_update(&env, FRI_CLOSE - 1, REF_MANTISSA));
    env.ledger().set_timestamp(SATURDAY_NOON);
    mark.set(&other(&env, "TSLA"), &pct(100), &(SATURDAY_NOON - 600));
    assert_eq!(old.refresh_mark(&tsla).price, pct(100));
    let before = (
        old.lastprice(&guard_v2::Asset::Stellar(tsla.clone())),
        old.prices(&guard_v2::Asset::Stellar(tsla.clone()), &32),
    );

    let hash = env.deployer().upload_contract_wasm(V2_1_WASM);
    old.upgrade(&hash);
    let new = WeekendGuardClient::new(&env, &id);
    // Same settings, same stored prices, the new key at its default.
    assert_eq!(new.admin(), admin);
    assert_eq!(new.verifier(), verifier);
    assert_eq!(new.mark_oracle(), mark_id);
    assert_eq!(new.config(), default_config());
    assert_eq!(new.mode(), Mode::Hold);
    assert_eq!(new.closures().len(), 1);
    assert_eq!(new.mark_twap(), crate::DEFAULT_MARK_TWAP);
    assert_eq!(new.fixed_price(&usdc), Some(10_000_000));
    assert_eq!(new.pyth_price(&tsla).unwrap().price, REF);
    assert_eq!(new.mark_snapshot(&tsla).unwrap().price, pct(100));
    let st = Asset::Stellar(tsla.clone());
    assert_eq!(
        new.quote(&st),
        (
            Verdict::Weekend,
            before.0.map(|p| PriceData {
                price: p.price,
                timestamp: p.timestamp
            })
        )
    );
    assert_eq!(new.prices(&st, &32).unwrap().len(), before.1.unwrap().len());
    assert_eq!(
        new.lastprice(&Asset::Stellar(usdc)).unwrap().price,
        10_000_000
    );
    // The new refresh_mark rules apply at once: a push stamped now is ignored.
    env.ledger().set_timestamp(SATURDAY_NOON + 300);
    mark.set(&other(&env, "TSLA"), &pct(900), &(SATURDAY_NOON + 300));
    assert_eq!(new.refresh_mark(&tsla).price, pct(100));
    // An hour later Hold still serves the last good snapshot.
    env.ledger().set_timestamp(SATURDAY_NOON + 300 + 3_601);
    assert_eq!(new.quote(&st).0, Verdict::Held);
}

// ----- v2.2: the cost-of-corruption check -----

const USD: i128 = 10_000_000;

fn coc(env: &Env, secured_usd: i128, ltv_bps: u32, safety_bps: u32) -> CocConfig {
    CocConfig {
        symbol: Symbol::new(env, "TSLA"),
        secured: secured_usd * USD,
        ltv_bps,
        safety_bps,
    }
}

/// The first moment `refresh_mark` can average a full period on [`live_bell`].
const FIRST_STEP: u64 = FRI_CLOSE + 40 + 300;

#[test]
fn coc_is_off_by_default_so_v2_1_behaviour_is_unchanged() {
    let l = live_bell();
    let t = &l.t;
    assert_eq!(t.guard.coc_config(&t.tsla), None);
    assert_eq!(t.guard.coc_quote(&t.tsla), None);
    assert_eq!(t.guard.capacity(&t.st()), None);
    t.at(FIRST_STEP);
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, REF);
    assert_eq!(
        t.quote(),
        (
            Verdict::Weekend,
            Some(PriceData {
                price: REF,
                timestamp: FIRST_STEP
            })
        )
    );
}

#[test]
fn coc_refuses_a_step_that_costs_less_to_fake_than_it_could_extract() {
    let l = live_bell(); // b = 300 tokens, the live weekend-2 depth
    let t = &l.t;
    t.guard.set_mode(&Mode::Hold);
    // A lender that accepts $100k of this stock at 50% LTV: one 3% step could move
    // $1,500 of borrowing.
    t.guard
        .set_coc(&t.tsla, &Some(coc(&t.env, 100_000, 5_000, 10_000)));
    t.at(FIRST_STEP);
    let q = t.guard.coc_quote(&t.tsla).unwrap();
    std::println!("b = 300: {q:?}");
    assert_eq!((q.market_id, q.step_bps), (l.market, 300));
    // Moving the forecast 3% takes about $170 of capital at b = 300
    // (b ln(700 / 400) ~= $168 plus the 1% fee), less than the $1,500 at stake.
    assert!((165 * USD..175 * USD).contains(&q.cost), "cost {}", q.cost);
    assert_eq!(q.required, 1_500 * USD);
    assert!(!q.ok);
    assert_eq!(q.capacity, rules::coc_capacity(q.cost, 300, 10_000));
    assert_eq!(t.guard.capacity(&t.st()), Some(q.capacity));
    // The step is refused and nothing is stored, even though the forecast has not
    // moved at all: this forecast cannot vouch for a $50k loan book.
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::Unaffordable))
    );
    assert_eq!(t.guard.mark_snapshot(&t.tsla), None);
    // Hold serves Friday's close with its own timestamp; Blend's 24 h rule decides.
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
}

#[test]
fn coc_accepts_up_to_capacity_and_refuses_one_unit_past_it() {
    let l = live_bell();
    let t = &l.t;
    t.at(FIRST_STEP);
    t.guard
        .set_coc(&t.tsla, &Some(coc(&t.env, 1, 10_000, 10_000)));
    let cap = t.guard.capacity(&t.st()).unwrap();
    // Borrowing one base unit past capacity (secured = cap + 1 at 100% LTV) fails...
    let over = CocConfig {
        secured: cap + 1,
        ..coc(&t.env, 1, 10_000, 10_000)
    };
    t.guard.set_coc(&t.tsla, &Some(over));
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::Unaffordable))
    );
    // ...and exactly capacity passes; the CocChecked event carries the numbers.
    let at = CocConfig {
        secured: cap,
        ..coc(&t.env, 1, 10_000, 10_000)
    };
    t.guard.set_coc(&t.tsla, &Some(at));
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, REF);
    assert_eq!(t.guard.mark_snapshot(&t.tsla).unwrap().price, REF);
    let q = t.guard.coc_quote(&t.tsla).unwrap();
    assert!(q.ok && q.required <= q.cost && q.capacity == cap);
    // Safety factor 2x halves capacity.
    t.guard
        .set_coc(&t.tsla, &Some(coc(&t.env, 1, 10_000, 20_000)));
    assert_eq!(t.guard.capacity(&t.st()).unwrap(), q.cost * 10_000 / 600);
}

#[test]
fn coc_with_a_held_push_still_caps_and_checks_each_step() {
    let l = live_bell_b(3_000);
    let t = &l.t;
    let env = &t.env;
    // $20k secured at 50%: one 3% step moves $300; at b = 3,000 a step costs ~$1.7k.
    t.guard
        .set_coc(&t.tsla, &Some(coc(env, 20_000, 5_000, 10_000)));
    t.at(FIRST_STEP);
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, REF);
    // A push held in the open for the whole period: the step is capped at 3% and
    // passes the check, because moving this deep market a step costs more than $300.
    let push = l.bell.mark_cost(&l.market, &600);
    l.bell.buy(
        &l.trader,
        &l.market,
        &top_bucket(env, push.shares),
        &i128::MAX,
    );
    t.at(FIRST_STEP + 300);
    let q = t.guard.coc_quote(&t.tsla).unwrap();
    assert!(q.ok, "{q:?}");
    assert_eq!(t.guard.refresh_mark(&t.tsla).price, pct(300));
}

#[test]
fn capacity_grows_with_market_depth() {
    let mut caps = std::vec::Vec::new();
    for b in [300, 1_000, 3_000, 10_000] {
        let l = live_bell_b(b);
        let t = &l.t;
        t.guard
            .set_coc(&t.tsla, &Some(coc(&t.env, 1, 10_000, 10_000)));
        let cap = t.guard.capacity(&t.st()).unwrap();
        std::println!("b = {b}: capacity ${}", cap / USD);
        caps.push((b, cap));
    }
    for w in caps.windows(2) {
        let ((b0, c0), (b1, c1)) = (w[0], w[1]);
        assert!(c1 > c0);
        // LMSR cost is linear in b, so capacity is too (to within rounding).
        let ratio = c1 * 1_000 * b0 / (c0 * b1);
        assert!((995..=1_005).contains(&ratio), "{b0} -> {b1}: {ratio}");
    }
}

#[test]
fn coc_needs_the_symbols_open_live_market() {
    let l = live_bell();
    let t = &l.t;
    let env = &t.env;
    t.at(FIRST_STEP);
    // No market for the symbol at all.
    let qqq = CocConfig {
        symbol: Symbol::new(env, "QQQ"),
        ..coc(env, 1, 10_000, 10_000)
    };
    t.guard.set_coc(&t.tsla, &Some(qqq));
    assert_eq!(t.guard.coc_quote(&t.tsla), None);
    assert_eq!(
        t.guard.try_refresh_mark(&t.tsla),
        Err(Ok(Error::NoMarketCost))
    );
    // Newer markets that never feed the mark (a replay, a b below 10 tokens) are
    // skipped: the live market is still found.
    t.guard.set_coc(&t.tsla, &Some(coc(env, 1, 10_000, 10_000)));
    let admin = l.bell.admin();
    let sym = Symbol::new(env, "TSLA");
    let ref_ts = FRI_CLOSE - 1;
    let open = FRIDAY + 3 * DAY + 14 * HOUR + 30 * 60;
    let edges = soroban_sdk::vec![env, -600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600];
    let prior =
        soroban_sdk::vec![env, 150, 300, 600, 900, 1_300, 1_750, 1_750, 1_300, 900, 600, 300, 150];
    for (b, replay) in [(5 * USD, false), (300 * USD, true)] {
        let id = l.bell.create_market(
            &admin,
            &sym,
            &TSLA_FEED,
            &tsla_update(env, ref_ts, REF_MANTISSA),
            &(ref_ts * 1_000_000),
            &(open * 1_000_000),
            &(open - 3_600),
            &b,
            &100,
            &edges,
            &prior,
            &replay,
            &None,
        );
        assert!(id > l.market);
    }
    assert_eq!(t.guard.coc_quote(&t.tsla).unwrap().market_id, l.market);
}

#[test]
fn coc_near_the_ceiling_uses_the_other_direction() {
    let l = live_bell();
    let t = &l.t;
    let env = &t.env;
    // Push the forecast to about +6.5%: one more 3% up is past the top bucket's
    // midpoint (+7%), so `mark_cost(+300)` is Unreachable.
    l.bell.buy(
        &l.trader,
        &l.market,
        &top_bucket(env, 2_000 * USD),
        &i128::MAX,
    );
    assert!(l.bell.try_mark_cost(&l.market, &300).is_err());
    let down = l.bell.mark_cost(&l.market, &-300).cost;
    t.guard.set_coc(&t.tsla, &Some(coc(env, 1, 10_000, 10_000)));
    let q = t.guard.coc_quote(&t.tsla).unwrap();
    assert_eq!(q.cost, down);
}

#[test]
fn set_coc_validation_and_auth() {
    let t = setup();
    let env = &t.env;
    let good = coc(env, 50_000, 5_000, 10_000);
    t.guard.set_coc(&t.tsla, &Some(good.clone()));
    // Only the admin may set it.
    let (who, _) = env.auths().pop().unwrap();
    assert_eq!(who, t.guard.admin());
    assert_eq!(t.guard.coc_config(&t.tsla), Some(good.clone()));
    for bad in [
        CocConfig {
            secured: 0,
            ..good.clone()
        },
        CocConfig {
            secured: rules::MAX_SECURED + 1,
            ..good.clone()
        },
        CocConfig {
            ltv_bps: 0,
            ..good.clone()
        },
        CocConfig {
            ltv_bps: 10_001,
            ..good.clone()
        },
        CocConfig {
            safety_bps: 9_999,
            ..good.clone()
        },
        CocConfig {
            safety_bps: 1_000_001,
            ..good.clone()
        },
    ] {
        assert_eq!(
            t.guard.try_set_coc(&t.tsla, &Some(bad)),
            Err(Ok(Error::BadConfig))
        );
    }
    assert_eq!(t.guard.coc_config(&t.tsla), Some(good.clone()));
    // A fixed-price or unknown token cannot have one.
    let usdc = Address::generate(env);
    t.guard.set_fixed_price(&usdc, &USD);
    assert_eq!(
        t.guard.try_set_coc(&usdc, &Some(good.clone())),
        Err(Ok(Error::UnknownAsset))
    );
    assert_eq!(t.guard.capacity(&Asset::Stellar(usdc)), None);
    // None removes it; so does remove_asset.
    t.guard.set_coc(&t.tsla, &None);
    assert_eq!(t.guard.coc_config(&t.tsla), None);
    t.guard.set_coc(&t.qqq, &Some(good));
    t.guard.remove_asset(&t.qqq);
    t.guard.set_asset(
        &t.qqq,
        &AssetConfig {
            feed_id: QQQ_FEED,
            mark_asset: Asset::Stellar(t.qqq.clone()),
        },
    );
    assert_eq!(t.guard.coc_config(&t.qqq), None);
}

#[test]
fn coc_budget() {
    let l = live_bell();
    let t = &l.t;
    t.guard
        .set_coc(&t.tsla, &Some(coc(&t.env, 1_000, 5_000, 10_000)));
    t.at(FIRST_STEP);
    t.env.cost_estimate().budget().reset_default();
    t.guard.refresh_mark(&t.tsla);
    let snap = t.env.cost_estimate().budget().cpu_instruction_cost();
    t.env.cost_estimate().budget().reset_default();
    t.guard.capacity(&t.st());
    let cap = t.env.cost_estimate().budget().cpu_instruction_cost();
    std::println!(
        "cpu insns with the real Weekend Bell (Wasm): refresh_mark + CoC {snap}, capacity {cap}"
    );
    assert!(snap < 40_000_000, "{snap}");
    assert!(cap < 40_000_000, "{cap}");
}

// ----- upgrade from the live v2.1 bytecode to v2.2 -----

mod guard_v2_1 {
    // The committed v2.1 build, the code of the live Guard v2 instance CCIMYFD6…JXQV5.
    soroban_sdk::contractimport!(file = "dist/wb_weekend_guard_v2_1.wasm");
}

/// The committed v2.2 build (cost-of-corruption check; demo instances only).
const V2_2_WASM: &[u8] = include_bytes!("../dist/wb_weekend_guard_v2_2.wasm");

#[test]
fn upgrade_from_v2_1_keeps_everything_and_the_check_stays_off() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(FRI_CLOSE);
    let key = BytesN::from_array(&env, &signing::public_key(&TEST_SECRET));
    let verifier = env.register(verifier::WASM, (key,));
    let mark_id = env.register(MockMark, ());
    let mark = MockMarkClient::new(&env, &mark_id);
    let admin = Address::generate(&env);
    let id = env.register(
        guard_v2_1::WASM,
        (admin.clone(), verifier, mark_id, None::<guard_v2_1::Config>),
    );
    let old = guard_v2_1::Client::new(&env, &id);
    let tsla = Address::generate(&env);
    old.set_asset(
        &tsla,
        &guard_v2_1::AssetConfig {
            feed_id: TSLA_FEED,
            mark_asset: guard_v2_1::Asset::Other(Symbol::new(&env, "TSLA")),
        },
    );
    old.set_mode(&guard_v2_1::Mode::Hold);
    old.set_mark_twap(&600);
    old.refresh(&tsla_update(&env, FRI_CLOSE - 1, REF_MANTISSA));
    env.ledger().set_timestamp(SATURDAY_NOON);
    mark.set(&other(&env, "TSLA"), &pct(100), &(SATURDAY_NOON - 900));
    assert_eq!(old.refresh_mark(&tsla).price, pct(100));

    let hash = env.deployer().upload_contract_wasm(V2_2_WASM);
    old.upgrade(&hash);
    let new = WeekendGuardClient::new(&env, &id);
    assert_eq!(new.admin(), admin);
    assert_eq!(new.mode(), Mode::Hold);
    assert_eq!(new.mark_twap(), 600);
    assert_eq!(new.mark_snapshot(&tsla).unwrap().price, pct(100));
    assert_eq!(new.coc_config(&tsla), None);
    assert_eq!(new.capacity(&Asset::Stellar(tsla.clone())), None);
    // Without a check, v2.1 rules: the next step is taken as before.
    env.ledger().set_timestamp(SATURDAY_NOON + 300);
    assert_eq!(new.refresh_mark(&tsla).price, pct(100));
    // With a check against an oracle that is not Weekend Bell (no markets), the
    // guard cannot price the step and stores nothing.
    new.set_coc(
        &tsla,
        &Some(CocConfig {
            symbol: Symbol::new(&env, "TSLA"),
            secured: USD,
            ltv_bps: 5_000,
            safety_bps: 10_000,
        }),
    );
    env.ledger().set_timestamp(SATURDAY_NOON + 600);
    assert_eq!(new.try_refresh_mark(&tsla), Err(Ok(Error::NoMarketCost)));
    assert_eq!(
        new.mark_snapshot(&tsla).unwrap().timestamp,
        SATURDAY_NOON + 300
    );
}
