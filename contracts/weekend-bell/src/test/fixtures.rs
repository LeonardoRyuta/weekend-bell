//! Test price messages, from one of two sources:
//!
//! - **Real:** archived signed Pyth Pro messages in `fixtures/pyth/*.json`. Pyth's
//!   terms do not allow publishing these, so the folder is gitignored and exists
//!   only on the maintainers' machines.
//! - **Synthetic:** the same scenarios rebuilt in Pyth's exact `leEcdsa` layout
//!   with made-up prices, signed by the public test key of `wb_pyth_sign`.
//!
//! Real messages are used when `fixtures/pyth/TSLA_2026-02-09.json` exists, unless
//! `WB_SYNTHETIC=1` is set. A fresh clone therefore runs fully synthetic. The
//! timestamps are the real calendar times (Mon 09:30:00.000 ET open, previous
//! session's 15:59:59.800 ET reference), which are public facts, not Pyth data.
//!
//! v3: archive messages before Feb 2026 have no `feedUpdateTimestamp` (Pyth does
//! not serve it for those dates), so v3 cannot settle them; the tests that settle
//! use Feb/Mar 2026 weekends. A stale open's fallback (`open + 300 s`) is read from
//! `fixtures/pyth/probe/<name>_+300.json` when present (also private).

use std::{fs, path::PathBuf, string::String, vec::Vec};

use soroban_sdk::{Bytes, BytesN, Env};
use wb_pyth_sign::{self as signing, Feed, CHANNEL_200MS, TEST_SECRET};

/// Pyth's trusted Lazer signer (compressed secp256k1), recovered from the archive.
pub const PYTH_SIGNER: &str = "03a4380f01136eb2640f90c17e1e319e02bbafbeef2e6e67dc48af53f9827e155b";

/// One signed message.
#[derive(Clone, Debug)]
pub struct Msg {
    pub ts_us: u64,
    pub hex: String,
}

impl Msg {
    pub fn bytes(&self, env: &Env) -> Bytes {
        Bytes::from_slice(env, &hex::decode(&self.hex).unwrap())
    }
}

/// One weekend for one symbol.
#[derive(Clone, Debug)]
pub struct Fixture {
    pub name: String,
    pub symbol: String,
    pub feed_id: u32,
    pub reference: Msg,
    pub open: Msg,
    pub premarket: Msg,
    pub ref_price: i64,
    pub open_price: i64,
    /// `publisherCount` of the open message.
    pub open_publishers: u32,
    /// v3: the open's `feedUpdateTimestamp` is missing or older than the tolerance.
    pub open_stale: bool,
    /// v3: the signed message at `open + FALLBACK_DELAY_US`, if available.
    pub fallback: Option<Msg>,
}

impl Fixture {
    /// Winning bucket of the default edges, from the reference and open prices.
    pub fn bucket(&self) -> u32 {
        let gap = ((self.open_price - self.ref_price) as i128 * 10_000)
            .div_euclid(self.ref_price as i128);
        crate::bucket_of(&super::setup::default_edges(&Env::default()), gap)
    }
}

/// Parses the feed of a signed message (test helper, no verification).
pub fn feed_of(m: &Msg, feed_id: u32) -> crate::payload::FeedData {
    let raw = hex::decode(&m.hex).unwrap();
    crate::payload::parse(&raw[71..], feed_id)
        .unwrap()
        .feed
        .unwrap()
}

fn stale(m: &Msg, feed_id: u32) -> bool {
    !crate::oracle::is_fresh(feed_of(m, feed_id).feed_update_us, m.ts_us)
}

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/pyth")
}

/// True when the real (private) archive is present and not overridden.
pub fn real() -> bool {
    std::env::var("WB_SYNTHETIC")
        .map(|v| v != "1")
        .unwrap_or(true)
        && dir().join("TSLA_2026-02-09.json").exists()
}

/// The signer the mock verifier must trust for [`load`]ed fixtures.
pub fn signer(env: &Env) -> BytesN<33> {
    if real() {
        let k: [u8; 33] = hex::decode(PYTH_SIGNER).unwrap().try_into().unwrap();
        BytesN::from_array(env, &k)
    } else {
        test_signer(env)
    }
}

/// The public test key of `wb_pyth_sign`.
pub fn test_signer(env: &Env) -> BytesN<33> {
    BytesN::from_array(env, &signing::public_key(&TEST_SECRET))
}

/// Loads a weekend by name (`<SYM>_<monday>`), real or synthetic.
pub fn load(name: &str) -> Fixture {
    if real() {
        load_real(name)
    } else {
        synthetic(name).unwrap_or_else(|| panic!("no synthetic fixture {name}"))
    }
}

