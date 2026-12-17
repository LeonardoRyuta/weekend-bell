//! Loads the archived signed Pyth messages from `fixtures/pyth/*.json`.

use std::{fs, path::PathBuf, string::String, vec::Vec};

use soroban_sdk::{Bytes, Env};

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

fn msg(v: &serde_json::Value) -> Msg {
    Msg {
        ts_us: v["timestamp_us"].as_u64().unwrap(),
        hex: v["payload_hex"].as_str().unwrap().into(),
    }
}

/// Loads `fixtures/pyth/<name>.json`.
pub fn load(name: &str) -> Fixture {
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

/// Every usable fixture (files starting with `_` are excluded).
pub fn all() -> Vec<Fixture> {
    let mut names: Vec<String> = fs::read_dir(dir())
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".json") && !n.starts_with('_') && n != "index.json")
        .map(|n| n.trim_end_matches(".json").into())
        .collect();
    names.sort();
    names.iter().map(|n| load(n)).collect()
}
