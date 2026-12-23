"""Capacity backtest: what market depth does a lending pool need behind Weekend Guard v2.2's cost-of-corruption check?

Weekend Guard v2.2 accepts a weekend step only if moving the forecast one 3% step costs at least what the step could
extract: Weekend Bell mark_cost(3%) >= secured x LTV x 3% x safety. Turned round, capacity = mark_cost(3%) / (3% x safety)
is the most borrowing the forecast can back (contracts/weekend-guard/README.md, "v2.2").

mark_cost is the cheapest single trade (the outer bucket) that moves the LMSR mean by 3%, the cheaper of up and down.
For an outer bucket k with price p moved to p', the trade costs b ln((1 - p) / (1 - p')) plus the 1% fee, so capacity is
exactly linear in b for a given market state. What changes from weekend to weekend is the state: how far the forecast
already sits from Friday's close and how spread out it is. This replays the 318 weekends of rows.json (11 symbols, the
same weekends as BACKTEST.md) in two states:

  prior     no trades: the opening prior Normal(0, sd0), floored at 1% per bucket (as the keeper's priorBps);
  informed  the market traded to the Sunday-perp estimate Normal(beta x sig, max(rsd, 0.5)) (bt2.py's skilled trader),
            floored at 0.5% per bucket.

It prints, per depth b in {300, 1k, 3k, 10k} USDC, the capacity distribution, and the depth a $1M pool needs at 1x and
2x safety. Output: capacity.json (aggregates only, derived from rows.json). No price data is written.

Run:   python backtest/capacity.py            (writes backtest/capacity.json)
Check: python backtest/capacity.py --check    (asserts the closed form against the contract test value and that
                                               capacity.json is up to date)
"""
import json, math, os, statistics as st, sys

HERE = os.path.dirname(os.path.abspath(__file__))
EDGES = [-600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600]  # Weekend Bell v3 live ranges, bps
N = len(EDGES) + 1
MIDS = [EDGES[0] - 100] + [(EDGES[i - 1] + EDGES[i]) / 2 for i in range(1, N - 1)] + [EDGES[-1] + 100]
STEP = 300      # Config::max_move_bps
FEE = 0.01      # 100 bps
DEPTHS = [300, 1_000, 3_000, 10_000]
POOL = 1_000_000


def normal(mu_bps, sd_bps, floor):
    phi = lambda x: 0.5 * (1 + math.erf(x / math.sqrt(2)))
    cdf = [0.0] + [phi((e - mu_bps) / sd_bps) for e in EDGES] + [1.0]
    p = [max(cdf[i + 1] - cdf[i], floor) for i in range(N)]
    s = sum(p)
    return [x / s for x in p]


def step_cost(p, x_bps, b):
    """Weekend Bell mark_cost(x).cost for an LMSR in state p (prices), depth b: buy the outer bucket in the direction
    of the move until the mean moves x bps (relative). None if unreachable (past the outer midpoint)."""
    e = sum(pi * m for pi, m in zip(p, MIDS))
    target = e + x_bps * (10_000 + e) / 10_000
    k = N - 1 if x_bps > 0 else 0
    pk = p[k]
    e_rest = (e - pk * MIDS[k]) / (1 - pk)
    pn = (target - e_rest) / (MIDS[k] - e_rest)
    if not (pk < pn < 1):
        return None
    return b * math.log((1 - pk) / (1 - pn)) * (1 + FEE)


def capacity_per_b(p, safety=1.0):
    """capacity / b: the cheaper direction's cost of one step, over step x safety."""
    costs = [c for c in (step_cost(p, STEP, 1.0), step_cost(p, -STEP, 1.0)) if c is not None]
    return min(costs) / (STEP / 10_000 * safety) if costs else 0.0


def pct(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, max(0, round(q * (len(xs) - 1))))]


def run():
    rows = json.load(open(os.path.join(HERE, 'rows.json')))
    states = {
        'prior': [normal(0, 100 * r['sd0'], 0.01) for r in rows],
        'informed': [normal(100 * r['beta'] * r['sig'], 100 * max(r['rsd'], 0.5), 0.005) for r in rows],
    }
    out = {'weekends': len(rows), 'step_bps': STEP, 'fee_bps': 100, 'edges_bps': EDGES, 'pool_usd': POOL, 'states': {}}
    for name, ps in states.items():
        c = [capacity_per_b(p) for p in ps]
        s = {
            'capacity_per_usd_of_b': {'min': round(min(c), 2), 'p5': round(pct(c, 0.05), 2),
                                      'median': round(st.median(c), 2), 'max': round(max(c), 2)},
            'by_depth': {},
            'b_for_1m_pool': {
                '1x_median': round(POOL / st.median(c)), '1x_p5': round(POOL / pct(c, 0.05)),
                '2x_median': round(2 * POOL / st.median(c)), '2x_p5': round(2 * POOL / pct(c, 0.05)),
            },
        }
        for b in DEPTHS:
            caps = [b * x for x in c]
            s['by_depth'][str(b)] = {
                'capacity_usd_median': round(st.median(caps)), 'capacity_usd_p5': round(pct(caps, 0.05)),
                'capacity_usd_min': round(min(caps)),
                'weekends_a_1m_pool_is_refused_pct': round(100 * sum(x < POOL for x in caps) / len(caps), 1),
            }
        out['states'][name] = s
    return out


def check(res):
    # The contract test (contracts/weekend-guard/src/test.rs, coc_refuses_...): b = 300, the live_bell prior,
    # mark_cost(+300) = 169.5635840 USDC (1_695_635_840 base units). The closed form must agree to a cent.
    prior = [x / 10_000 for x in [150, 300, 600, 900, 1_300, 1_750, 1_750, 1_300, 900, 600, 300, 150]]
    got = min(step_cost(prior, 300, 300), step_cost(prior, -300, 300))
    assert abs(got - 169.5635840) < 0.01, got
    for s in res['states'].values():
        caps = [s['by_depth'][str(b)]['capacity_usd_median'] for b in DEPTHS]
        assert caps == sorted(caps)
    saved = json.load(open(os.path.join(HERE, 'capacity.json')))
    assert saved == json.loads(json.dumps(res)), 'capacity.json is stale: run python backtest/capacity.py'
    print('capacity.py --check: ok (closed form matches the contract test: %.4f USDC)' % got)


def main():
    res = run()
    if '--check' in sys.argv:
        check(res)
        return
    json.dump(res, open(os.path.join(HERE, 'capacity.json'), 'w'), indent=2)
    print(f"{res['weekends']} weekends, one {STEP} bps step, 1x safety")
    for name, s in res['states'].items():
        c = s['capacity_per_usd_of_b']
        print(f"\n{name}: capacity per $1 of b: min {c['min']}, p5 {c['p5']}, median {c['median']}")
        print('  b (USDC)  capacity median  p5        weekends a $1M pool is refused')
        for b, d in s['by_depth'].items():
            print(f"  {int(b):>8,}  ${d['capacity_usd_median']:>13,}  ${d['capacity_usd_p5']:>8,}  {d['weekends_a_1m_pool_is_refused_pct']}%")
        n = s['b_for_1m_pool']
        print(f"  depth for a $1M pool: 1x b = ${n['1x_median']:,} (median weekend), ${n['1x_p5']:,} (95% of weekends); "
              f"2x b = ${n['2x_median']:,} / ${n['2x_p5']:,}")
    print('\nwrote backtest/capacity.json')


if __name__ == '__main__':
    main()
