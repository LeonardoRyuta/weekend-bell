//! LMSR maths under random trade sequences, inside the contract's own bounds
//! (2 to 16 buckets, `MIN_B <= b <= MAX_B`, shares `<= MAX_SHARES`). Checks after
//! every trade: collateral (deposit + buys - sells) covers every outcome, a buy
//! sold straight back never profits, and prices sum to 1. Any panic (overflow,
//! `ln` of a non-positive) is a finding.
#![no_main]

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use weekend_bell::math::{self, Arr, MAX_N, SCALE};

const MIN_B: i128 = 10_000_000;
const MAX_B: i128 = 1_000_000_000_000_000;
const MAX_SHARES: i128 = 1_000_000_000_000_000_000;

#[derive(Arbitrary, Debug)]
struct Input {
    weights: [u16; MAX_N],
    n: u8,
    b: u64,
    trades: Vec<(bool, u8, u64)>,
}

fuzz_target!(|inp: Input| {
    let n = 2 + inp.n as usize % (MAX_N - 1);
    // A valid prior: each >= 1 bps, summing to 10,000.
    let w: Vec<u32> = inp.weights[..n].iter().map(|&x| x as u32 + 1).collect();
    let tot: u32 = w.iter().sum();
    let mut p: Vec<u32> = w.iter().map(|&x| (x * 10_000 / tot).max(1)).collect();
    let sum: i64 = p.iter().map(|&x| x as i64).sum();
    let k = (0..n).max_by_key(|&i| p[i]).unwrap();
    let fixed = p[k] as i64 + 10_000 - sum;
    if fixed < 1 {
        return;
    }
    p[k] = fixed as u32;
    let ln_p: Vec<i128> = p.iter().map(|&x| math::ln_bps(x)).collect();
    let b = MIN_B + (inp.b as i128 % (MAX_B - MIN_B + 1));
    let min_p = *p.iter().min().unwrap();
    let mut collateral = math::max_loss(min_p, b);
    let mut s: Arr = [0; MAX_N];
    for &(buy, bucket, amt) in inp.trades.iter().take(64) {
        let i = bucket as usize % n;
        let before = s;
        if buy {
            let d = amt as i128 % (8 * b) + 1;
            if s[i] + d > MAX_SHARES {
                continue;
            }
            s[i] += d;
            let cost = math::buy_cost(&ln_p, &before[..n], &s[..n], b);
            let back = math::sell_proceeds(&ln_p, &s[..n], &before[..n], b);
            assert!(back < cost, "round trip profits: paid {cost}, back {back}");
            collateral += cost;
        } else {
            if s[i] == 0 {
                continue;
            }
            let d = amt as i128 % s[i] + 1;
            s[i] -= d;
            collateral -= math::sell_proceeds(&ln_p, &before[..n], &s[..n], b);
        }
        for &x in &s[..n] {
            assert!(
                collateral >= x,
                "insolvent: collateral {collateral} < payout {x}"
            );
        }
        let x = math::state(&ln_p, &s[..n], b);
        let total: i128 = math::prices(&x[..n], SCALE)[..n].iter().sum();
        assert!((total - SCALE).abs() <= 1_000_000, "prices sum to {total}");
    }
});
