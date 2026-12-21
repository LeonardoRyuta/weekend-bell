//! Parser for the inner Pyth Pro (Lazer) payload, i.e. the bytes that the on-chain
//! verifier's `verify_update` returns once the signature has been checked.
//!
//! Layout (all integers little-endian), as in `pyth-lazer-protocol` and the
//! `pyth-lazer-stellar-sdk` reference parser:
//!
//! ```text
//! u32 magic 0x93C7D375 (bytes 75 d3 c7 93) | u64 timestamp_us | u8 channel | u8 n_feeds
//! per feed: u32 feed_id | u8 n_props | n_props x (u8 property_id, value)
//! ```
//!
//! Property encodings:
//!
//! | id | property            | wire value                          |
//! |----|---------------------|-------------------------------------|
//! | 0  | price               | i64 (0 = absent)                    |
//! | 1  | bestBidPrice        | i64 (0 = absent)                    |
//! | 2  | bestAskPrice        | i64 (0 = absent)                    |
//! | 3  | publisherCount      | u16                                 |
//! | 4  | exponent            | i16                                 |
//! | 5  | confidence          | i64 (0 = absent)                    |
//! | 6  | fundingRate         | u8 exists flag, then i64 if set     |
//! | 7  | fundingTimestamp    | u8 exists flag, then u64 if set     |
//! | 8  | fundingRateInterval | u8 exists flag, then u64 if set     |
//! | 9  | marketSession       | u16 (0 regular, 1 pre, 2 post, ...) |
//! | 10 | emaPrice            | i64 (0 = absent)                    |
//! | 11 | emaConfidence       | i64 (0 = absent)                    |
//! | 12 | feedUpdateTimestamp | u8 exists flag, then u64 if set     |
//! | 13 | updateMarketSession | u8 exists flag, then u16 if set     |
//!
//! Any other property id, a truncated value or trailing bytes make the payload
//! invalid. The parser is pure Rust over a byte slice so it can be unit tested
//! without a Soroban environment.

/// Payload magic as it appears on the wire.
pub const PAYLOAD_MAGIC: [u8; 4] = [0x75, 0xd3, 0xc7, 0x93];
/// Largest payload accepted. A single-feed payload with every property is ~110 bytes.
pub const MAX_PAYLOAD_LEN: usize = 1024;
/// `fixed_rate@200ms`, the only channel that has a message on every 200 ms mark.
pub const CHANNEL_FIXED_RATE_200MS: u8 = 3;
/// `marketSession` value for the regular trading session.
pub const SESSION_REGULAR: u16 = 0;

/// Why a payload could not be parsed. Mapped to `Error::BadPayload` by the contract.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum ParseError {
    /// Payload does not start with [`PAYLOAD_MAGIC`].
    Magic,
    /// Payload ended in the middle of a field.
    Truncated,
    /// Unknown property id.
    UnknownProperty(u8),
    /// Bytes left over after the last feed.
    TrailingBytes,
    /// Payload longer than [`MAX_PAYLOAD_LEN`].
    TooLong,
}

/// The fields of one feed that Weekend Bell uses.
#[derive(Copy, Clone, Debug, Default, Eq, PartialEq)]
pub struct FeedData {
    /// Pyth Pro feed id (TSLA = 1435).
    pub feed_id: u32,
    /// Price mantissa; `None` when absent (zero on the wire).
    pub price: Option<i64>,
    /// Price exponent (e.g. -5).
    pub exponent: Option<i16>,
    /// Raw market session (0 = regular).
    pub market_session: Option<u16>,
    /// Number of publishers aggregated into the price.
    pub publisher_count: Option<u16>,
    /// v3: `feedUpdateTimestamp` (µs), the time the feed's price last changed.
    /// `None` when the property is absent or its exists-flag is 0.
    pub feed_update_us: Option<u64>,
}

/// Header of a payload plus the one feed the caller asked for.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct Update {
    /// Message timestamp in microseconds since the Unix epoch.
    pub timestamp_us: u64,
    /// Channel id (3 = `fixed_rate@200ms`).
    pub channel: u8,
    /// The requested feed, if the payload contains it.
    pub feed: Option<FeedData>,
}

/// Little-endian cursor over a byte slice.
struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], ParseError> {
        let end = self.pos.checked_add(n).ok_or(ParseError::Truncated)?;
        let out = self.data.get(self.pos..end).ok_or(ParseError::Truncated)?;
        self.pos = end;
        Ok(out)
    }

    fn u8(&mut self) -> Result<u8, ParseError> {
        Ok(self.take(1)?[0])
    }

    fn u16(&mut self) -> Result<u16, ParseError> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn u32(&mut self) -> Result<u32, ParseError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn u64(&mut self) -> Result<u64, ParseError> {
        let b = self.take(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(b);
        Ok(u64::from_le_bytes(a))
    }

    /// i64 where zero means "absent".
    fn nonzero_i64(&mut self) -> Result<Option<i64>, ParseError> {
        let v = self.u64()? as i64;
        Ok(if v == 0 { None } else { Some(v) })
    }

    /// Reads an optional u64: a flag byte, then the value when the flag is set.
    fn flagged_u64(&mut self) -> Result<Option<u64>, ParseError> {
        Ok(if self.u8()? != 0 {
            Some(self.u64()?)
        } else {
            None
        })
    }

    /// Skips an optional value: a flag byte, then `n` bytes when the flag is set.
    fn skip_flagged(&mut self, n: usize) -> Result<(), ParseError> {
        if self.u8()? != 0 {
            self.take(n)?;
        }
        Ok(())
    }
}

