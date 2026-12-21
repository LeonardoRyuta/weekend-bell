//! Fixed-point LMSR maths.
//!
//! All real numbers are `i128` scaled by [`SCALE`] = 1e18. `exp` and `ln` use range
//! reduction plus short series, accurate to a few units in the last place (about
//! 1e-17 absolute for the ranges used here). The LMSR cost is evaluated with the
//! log-sum-exp trick, so no intermediate exponent ever exceeds 1.
//!
//! The market state is kept as `x_i = q_i / b = ln(p_i) + s_i / b`, where `p_i` is
//! the prior, `s_i` the outstanding shares and `b` the liquidity parameter. Then
//! `C(q) = b * LSE(x)` and the price of bucket i is `exp(x_i - LSE(x))`.
//!
//! Rounding always favours the pool: the series error is far below one token base
//! unit for every allowed `b`, and token amounts are rounded outward by
//! [`ROUNDING_GUARD`] base units on top of ceil/floor.

/// Fixed-point one.
pub const SCALE: i128 = 1_000_000_000_000_000_000;
/// ln(2) at 1e18.
pub const LN2: i128 = 693_147_180_559_945_309;
/// sqrt(2) at 1e18.
const SQRT2: i128 = 1_414_213_562_373_095_049;
/// Below this exponent `exp` is under one ulp, so it returns 0.
const EXP_MIN: i128 = -42 * SCALE;
/// Extra base units charged on buys and withheld on sells to absorb series error.
pub const ROUNDING_GUARD: i128 = 1;
/// Number of outcome buckets of the default layout (10 edges).
pub const N: u32 = 11;
/// v3: most buckets a market may have (edges + 1).
pub const MAX_N: usize = 16;
/// v3: fewest buckets a market may have.
pub const MIN_N: usize = 2;
/// Fixed-size scratch array; a market with `n` buckets uses the first `n` entries.
pub type Arr = [i128; MAX_N];

/// `a * b / SCALE`, truncated toward zero.
#[inline]
fn mul(a: i128, b: i128) -> i128 {
    a * b / SCALE
}

/// `ceil(a / b)` for `a >= 0`, `b > 0`.
#[inline]
pub fn div_ceil(a: i128, b: i128) -> i128 {
    (a + b - 1) / b
}

/// `exp(y)` for `y <= 0` (values above 0 are clamped to 0, giving 1).
///
/// Writes `y = -n*ln2 + r` with `|r| <= ln2/2`, sums the Taylor series of `exp(r)`
/// and shifts right by `n`.
pub fn exp_neg(y: i128) -> i128 {
    let y = if y > 0 { 0 } else { y };
    if y < EXP_MIN {
        return 0;
    }
    // n = round(-y / ln2), so r = y + n*ln2 lies in [-ln2/2, ln2/2].
    let n = (-y + LN2 / 2) / LN2;
    let r = y + n * LN2;
    let mut sum = SCALE;
    let mut term = SCALE;
    let mut i: i128 = 1;
    while i <= 24 {
        term = term * r / (i * SCALE);
        if term == 0 {
            break;
        }
        sum += term;
        i += 1;
    }
    sum >> n
}

/// Natural logarithm of `x > 0` (fixed point). Panics on `x <= 0`, which callers
/// rule out.
///
/// Writes `x = 2^k * m` with `m` in `[1/sqrt2, sqrt2)` and uses
/// `ln m = 2 * atanh((m-1)/(m+1))`, whose series converges fast for `|u| <= 0.172`.
pub fn ln(x: i128) -> i128 {
    assert!(x > 0, "ln of non-positive");
    // SCALE has 60 significant bits; normalise x to the same bit length.
    let bits = 128 - x.leading_zeros() as i32;
    let mut k = bits - 60;
    let mut m = if k >= 0 { x >> k } else { x << (-k) };
    // Now m is in [2^59, 2^60), i.e. roughly [0.576, 1.153]; move it into [1/sqrt2, sqrt2).
    while m >= SQRT2 {
        m >>= 1;
        k += 1;
    }
    while m * 2 < SQRT2 {
        m <<= 1;
        k -= 1;
    }
    let u = (m - SCALE) * SCALE / (m + SCALE);
    let u2 = mul(u, u);
    let mut term = u;
    let mut sum = u;
    let mut j: i128 = 1;
    while j <= 30 {
        term = mul(term, u2);
        if term == 0 {
            break;
        }
        sum += term / (2 * j + 1);
        j += 1;
    }
    2 * sum + (k as i128) * LN2
}

