// The lender replay (backtest/replay.json, built by backtest/replay.py): derived aggregates only, no
// prices. Types and the few lookups the Lender lab needs. Pure; tested in replay.test.ts.

import raw from '../../../backtest/replay.json';

export interface Organic {
  wrong_liquidations: number;
  missed_liquidations: number;
  right_liquidations: number;
  wrong_liq_cost_per_1m: number;
  missed_debt_per_1m: number;
  bad_debt_per_1m: number;
  worst_weekend_wrong_liq_cost_per_1m: number;
}

export type Mode = 'flash' | 'sustained';

export interface PushDown {
  push_pct: number;
  mode: Mode;
  perp: { wrong_liquidations: number; of_which_from_push: number; wrong_liq_cost_per_1m: number };
  guard: { wrong_liquidations: number; of_which_from_push: number; wrong_liq_cost_per_1m: number };
}

export interface PushUp {
  push_pct: number;
  mode: Mode;
  perp: { max_borrow_per_1m: number; mean_loss_per_1m: number; worst_loss_per_1m: number; weekends_with_loss: number };
  guard: { max_borrow_per_1m: number; mean_loss_per_1m: number; worst_loss_per_1m: number; weekends_with_loss: number };
}

export interface Replay {
  sample: { stock_weekends: number; borrower_weekends: number; weekends: number; first: string; last: string };
  lender: { max_ltv: number; liquidation_threshold: number; liquidation_bonus: number; borrowers: string; lent_per_stock_weekend_usd: number };
  guard: { step_pct: number; min_interval_s: number; band_pct: number; policy: string; assumption: string };
  organic: Record<'frozen' | 'perp' | 'guard' | 'guard_to_open' | 'truth', Organic>;
  push_down: PushDown[];
  push_up: PushUp[];
  lender_gains: {
    headline: {
      haircut_pct_for_equal_risk_flagged: number;
      haircut_wrongful_vs_guard_x: number;
      perp_safe_ltv_at_push_50_pct: number;
      guard_lends_more_than_perp_at_push_50_pct: number;
    };
  };
}

export const REPLAY = raw as unknown as Replay;

/** Round float noise (-3.5000000000000004 -> -3.5). */
export const pctOf = (x: number) => Math.round(x * 100) / 100;

/** The push sizes on offer, in order of size; pushes beyond +100% are left out (not a useful picture). */
export function pushSizes<T extends { push_pct: number }>(rows: T[]): number[] {
  return [...new Set(rows.map((r) => pctOf(r.push_pct)))].filter((p) => Math.abs(p) <= 100).sort((a, b) => Math.abs(a) - Math.abs(b));
}

export function findPush<T extends { push_pct: number; mode: Mode }>(rows: T[], pct: number, mode: Mode): T | undefined {
  return rows.find((r) => pctOf(r.push_pct) === pct && r.mode === mode);
}

/** "−10%" / "+50%". */
export const pushLabel = (p: number) => `${p > 0 ? '+' : '−'}${Math.abs(p)}%`;