/// Parses a verified payload and extracts the feed `want_feed`.
///
/// Every feed is parsed (so malformed payloads are rejected as a whole), but only
/// the requested feed is returned. If the feed appears more than once, the first
/// occurrence wins.
pub fn parse(data: &[u8], want_feed: u32) -> Result<Update, ParseError> {
    if data.len() > MAX_PAYLOAD_LEN {
        return Err(ParseError::TooLong);
    }
    let mut r = Reader { data, pos: 0 };
    if r.take(4)? != PAYLOAD_MAGIC {
        return Err(ParseError::Magic);
    }
    let timestamp_us = r.u64()?;
    let channel = r.u8()?;
    let n_feeds = r.u8()?;

    let mut found: Option<FeedData> = None;
    for _ in 0..n_feeds {
        let feed = parse_feed(&mut r)?;
        if found.is_none() && feed.feed_id == want_feed {
            found = Some(feed);
        }
    }
    if r.pos != data.len() {
        return Err(ParseError::TrailingBytes);
    }
    Ok(Update {
        timestamp_us,
        channel,
        feed: found,
    })
}

fn parse_feed(r: &mut Reader) -> Result<FeedData, ParseError> {
    let mut feed = FeedData {
        feed_id: r.u32()?,
        ..FeedData::default()
    };
    let n_props = r.u8()?;
    for _ in 0..n_props {
        match r.u8()? {
            0 => feed.price = r.nonzero_i64()?,
            1 | 2 | 5 | 10 | 11 => {
                r.u64()?;
            }
            3 => feed.publisher_count = Some(r.u16()?),
            4 => feed.exponent = Some(r.u16()? as i16),
            6..=8 => r.skip_flagged(8)?,
            12 => feed.feed_update_us = r.flagged_u64()?,
            9 => feed.market_session = Some(r.u16()?),
            13 => r.skip_flagged(2)?,
            id => return Err(ParseError::UnknownProperty(id)),
        }
    }
    Ok(feed)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A synthetic payload in the layout of SPEC.md's example (made-up prices; real
    /// Pyth data is not redistributed).
    const TSLA_OPEN: &str = "75d3c793002a6ce09862060003019b05000008\
        00005a620200000000\
        01fb59620200000000\
        02055a620200000000\
        04fbff\
        031300\
        090000\
        0c01002a6ce098620600\
        05e030000000000000";

    fn bytes(h: &str) -> std::vec::Vec<u8> {
        hex::decode(h).unwrap()
    }

    #[test]
    fn parses_spec_example() {
        let u = parse(&bytes(TSLA_OPEN), 1435).unwrap();
        assert_eq!(u.timestamp_us, 1_797_258_600_000_000);
        assert_eq!(u.channel, 3);
        let f = u.feed.unwrap();
        assert_eq!(f.price, Some(40_000_000));
        assert_eq!(f.exponent, Some(-5));
        assert_eq!(f.market_session, Some(0));
        assert_eq!(f.publisher_count, Some(19));
        assert_eq!(f.feed_update_us, Some(1_797_258_600_000_000));
    }

    #[test]
    fn missing_feed_is_none() {
        assert_eq!(parse(&bytes(TSLA_OPEN), 1363).unwrap().feed, None);
    }

    #[test]
    fn zero_price_is_absent() {
        let h = TSLA_OPEN.replace("00005a620200000000", "000000000000000000");
        assert_eq!(parse(&bytes(&h), 1435).unwrap().feed.unwrap().price, None);
    }

    #[test]
    fn rejects_malformed() {
        let good = bytes(TSLA_OPEN);
        let mut bad_magic = good.clone();
        bad_magic[0] ^= 1;
        assert_eq!(parse(&bad_magic, 1435), Err(ParseError::Magic));
        assert_eq!(
            parse(&good[..good.len() - 1], 1435),
            Err(ParseError::Truncated)
        );
        let mut trailing = good.clone();
        trailing.push(0);
        assert_eq!(parse(&trailing, 1435), Err(ParseError::TrailingBytes));
        // Property id 0x0e is unknown.
        let unknown = TSLA_OPEN.replace("05e030000000000000", "0ee030000000000000");
        assert_eq!(
            parse(&bytes(&unknown), 1435),
            Err(ParseError::UnknownProperty(14))
        );
        assert_eq!(parse(&[], 1435), Err(ParseError::Truncated));
    }

    #[test]
    fn handles_any_property_order_and_flagged_values() {
        // session first, then exponent, then an absent feedUpdateTimestamp, then price,
        // plus a present fundingRate and an updateMarketSession.
        let h = "75d3c793002a6ce09862060003019b05000006\
            090100\
            04fbff\
            0c00\
            06010100000000000000\
            0d010000\
            00005a620200000000";
        let f = parse(&bytes(h), 1435).unwrap().feed.unwrap();
        assert_eq!(f.market_session, Some(1));
        assert_eq!(f.exponent, Some(-5));
        assert_eq!(f.price, Some(40_000_000));
        assert_eq!(f.feed_update_us, None);
    }
}
