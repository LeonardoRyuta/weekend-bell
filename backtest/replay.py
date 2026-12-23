"""Lender replay over the 318 stock-weekends of the backtest (see docs/BACKTEST.md, "Lender replay").

A simple lender holds tokenized-stock collateral over the weekend and has to price it from Friday's close to
Monday's open. We replay four weekend price policies against the real Monday open:

  frozen  Friday's close all weekend (what most stock oracles do today)
  perp    the raw weekend perp, read every hour, Friday 16:00 ET to Monday 09:00 ET
  guard   Weekend Guard over a perp-like forecast (ASSUMPTION, see below)
  truth   the real Monday open (Yahoo), the yardstick

and count wrong liquidations (liquidated on the weekend price although the Monday open says healthy),
missed liquidations (never flagged, but unhealthy at the open) and the dollars behind both, per $1M lent.
Then we add a synthetic push on Sunday (like the XYZ100 perp's -3.5%) and compare the perp with the guard.

ASSUMPTION for the guard: we have no Weekend Bell forecast history for these weekends, so the forecast is
approximated by the perp itself until the market's trading close (Sunday 18:00 ET, then frozen until the open),
passed through the guard's rules exactly as configured on testnet: from the Friday reference, at most 3% per
snapshot, snapshots at least 5 minutes apart, and a +-10% band with policy Refuse (no price, so no borrow and
no liquidation while outside the band). A second variant (guard_to_open) applies the same rules to a forecast that
kept trading until the open, to separate the guard's rules from the market's Sunday close.

Inputs (all committed, derived numbers only):
  rows.json   per stock-weekend: s, d (Friday), g = 100*ln(Monday open / Friday close), sig (Sunday perp move)
  paths.json  per stock-weekend: extremes of the hourly perp path, in % from the Friday 16:00 perp price
Rebuilding paths.json needs the raw Hyperliquid and Yahoo downloads (python fetch.py; not committed):
  python replay.py --build [dir with hl_*.json and y_*.json]
Run:      python replay.py            (prints the tables, writes replay.json)
"""
import json, math, os, sys, statistics as st, datetime as dt

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------- lender and guard parameters ----------------
MAX_LTV = 0.75        # borrow limit (debt / collateral value)
LT = 0.85             # liquidation threshold
BONUS = 0.05          # liquidation bonus: an innocent borrower liquidated by mistake loses this share of the debt
LTVS = [0.50 + 0.005 * i for i in range(70)]   # 70 borrowers spread evenly from 50% to 84.5% LTV at Friday's close
BAND = 0.10           # guard band around the Friday reference (Refuse)
STEP = 0.03           # guard: largest move per snapshot
STEPS_PER_HOUR = 12   # guard: snapshots at least 5 minutes apart
LENT = 1_000_000      # dollars lent per stock-weekend, spread evenly over LTVS