/// Every usable weekend (files starting with `_` are excluded).
pub fn all() -> Vec<Fixture> {
    if !real() {
        return SYNTHETIC
            .iter()
            .filter(|s| !s.0.starts_with('_'))
            .map(|s| synthetic(s.0).unwrap())
            .collect();
    }
    let mut names: Vec<String> = fs::read_dir(dir())
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".json") && !n.starts_with('_') && n != "index.json")
        .map(|n| n.trim_end_matches(".json").into())
        .collect();
    names.sort();
    names.iter().map(|n| load_real(n)).collect()
}

fn msg(v: &serde_json::Value) -> Msg {
    Msg {
        ts_us: v["timestamp_us"].as_u64().unwrap(),
        hex: v["payload_hex"].as_str().unwrap().into(),
    }
}

fn load_real(name: &str) -> Fixture {
    let path = dir().join(std::format!("{name}.json"));
    let text = fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    let meta = &v["meta"];
    let feed_id = v["reference"]["feed_id"].as_u64().unwrap() as u32;
    let open = msg(&v["open"]);
    let fallback = fs::read_to_string(dir().join(std::format!("probe/{name}_+300.json")))
        .ok()
        .map(|t| msg(&serde_json::from_str(&t).unwrap()));
    Fixture {
        name: name.into(),
        symbol: v["reference"]["symbol"].as_str().unwrap().into(),
        feed_id,
        reference: msg(&v["reference"]),
        open_stale: stale(&open, feed_id),
        open,
        premarket: msg(&v["premarket"]),
        // `_unusable_*` files have no `meta`.
        ref_price: meta["ref_price"].as_i64().unwrap_or(0),
        open_price: meta["open_price"].as_i64().unwrap_or(0),
        open_publishers: v["open"]["parsed"]["publisherCount"].as_u64().unwrap_or(0) as u32,
        fallback,
    }
}

/// Synthetic weekends: (name, symbol, feed, reference date, open date, reference
/// price, open price (None = absent), open publishers, pre-market has a price,
/// v3 stale-open fallback price). With `Some(fallback)`, the open message carries
/// Friday's `feedUpdateTimestamp` (stale, like the real VOO opens of Mar-May 2026)
/// and a fresh message at open + 300 s holds `fallback`. Prices are invented; gaps
/// are chosen to hit different buckets.
type Spec = (
    &'static str,
    &'static str,
    u32,
    (i32, u32, u32),
    (i32, u32, u32),
    i64,
    Option<i64>,
    u16,
    bool,
    Option<i64>,
);
const SYNTHETIC: &[Spec] = &[
    // +224 bps -> bucket 7
    (
        "TSLA_2026-02-09",
        "TSLA",
        1435,
        (2026, 2, 6),
        (2026, 2, 9),
        40_000_000,
        Some(40_896_000),
        7,
        false,
        None,
    ),
    // -300 bps -> bucket 2
    (
        "TSLA_2026-02-23",
        "TSLA",
        1435,
        (2026, 2, 20),
        (2026, 2, 23),
        41_000_000,
        Some(39_770_000),
        6,
        false,
        None,
    ),
    // +5 bps -> bucket 5, exactly 3 publishers
    (
        "QQQ_2026-02-09",
        "QQQ",
        1363,
        (2026, 2, 6),
        (2026, 2, 9),
        60_000_000,
        Some(60_030_000),
        3,
        false,
        None,
    ),
    // only 2 publishers at the open -> TooFewPublishers
    (
        "QQQ_2026-01-12",
        "QQQ",
        1363,
        (2026, 1, 9),
        (2026, 1, 12),
        61_000_000,
        Some(61_400_000),
        2,
        false,
        None,
    ),
    // Tuesday open after a holiday; -700 bps -> bucket 0
    (
        "QQQ_2026-02-17",
        "QQQ",
        1363,
        (2026, 2, 13),
        (2026, 2, 17),
        62_000_000,
        Some(57_660_000),
        11,
        true,
        None,
    ),
    // +480 bps -> bucket 9
    (
        "QQQ_2026-03-02",
        "QQQ",
        1363,
        (2026, 2, 27),
        (2026, 3, 2),
        62_500_000,
        Some(65_500_000),
        11,
        true,
        None,
    ),
    // +700 bps -> bucket 10
    (
        "TSLA_2026-01-26",
        "TSLA",
        1435,
        (2026, 1, 23),
        (2026, 1, 26),
        42_000_000,
        Some(44_940_000),
        13,
        true,
        None,
    ),
    // v3: stale open (Friday's price carried into 09:30, gap 0) and a fresh
    // fallback at 09:35 at +172 bps -> bucket 7. EDT.
    (
        "VOO_2026-04-13",
        "VOO",
        1472,
        (2026, 4, 10),
        (2026, 4, 13),
        58_000_000,
        Some(58_000_000),
        3,
        false,
        Some(59_000_000),
    ),
    // open has no price and one publisher, like the real VOO weekends
    (
        "_unusable_VOO_2026-01-05",
        "VOO",
        1472,
        (2026, 1, 2),
        (2026, 1, 5),
        58_000_000,
        None,
        1,
        false,
        None,
    ),
];