/// Log-sum-exp: `ln(sum_i exp(x_i))`, computed as `max + ln(sum exp(x_i - max))`.
pub fn lse(x: &[i128]) -> i128 {
    let mut max = i128::MIN;
    for &v in x {
        if v > max {
            max = v;
        }
    }
    let mut sum: i128 = 0;
    for &v in x {
        sum += exp_neg(v - max);
    }
    max + ln(sum)
}

/// `ln(p)` for a prior given in basis points (1..=10000).
pub fn ln_bps(p_bps: u32) -> i128 {
    ln(p_bps as i128 * SCALE / 10_000)
}

/// LMSR state vector `x_i = ln(p_i) + s_i / b` (fixed point) for the first
/// `ln_prior.len()` buckets; the rest of the array is zero.
pub fn state(ln_prior: &[i128], shares: &[i128], b: i128) -> Arr {
    let mut x = [0i128; MAX_N];
    for i in 0..ln_prior.len() {
        x[i] = ln_prior[i] + shares[i] * SCALE / b;
    }
    x
}

/// Cost in token base units of moving the outstanding shares from `before` to
/// `after` (componentwise `after >= before`), rounded up plus the guard.
pub fn buy_cost(ln_prior: &[i128], before: &[i128], after: &[i128], b: i128) -> i128 {
    let n = ln_prior.len();
    let d = lse(&state(ln_prior, after, b)[..n]) - lse(&state(ln_prior, before, b)[..n]);
    let d = if d < 0 { 0 } else { d };
    div_ceil(b * d, SCALE) + ROUNDING_GUARD
}

/// Proceeds in token base units of moving the outstanding shares from `before`
/// down to `after`, rounded down minus the guard (never negative).
pub fn sell_proceeds(ln_prior: &[i128], before: &[i128], after: &[i128], b: i128) -> i128 {
    let n = ln_prior.len();
    let d = lse(&state(ln_prior, before, b)[..n]) - lse(&state(ln_prior, after, b)[..n]);
    let v = b * d / SCALE - ROUNDING_GUARD;
    if v < 0 {
        0
    } else {
        v
    }
}

/// Funder deposit: `ceil(b * ln(1 / min_i p_i))` plus the guard. This is the most the
/// market maker can lose.
pub fn max_loss(min_prior_bps: u32, b: i128) -> i128 {
    let neg_ln = -ln_bps(min_prior_bps);
    div_ceil(b * neg_ln, SCALE) + ROUNDING_GUARD
}

