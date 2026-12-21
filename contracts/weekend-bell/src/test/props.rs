//! Randomised property tests (deterministic xorshift seeds, no extra crates).

use soroban_sdk::{Address, Vec};

use super::fixtures;
use super::setup::*;
use crate::{storage, Error, ODDS_SCALE};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

/// A random trade vector: 1 to 3 buckets, each up to `max` base units.
fn random_shares(c: &Ctx, rng: &mut Rng, max: i128) -> Vec<i128> {
    let mut v = storage::zeros(&c.env, 11);
    for _ in 0..1 + rng.below(3) {
        let i = rng.below(11) as u32;
        v.set(i, 1 + rng.below(max as u64) as i128);
    }
    v
}

/// Random buys and sells by three traders. After every trade the pool holds
/// `collateral + fees`, odds sum to ~1, and collateral covers every outcome. At the
/// end every winner is paid, the funder withdraws, and the contract is exactly empty.
#[test]
fn solvency_under_random_trading() {
    let fx = fixtures::load("QQQ_2026-02-17");
    for seed in 1..=6u64 {
        let c = Ctx::for_fixture(&fx);
        c.env.cost_estimate().budget().reset_unlimited();
        let id = c.create(&fx);
        let users: [Address; 3] = [c.alice.clone(), c.bob.clone(), c.carol.clone()];
        let mut rng = Rng(seed * 0x2545_f491_4f6c_dd1d);
        for _ in 0..60 {
            let u = &users[rng.below(3) as usize];
            if rng.below(3) < 2 {
                let max = [ONE, 20 * ONE, 300 * ONE][rng.below(3) as usize];
                let s = random_shares(&c, &mut rng, max);
                c.wb.buy(u, &id, &s, &i128::MAX);
            } else {
                // Sell a random fraction of a random holding.
                let pos = c.wb.position(&id, u);
                let i = rng.below(11) as u32;
                let held = pos.get_unchecked(i);
                if held > 0 {
                    let amt = 1 + rng.below(held as u64) as i128;
                    c.wb.sell(u, &id, &c.one(i, amt), &0);
                }
            }
            let m = c.wb.get_market(&id);
            assert_eq!(c.balance(&c.wb.address), m.collateral + m.fees);
            for s in m.shares.iter() {
                assert!(m.collateral >= s, "insolvent: {} < {}", m.collateral, s);
            }
            let sum: i128 = c.wb.odds(&id).iter().sum();
            assert!((ODDS_SCALE - 11..=ODDS_SCALE).contains(&sum));
        }
        c.close();
        c.wb.settle(&id, &fx.open.bytes(&c.env));
        let w = c.wb.get_market(&id).winning;
        for u in &users {
            if c.wb.position(&id, u).get_unchecked(w) > 0 {
                c.wb.claim(u, &id);
            } else {
                assert_eq!(c.wb.try_claim(u, &id), Err(Ok(Error::NothingToClaim)));
            }
        }
        assert!(c.wb.withdraw_funder(&id) >= 0);
        assert_eq!(c.balance(&c.wb.address), 0);
    }
}

/// From random market states, buying a vector and selling it straight back never
/// returns more than was paid.
#[test]
fn buy_then_sell_never_profits() {
    let fx = fixtures::load("TSLA_2026-02-23");
    let c = Ctx::for_fixture(&fx);
    c.env.cost_estimate().budget().reset_unlimited();
    let id = c.create(&fx);
    let mut rng = Rng(0xdead_beef);
    for _ in 0..80 {
        // Move the market with someone else's trade.
        let s = random_shares(&c, &mut rng, 200 * ONE);
        c.wb.buy(&c.bob, &id, &s, &i128::MAX);
        let s = random_shares(&c, &mut rng, 100 * ONE);
        let a0 = c.balance(&c.alice);
        let paid = c.wb.buy(&c.alice, &id, &s, &i128::MAX);
        let got = c.wb.sell(&c.alice, &id, &s, &0);
        assert!(got < paid, "paid {paid} got {got}");
        assert!(c.balance(&c.alice) < a0);
        // Same with fees ignored: quotes are path independent up to rounding.
        let q_buy = c.wb.quote_buy(&id, &s);
        let q_sell_after = {
            c.wb.buy(&c.alice, &id, &s, &i128::MAX);
            let q = c.wb.quote_sell(&id, &s);
            c.wb.sell(&c.alice, &id, &s, &0);
            q
        };
        assert!(q_sell_after < q_buy);
    }
}

/// A sequence of small buys costs at least as much as one big buy (no splitting
/// arbitrage beyond rounding, which favours the pool).
#[test]
fn splitting_does_not_help() {
    let fx = fixtures::load("TSLA_2026-02-23");
    let c = Ctx::for_fixture(&fx);
    c.env.cost_estimate().budget().reset_unlimited();
    let id = c.create(&fx);
    let whole = c.wb.quote_buy(&id, &c.one(4, 100 * ONE));
    let mut split = 0;
    for _ in 0..10 {
        split += c.wb.buy(&c.alice, &id, &c.one(4, 10 * ONE), &i128::MAX);
    }
    assert!(split >= whole, "split {split} < whole {whole}");
}
