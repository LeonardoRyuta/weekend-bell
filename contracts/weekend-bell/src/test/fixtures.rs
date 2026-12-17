//! Test price messages, from one of two sources:
//!
//! - **Real:** archived signed Pyth Pro messages in `fixtures/pyth/*.json`. Pyth's
//!   terms do not allow publishing these, so the folder is gitignored and exists
//!   only on the maintainers' machines.
//! - **Synthetic:** the same scenarios rebuilt in Pyth's exact `leEcdsa` layout
//!   with made-up prices, signed by the public test key of `wb_pyth_sign`.
//!
//! Real messages are used when `fixtures/pyth/TSLA_2026-01-05.json` exists, unless
//! `WB_SYNTHETIC=1` is set. A fresh clone therefore runs fully synthetic. The
//! timestamps are the real calendar times (Mon 09:30:00.000 ET open, previous
//! session's 15:59:59.800 ET reference), which are public facts, not Pyth data.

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
}

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/pyth")
}

/// True when the real (private) archive is present and not overridden.
pub fn real() -> bool {
    std::env::var("WB_SYNTHETIC")
        .map(|v| v != "1")
        .unwrap_or(true)
        && dir().join("TSLA_2026-01-05.json").exists()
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
    Fixture {
        name: name.into(),
        symbol: v["reference"]["symbol"].as_str().unwrap().into(),
        feed_id: v["reference"]["feed_id"].as_u64().unwrap() as u32,
        reference: msg(&v["reference"]),
        open: msg(&v["open"]),
        premarket: msg(&v["premarket"]),
        // `_unusable_*` files have no `meta`.
        ref_price: meta["ref_price"].as_i64().unwrap_or(0),
        open_price: meta["open_price"].as_i64().unwrap_or(0),
        open_publishers: v["open"]["parsed"]["publisherCount"].as_u64().unwrap_or(0) as u32,
    }
}

/// Synthetic weekends: (name, symbol, feed, reference date, open date, reference
/// price, open price (None = absent), open publishers, pre-market has a price).
/// Prices are invented; gaps are chosen to hit different buckets.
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
);
const SYNTHETIC: &[Spec] = &[
    // +224 bps -> bucket 7
    (
        "TSLA_2026-01-05",
        "TSLA",
        1435,
        (2026, 1, 2),
        (2026, 1, 5),
        40_000_000,
        Some(40_896_000),
        7,
        false,
    ),
    // -300 bps -> bucket 2
    (
        "TSLA_2026-01-12",
        "TSLA",
        1435,
        (2026, 1, 9),
        (2026, 1, 12),
        41_000_000,
        Some(39_770_000),
        6,
        false,
    ),
    // +5 bps -> bucket 5, exactly 3 publishers
    (
        "QQQ_2026-01-05",
        "QQQ",
        1363,
        (2026, 1, 2),
        (2026, 1, 5),
        60_000_000,
        Some(60_030_000),
        3,
        false,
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
    ),
    // Tuesday open after a holiday; -700 bps -> bucket 0
    (
        "QQQ_2026-01-20",
        "QQQ",
        1363,
        (2026, 1, 16),
        (2026, 1, 20),
        62_000_000,
        Some(57_660_000),
        11,
        true,
    ),
    // +480 bps -> bucket 9
    (
        "QQQ_2026-01-26",
        "QQQ",
        1363,
        (2026, 1, 23),
        (2026, 1, 26),
        62_500_000,
        Some(65_500_000),
        11,
        true,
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

/// Builds a synthetic message signed with the test key.
pub fn message(
    ts_us: u64,
    channel: u8,
    feed_id: u32,
    price: Option<i64>,
    exponent: i16,
    publishers: u16,
    session: u16,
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
        hex: hex::encode(signing::signed_message(ts_us, channel, feed)),
    }
}

pub fn synthetic(name: &str) -> Option<Fixture> {
    let &(name, sym, feed, rd, od, ref_price, open_price, pubs, pre_price) =
        SYNTHETIC.iter().find(|s| s.0 == name)?;
    // January: EST, so 09:30 ET = 14:30 UTC and 15:59:59.800 ET = 20:59:59.800 UTC.
    let ref_ts =
        ((days_from_civil(rd.0, rd.1, rd.2) * 86_400 + 75_599) * 1_000_000 + 800_000) as u64;
    let open_ts = ((days_from_civil(od.0, od.1, od.2) * 86_400 + 52_200) * 1_000_000) as u64;
    let pre = if pre_price { open_price } else { None };
    Some(Fixture {
        name: name.into(),
        symbol: sym.into(),
        feed_id: feed,
        reference: message(ref_ts, CHANNEL_200MS, feed, Some(ref_price), -5, 12, 0),
        open: message(open_ts, CHANNEL_200MS, feed, open_price, -5, pubs, 0),
        premarket: message(open_ts - 200_000, CHANNEL_200MS, feed, pre, -5, pubs, 1),
        ref_price,
        open_price: open_price.unwrap_or(0),
        open_publishers: pubs as u32,
    })
}

#[test]
fn synthetic_timestamps_match_calendar() {
    // Known values from the archive metadata (public calendar times).
    assert_eq!(days_from_civil(1970, 1, 1), 0);
    let f = synthetic("TSLA_2026-01-05").unwrap();
    assert_eq!(f.reference.ts_us, 1_767_387_599_800_000);
    assert_eq!(f.open.ts_us, 1_767_623_400_000_000);
}

#[test]
fn real_signer_constant_matches_archive() {
    if !real() {
        std::println!("fixtures/pyth absent: skipping real-signer check");
        return;
    }
    let env = Env::default();
    let fx = load_real("TSLA_2026-01-05");
    let (_, key) = super::mock_pyth::recover(&env, &fx.reference.bytes(&env)).unwrap();
    std::println!("recovered Pyth signer {}", hex::encode(key.to_array()));
    assert_eq!(hex::encode(key.to_array()), PYTH_SIGNER);
}
