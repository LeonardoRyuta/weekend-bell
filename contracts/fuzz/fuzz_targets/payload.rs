//! Pyth payload parsers of Weekend Bell and Weekend Guard on arbitrary bytes. Both
//! must never panic, must accept and reject exactly the same inputs (same wire
//! format), and must agree on every field they both read.
#![no_main]

use libfuzzer_sys::fuzz_target;
use wb_weekend_guard::payload as g;
use weekend_bell::payload as w;

fuzz_target!(|data: &[u8]| {
    if data.len() < 4 {
        return;
    }
    let want = u32::from_le_bytes([data[0], data[1], data[2], data[3]]) % 4096;
    // Also try with the magic in front, so the fuzzer reaches the feed parser fast.
    let mut framed = w::PAYLOAD_MAGIC.to_vec();
    framed.extend_from_slice(&data[4..]);
    for bytes in [&data[4..], &framed[..]] {
        let a = w::parse(bytes, want);
        let b = g::parse(bytes, want);
        assert_eq!(a.is_ok(), b.is_ok(), "bell {a:?} vs guard {b:?}");
        if let (Ok(a), Ok(b)) = (a, b) {
            assert_eq!((a.timestamp_us, a.channel), (b.timestamp_us, b.channel));
            match (a.feed, b.feed) {
                (Some(x), Some(y)) => {
                    assert_eq!(x.feed_id, y.feed_id);
                    assert_eq!(x.price, y.price);
                    assert_eq!(x.exponent, y.exponent);
                    assert_eq!(x.market_session, y.market_session);
                    assert_eq!(x.publisher_count, y.publisher_count);
                }
                (None, None) => {}
                (x, y) => panic!("feed {x:?} vs {y:?}"),
            }
        }
    }
});