/// Days since 1970-01-01 (proleptic Gregorian).
fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y } as i64;
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Builds a synthetic message signed with the test key, with a fresh
/// `feedUpdateTimestamp` (equal to the message time).
pub fn message(
    ts_us: u64,
    channel: u8,
    feed_id: u32,
    price: Option<i64>,
    exponent: i16,
    publishers: u16,
    session: u16,
) -> Msg {
    message_upd(
        ts_us,
        channel,
        feed_id,
        price,
        exponent,
        publishers,
        session,
        Some(ts_us),
    )
}

/// Like [`message`] with an explicit `feedUpdateTimestamp` (`None` = absent).
#[allow(clippy::too_many_arguments)]
pub fn message_upd(
    ts_us: u64,
    channel: u8,
    feed_id: u32,
    price: Option<i64>,
    exponent: i16,
    publishers: u16,
    session: u16,
    update_us: Option<u64>,
) -> Msg {
    let feed = Feed {
        feed_id,
        price,
        exponent,
        publishers,
        session,
    };
    Msg {
        ts_us,
        hex: hex::encode(signing::signed_message_upd(ts_us, channel, feed, update_us)),
    }
}

/// US daylight saving time in 2026: 8 Mar to 1 Nov.
fn edt(m: u32, d: u32) -> bool {
    (m > 3 && m < 11) || (m == 3 && d >= 8)
}

pub fn synthetic(name: &str) -> Option<Fixture> {
    let &(name, sym, feed, rd, od, ref_price, open_price, pubs, pre_price, fallback) =
        SYNTHETIC.iter().find(|s| s.0 == name)?;
    // 09:30 ET = 14:30 UTC (EST) or 13:30 UTC (EDT); 15:59:59.800 ET likewise.
    let shift = |m: u32, d: u32| if edt(m, d) { 3_600 } else { 0 };
    let ref_ts = ((days_from_civil(rd.0, rd.1, rd.2) * 86_400 + 75_599 - shift(rd.1, rd.2))
        * 1_000_000
        + 800_000) as u64;
    let open_ts = ((days_from_civil(od.0, od.1, od.2) * 86_400 + 52_200 - shift(od.1, od.2))
        * 1_000_000) as u64;
    let pre = if pre_price { open_price } else { None };
    let open_upd = if fallback.is_some() {
        Some(ref_ts)
    } else {
        Some(open_ts)
    };
    let fb_ts = open_ts + crate::FALLBACK_DELAY_US;
    Some(Fixture {
        name: name.into(),
        symbol: sym.into(),
        feed_id: feed,
        reference: message(ref_ts, CHANNEL_200MS, feed, Some(ref_price), -5, 12, 0),
        open: message_upd(
            open_ts,
            CHANNEL_200MS,
            feed,
            open_price,
            -5,
            pubs,
            0,
            open_upd,
        ),
        premarket: message(open_ts - 200_000, CHANNEL_200MS, feed, pre, -5, pubs, 1),
        ref_price,
        open_price: open_price.unwrap_or(0),
        open_publishers: pubs as u32,
        open_stale: fallback.is_some(),
        fallback: fallback.map(|p| message(fb_ts, CHANNEL_200MS, feed, Some(p), -5, pubs, 0)),
    })
}

#[test]
fn synthetic_timestamps_match_calendar() {
    // Known values from the archive metadata (public calendar times).
    assert_eq!(days_from_civil(1970, 1, 1), 0);
    let f = synthetic("TSLA_2026-02-09").unwrap();
    assert_eq!(f.reference.ts_us, 1_770_411_599_800_000);
    assert_eq!(f.open.ts_us, 1_770_647_400_000_000);
    // EDT weekend.
    let v = synthetic("VOO_2026-04-13").unwrap();
    assert_eq!(v.reference.ts_us, 1_775_851_199_800_000);
    assert_eq!(v.open.ts_us, 1_776_087_000_000_000);
}

#[test]
fn real_signer_constant_matches_archive() {
    if !real() {
        std::println!("fixtures/pyth absent: skipping real-signer check");
        return;
    }
    let env = Env::default();
    let fx = load_real("TSLA_2026-02-09");
    let (_, key) = super::mock_pyth::recover(&env, &fx.reference.bytes(&env)).unwrap();
    std::println!("recovered Pyth signer {}", hex::encode(key.to_array()));
    assert_eq!(hex::encode(key.to_array()), PYTH_SIGNER);
}