/// Instantaneous prices `exp(x_i - LSE(x))` of the buckets in `x`, scaled to
/// `out_scale` and rounded down; the rest of the array is zero.
pub fn prices(x: &[i128], out_scale: i128) -> Arr {
    let l = lse(x);
    let mut p = [0i128; MAX_N];
    for i in 0..x.len() {
        p[i] = exp_neg(x[i] - l) * out_scale / SCALE;
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(v: i128) -> f64 {
        v as f64 / SCALE as f64
    }
    fn fx(v: f64) -> i128 {
        (v * SCALE as f64) as i128
    }

    /// Deterministic xorshift RNG so the property tests need no extra crates.
    pub struct Rng(pub u64);
    impl Rng {
        pub fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        pub fn unit(&mut self) -> f64 {
            (self.next() >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    #[test]
    fn exp_matches_f64() {
        let mut rng = Rng(0x9e3779b97f4a7c15);
        for _ in 0..5000 {
            let y = -rng.unit() * 40.0;
            let got = f(exp_neg(fx(y)));
            let want = y.exp();
            let err = (got - want).abs();
            assert!(err <= want * 1e-12 + 1e-17, "exp({y}) = {got}, want {want}");
        }
        assert_eq!(exp_neg(0), SCALE);
        assert_eq!(exp_neg(-50 * SCALE), 0);
    }

    #[test]
    fn ln_matches_f64() {
        let mut rng = Rng(12345);
        for _ in 0..5000 {
            let x = (rng.unit() * 30.0 - 15.0).exp();
            // Compare against the exact fixed-point input, not the f64 one.
            let xi = fx(x);
            let got = f(ln(xi));
            let want = f(xi).ln();
            assert!((got - want).abs() <= 1e-12, "ln({x}) = {got}, want {want}");
        }
        assert_eq!(ln(SCALE), 0);
        assert!((ln(2 * SCALE) - LN2).abs() <= 2);
        assert!((ln(SCALE / 10_000) - fx(-9.210340371976184)).abs() < 10_000);
    }

    #[test]
    fn cost_matches_f64_reference() {
        let mut rng = Rng(777);
        for _ in 0..300 {
            let b: i128 = 10_000_000 * (1 + (rng.next() % 10_000) as i128);
            let mut ln_p = [0i128; 11];
            let mut pf = [0f64; 11];
            let mut raw = [0u32; 11];
            let mut tot = 0;
            for r in raw.iter_mut() {
                *r = 1 + (rng.next() % 2000) as u32;
                tot += *r;
            }
            for i in 0..11 {
                let bps = (raw[i] * 10_000 / tot).max(1);
                ln_p[i] = ln_bps(bps);
                pf[i] = bps as f64 / 10_000.0;
            }
            let mut s0 = [0i128; 11];
            let mut s1 = [0i128; 11];
            for i in 0..11 {
                s0[i] = (rng.next() % (3 * b as u64)) as i128;
                s1[i] = s0[i] + (rng.next() % (b as u64)) as i128;
            }
            let cf = |s: &[i128; 11]| {
                let x: std::vec::Vec<f64> = (0..11)
                    .map(|i| pf[i].ln() + s[i] as f64 / b as f64)
                    .collect();
                let m = x.iter().cloned().fold(f64::MIN, f64::max);
                b as f64 * (m + x.iter().map(|v| (v - m).exp()).sum::<f64>().ln())
            };
            let want = cf(&s1) - cf(&s0);
            let got = buy_cost(&ln_p, &s0, &s1, b) as f64;
            assert!(
                got >= want - 1e-6 * want.abs().max(1.0),
                "cost below reference"
            );
            assert!(
                (got - want).abs() <= 2.0 + want.abs() * 1e-9,
                "cost {got} vs {want}"
            );
        }
    }

    #[test]
    fn prices_sum_to_one() {
        let ln_p = [ln_bps(909); 11];
        let s = [
            0,
            5,
            1_000_000_000,
            3,
            0,
            99_999_999,
            0,
            0,
            7,
            0,
            123_456_789,
        ];
        let x = state(&ln_p, &s, 1_000_000_000);
        let p = prices(&x[..11], 10_000_000);
        let sum: i128 = p.iter().sum();
        assert!((10_000_000 - 11..=10_000_000).contains(&sum), "sum {sum}");
    }

    #[test]
    fn max_loss_value() {
        // b = 100 tokens, min prior 1% -> 100 * ln(100) = 460.517... tokens.
        let d = max_loss(100, 1_000_000_000);
        assert_eq!(d, 4_605_170_186 + ROUNDING_GUARD);
    }
}