# ---------------- build paths.json from the raw downloads (local only) ----------------
def build(src):
    from zoneinfo import ZoneInfo
    Z = ZoneInfo('America/New_York')
    rows = json.load(open(os.path.join(HERE, 'rows.json')))
    out, max_hour_move = [], 0.0
    cache = {}
    for r in rows:
        s = r['s']
        if s not in cache:
            hl = {int(t) // 1000: c for t, c in json.load(open(os.path.join(src, f'hl_{s}.json')))}
            yp = os.path.join(src, f'y_{s}.json')
            y = json.load(open(yp if os.path.exists(yp) else os.path.join(HERE, f'y_{s}.json')))
            days = sorted(dt.datetime.fromtimestamp(t, Z).date() for t, o, c in y if o and c)
            cache[s] = (hl, days)
        hl, days = cache[s]
        d0 = dt.date.fromisoformat(r['d'])
        d1 = next(x for x in days if x > d0)                       # the next trading day (Monday, or Tuesday after a holiday)
        at = lambda day, h: int(dt.datetime(day.year, day.month, day.day, h, 0, tzinfo=Z).timestamp())
        t0 = at(d0, 15)                                            # candle 15:00-16:00 ET Friday (bt.py's reference)
        p0 = hl[t0]
        eve = d1 - dt.timedelta(days=1)
        t_close, t_push, t_end = at(eve, 17), at(eve, 13), at(d1, 8)  # closes at 18:00, 14:00, 09:00 ET
        path = [(t, 100 * math.log(hl[t] / p0)) for t in range(t0 + 3600, t_end + 1, 3600) if t in hl]
        sun = [m for t, m in path if t <= t_close]
        prev = 0.0
        for t, m in path:
            max_hour_move = max(max_hour_move, abs(math.exp((m - prev) / 100) - 1)); prev = m
        at_close = [m for t, m in path if t <= t_close][-1]
        at_push = [m for t, m in path if t <= t_push][-1]
        # the guard's served path organically: perp until the trading close, then frozen; outside the band -> refused
        g_path = sun + [at_close] * sum(1 for t, _ in path if t > t_close)
        inside = [m for m in g_path if abs(math.exp(m / 100) - 1) <= BAND]
        inside_full = [m for _, m in path if abs(math.exp(m / 100) - 1) <= BAND]   # if the forecast traded until the open
        out.append(dict(s=s, d=r['d'], d1=str(d1), hours=len(path),
                        lo=round(min(m for _, m in path), 4), hi=round(max(m for _, m in path), 4),
                        lo_sun=round(min(sun), 4), hi_sun=round(max(sun), 4),
                        close=round(at_close, 4), push=round(at_push, 4), end=round(path[-1][1], 4),
                        g_lo=round(min(inside), 4) if inside else None, g_hi=round(max(inside), 4) if inside else None,
                        g_refused=len(g_path) - len(inside),
                        g_lo_full=round(min(inside_full), 4) if inside_full else None))
    meta = dict(note='Derived from Hyperliquid trade.xyz hourly perp closes (public API) and Yahoo daily data; '
                     'values are 100*ln(perp/perp at Friday 16:00 ET). Raw prices are not committed.',
                max_hourly_move=round(max_hour_move, 4), rows=len(out))
    json.dump(dict(meta=meta, rows=out), open(os.path.join(HERE, 'paths.json'), 'w'), indent=0)
    print(f'paths.json: {len(out)} stock-weekends; largest one-hour perp move {100 * max_hour_move:.1f}% '
          f'(the guard can move {100 * ((1 + STEP) ** STEPS_PER_HOUR - 1):.0f}% an hour, so its step cap never binds on these paths)')

# ---------------- the replay ----------------
pct = lambda m: math.exp(m / 100)   # log-% move -> price relative to Friday

def lender(price_lo, truth, served_any=True):
    """One stock-weekend, all borrowers. price_lo: lowest price the lender saw over the weekend (relative to Friday),
    None if it never had a price. truth: Monday open / Friday close. Returns counters and dollars."""
    per = LENT / len(LTVS)
    c = dict(wrong=0, missed=0, right=0, wrong_usd=0.0, missed_usd=0.0, baddebt_usd=0.0, liquidated=0)
    for L in LTVS:
        debt = per                     # each borrower owes `per` dollars; collateral worth debt / L at Friday
        coll = debt / L
        liq = price_lo is not None and debt > LT * coll * price_lo * (1 + 1e-12)
        bad_at_open = debt > LT * coll * truth
        if liq:
            c['liquidated'] += 1
            if bad_at_open: c['right'] += 1
            else: c['wrong'] += 1; c['wrong_usd'] += BONUS * debt
            # liquidated at the weekend price p (>= price_lo): lender shortfall if the collateral can't cover debt+bonus
            c['baddebt_usd'] += max(0.0, debt - coll * price_lo / (1 + BONUS))
        elif bad_at_open:
            c['missed'] += 1; c['missed_usd'] += debt
            c['baddebt_usd'] += max(0.0, debt - coll * truth / (1 + BONUS))   # liquidated at the open instead
    return c

def policies(p):
    """Lowest price each policy shows the lender (relative to Friday), or None if it never serves one."""
    return dict(
        frozen=1.0,
        perp=pct(p['lo']),
        guard=pct(p['g_lo']) if p['g_lo'] is not None else None,
        guard_to_open=pct(p['g_lo_full']) if p['g_lo_full'] is not None else None,   # same rules, forecast trading until the open
        truth=None,                     # filled per row
    )

def organic(rows, paths):
    tot = {k: dict(wrong=0, missed=0, right=0, wrong_usd=0.0, missed_usd=0.0, baddebt_usd=0.0, liquidated=0, worst_wrong_usd=0.0)
           for k in ('frozen', 'perp', 'guard', 'guard_to_open', 'truth')}
    err = {k: [] for k in ('frozen', 'perp', 'guard')}
    refused = 0
    for r in rows:
        p = paths[(r['s'], r['d'])]
        truth = pct(r['g'])
        pol = policies(p); pol['truth'] = truth
        for k, lo in pol.items():
            c = lender(min(lo, truth) if k == 'truth' else lo, truth)
            for f in c: tot[k][f] += c[f]
            tot[k]['worst_wrong_usd'] = max(tot[k]['worst_wrong_usd'], c['wrong_usd'])
        err['frozen'].append(abs(r['g'])); err['perp'].append(abs(r['g'] - p['end'])); err['guard'].append(abs(r['g'] - p['close']))
        refused += p['g_refused'] > 0
    n = len(rows)
    per_m = lambda usd: round(usd / n, 2)            # $ per $1M lent per stock-weekend
    res = {}
    for k, t in tot.items():
        res[k] = dict(wrong_liquidations=t['wrong'], missed_liquidations=t['missed'], right_liquidations=t['right'],
                      wrong_liq_cost_per_1m=per_m(t['wrong_usd']), missed_debt_per_1m=per_m(t['missed_usd']),
                      bad_debt_per_1m=per_m(t['baddebt_usd']), worst_weekend_wrong_liq_cost_per_1m=round(t['worst_wrong_usd'], 0))
    res['_error_vs_open_pct'] = {k: dict(mean=round(st.mean(v), 2), median=round(st.median(v), 2)) for k, v in err.items()}
    res['_guard_weekends_with_refusal'] = refused
    return res

def push_down(rows, paths, x, mode):
    """A push of -x (fraction) on the price source at Sunday 14:00 ET, on top of the real path.
    flash: one read (shorter than the guard's 5 minute snapshot interval). sustained: held for one hour."""
    out = {}
    for k in ('perp', 'guard'):
        wrong = extra = 0; usd = 0.0
        for r in rows:
            p = paths[(r['s'], r['d'])]
            truth = pct(r['g']); base = pct(p['push'])
            pushed = base * (1 - x)
            if k == 'perp':
                lo0 = pct(p['lo']); lo = min(lo0, pushed)
            else:
                lo0 = pct(p['g_lo']) if p['g_lo'] is not None else None
                g = base; served = []
                for i in range(1 if mode == 'flash' else STEPS_PER_HOUR):
                    g = max(g * (1 - STEP), pushed)            # one capped snapshot towards the pushed forecast
                    if abs(g - 1) <= BAND: served.append(g)   # outside the band: refused, not served
                lo = min([v for v in ([lo0] if lo0 is not None else []) + served]) if (lo0 is not None or served) else None
            c0, c1 = lender(lo0, truth), lender(lo, truth)
            wrong += c1['wrong']; extra += c1['wrong'] - c0['wrong']; usd += c1['wrong_usd']
        out[k] = dict(wrong_liquidations=wrong, of_which_from_push=extra, wrong_liq_cost_per_1m=round(usd / len(rows), 2))
    return out

def push_up(rows, paths, x, mode):
    """An attacker posts collateral worth $1M at Friday's close, pushes the price source up x at Sunday 14:00 ET,
    borrows the maximum (75% LTV) at the served price and walks away. Lender loss = debt - collateral at the open."""
    out = {}
    for k in ('perp', 'guard'):
        borrowed, losses = [], []
        for r in rows:
            p = paths[(r['s'], r['d'])]
            truth = pct(r['g']); base = pct(p['push'])
            pushed = base * (1 + x)
            if k == 'perp':
                served = pushed
            else:
                g = base; best = base if abs(base - 1) <= BAND else None
                for i in range(1 if mode == 'flash' else STEPS_PER_HOUR):
                    g = min(g * (1 + STEP), pushed)
                    if abs(g - 1) <= BAND: best = max(best or 0, g)
                served = best if best is not None else 0.0
            debt = MAX_LTV * LENT * served
            borrowed.append(debt); losses.append(max(0.0, debt - LENT * truth))
        out[k] = dict(max_borrow_per_1m=round(max(borrowed), 0), mean_loss_per_1m=round(st.mean(losses), 0),
                      worst_loss_per_1m=round(max(losses), 0), weekends_with_loss=sum(l > 0 for l in losses))
    return out

def main():
    if '--build' in sys.argv:
        i = sys.argv.index('--build')
        build(sys.argv[i + 1] if len(sys.argv) > i + 1 else HERE)
    rows = json.load(open(os.path.join(HERE, 'rows.json')))
    P = json.load(open(os.path.join(HERE, 'paths.json')))
    paths = {(p['s'], p['d']): p for p in P['rows']}
    org = organic(rows, paths)
    pushes = []
    for x in (0.035, 0.05, 0.10, 0.20, 0.50):
        for mode in ('flash', 'sustained'):
            pushes.append(dict(push_pct=-100 * x, mode=mode, **push_down(rows, paths, x, mode)))
    ups = []
    for x in (0.035, 0.10, 0.20, 0.50, 1.00, 99.0):
        for mode in ('flash', 'sustained'):
            ups.append(dict(push_pct=100 * x, mode=mode, **push_up(rows, paths, x, mode)))
    res = dict(
        about='Lender replay over past stock-weekends. Derived aggregates only (no prices). Reproduce: cd backtest && python replay.py',
        sample=dict(stock_weekends=len(rows), borrower_weekends=len(rows) * len(LTVS), weekends=len({r['d'] for r in rows}), first=min(r['d'] for r in rows), last=max(r['d'] for r in rows)),
        lender=dict(max_ltv=MAX_LTV, liquidation_threshold=LT, liquidation_bonus=BONUS, borrowers='70, Friday LTV 50%..84.5% in 0.5% steps, equal debt',
                    lent_per_stock_weekend_usd=LENT),
        guard=dict(step_pct=100 * STEP, min_interval_s=300, band_pct=100 * BAND, policy='Refuse',
                   assumption='forecast = hourly perp until Sunday 18:00 ET (the market trading close), then frozen; guard_to_open: the same rules if the forecast traded until the open',
                   max_hourly_perp_move_pct=round(100 * P['meta']['max_hourly_move'], 1)),
        organic=org, push_down=pushes, push_up=ups,
        sources='Hyperliquid trade.xyz hourly perp candles (public API), Yahoo Finance daily open/close. Not Pyth data.',
    )
    json.dump(res, open(os.path.join(HERE, 'replay.json'), 'w'), indent=1)
    n = len(rows)
    print(f'Lender replay: {n} stock-weekends, ${LENT:,} lent per stock-weekend, LTV {MAX_LTV:.0%}, liquidation at {LT:.0%}, bonus {BONUS:.0%}')
    print(f"{'policy':12} {'wrong liq':>9} {'missed':>7} {'right':>6} {'wrong $/1M':>11} {'missed debt $/1M':>17} {'bad debt $/1M':>14} {'worst wknd wrong $':>19}")
    for k in ('frozen', 'perp', 'guard', 'guard_to_open', 'truth'):
        o = org[k]
        print(f"{k:12} {o['wrong_liquidations']:9} {o['missed_liquidations']:7} {o['right_liquidations']:6} {o['wrong_liq_cost_per_1m']:11.0f} "
              f"{o['missed_debt_per_1m']:17.0f} {o['bad_debt_per_1m']:14.2f} {o['worst_weekend_wrong_liq_cost_per_1m']:19.0f}")
    print('error vs open', org['_error_vs_open_pct'], '; guard weekends with a refusal', org['_guard_weekends_with_refusal'])
    print('\nPush DOWN at Sunday 14:00 ET: wrong liquidations in total (from the push) / cost to borrowers per $1M lent per stock-weekend')
    f = lambda d: f"{d['wrong_liquidations']:6} ({d['of_which_from_push']:6}) ${d['wrong_liq_cost_per_1m']:7,.0f}"
    for p in pushes:
        print(f"  {p['push_pct']:6.1f}% {p['mode']:9}  perp {f(p['perp'])}   guard {f(p['guard'])}")
    print('\nPush UP, then borrow 75% and walk away ($1M collateral at Friday value): max borrow / mean loss / worst loss / weekends with a loss')
    for p in ups:
        f = lambda d: f"{d['max_borrow_per_1m']:>12,.0f} {d['mean_loss_per_1m']:>10,.0f} {d['worst_loss_per_1m']:>12,.0f} {d['weekends_with_loss']:4}"
        print(f"  +{p['push_pct']:7.1f}% {p['mode']:9}  perp {f(p['perp'])}   guard {f(p['guard'])}")

if __name__ == '__main__':
    main()
