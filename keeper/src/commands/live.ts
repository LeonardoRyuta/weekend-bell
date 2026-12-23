// Live weekend operations on the official deployment, driven by chain state and the clock (no schedule state).
//
//   live:tick     one idempotent pass: guard Pyth refresh, open-if-missing, spaced bot trades, guard weekend
//                 snapshots, settle when due (retried by the next tick), claim, Pages dispatch, live-status.json
//   live:oneshot  the timed open: guard refresh at close-15/-5 min, sleep until close + 5 s, fetch the three
//                 reference messages (saved locally, gitignored), open the markets, check the published mark
//   live:status   read-only: recompute live-status.json from chain + clock (no keys; used by the Pages build)
//   live:check    read-only alert check for a cron job: exits 1 when something needs a human
//
// Every step has its own try/catch; a failed step is retried by the next tick. Running a tick twice is harmless:
// markets are keyed by (symbol, open_ts, live), settled markets are skipped, the guard rate-limits snapshots
// (and the tick never snapshots a mark from before the weekend window: see markDecision).
// The Pyth key is read only from env PYTH_API_KEY (fallback PYTH_API_KEY_2, tried on 401/402/403) and never printed or written.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { KEEPER_DIR, ROOT, hasPythKey, keypair } from "../config.ts";
import { recordForecast } from "../forecast.ts";
import { WeekendGuard, pythKeyState } from "../guard.ts";
import { fetchReference, findArchived, saveLive } from "../pyth.ts";
import { errMsg } from "../soroban.ts";
import { rng } from "../strategy.ts";
import {
  WeekendSchedule, addDays, currentWeekend, fmtUs, isTradingDay, nyDate, nyToUtcMs, prevTradingDay, scheduleFromRefDate, sessionCloseMs,
} from "../time.ts";
import { Market, WeekendBell } from "../wb.ts";
import { allMarkets, contract, sleep } from "../util.ts";
import { cadenceTrade, perpMoveBps } from "./bots.ts";
import { LIVE_IDENTITIES, topUpXlm } from "./deploy.ts";
import { readGuardDeployment, readGuardDeployments } from "./ttl.ts";
import { archivedReference, claimAll, cmdOpenWeekend, existingLive, settleDue, settleMany } from "./weekend.ts";

export const LIVE_SYMBOLS = (process.env.WB_LIVE_SYMBOLS ?? "TSLA,QQQ,VOO").split(",").map((s) => s.trim().toUpperCase());
export const STATUS_FILE = process.env.WB_LIVE_STATUS_FILE ?? join(ROOT, "web", "public", "live-status.json");
const STATE_FILE = join(KEEPER_DIR, ".live-state.json"); // gitignored; only dedupes Pages dispatches
const LOCK_FILE = join(KEEPER_DIR, ".live-oneshot.lock"); // gitignored; the tick leaves writes to a running one-shot
const VOID_AFTER_S = 72 * 3600;
/** weekend_guard error codes; keeper/test/errors.test.ts checks them against contracts/weekend-guard/src/errors.rs. */
export const GUARD_ERRORS: Record<number, string> = {
  1: "UnknownAsset", 2: "BadPayload", 3: "WrongFeed", 4: "WrongSession", 5: "TooFewPublishers", 6: "NoPrice",
  7: "NotNewer", 8: "FutureTimestamp", 9: "NotWeekend", 10: "NoReference", 11: "TooSoon", 12: "MarkUnavailable", 13: "BadConfig",
  14: "MarkBeforeWindow", 15: "Unaffordable", 16: "NoMarketCost",
};
const guardErr = (e: unknown) => {
  const m = errMsg(e).match(/#(\d+)/);
  return m && /contract error/.test(errMsg(e)) ? `guard error #${m[1]} ${GUARD_ERRORS[Number(m[1])] ?? ""}`.trim() : errMsg(e).split("\n")[0];
};

// ------------------------------------------------------------------ schedule (pure, tested)
const DAY_MS = 86_400_000;
/** A weekend or holiday gap: at least 3 calendar days from the reference day to the open day. */
export const isWeekendGap = (s: WeekendSchedule) => (Date.parse(s.openDate) - Date.parse(s.refDate)) / DAY_MS >= 3;
/** Session close (ms) of the gap's reference day: when its markets can be opened. */
export const gapCloseMs = (s: WeekendSchedule) => Number(s.refTsUs / 1000n) + 200;

/** The weekend gap we are inside at `nowMs` (after its reference close, before its open), if any. */
export function gapAt(nowMs: number): WeekendSchedule | undefined {
  const s = currentWeekend(nowMs);
  return isWeekendGap(s) && nowMs < Number(s.openTsUs / 1000n) && nowMs >= gapCloseMs(s) ? s : undefined;
}

/** The next weekend gap whose reference close is after `nowMs`. */
export function nextWeekendGap(nowMs: number): WeekendSchedule {
  let d = nyDate(nowMs);
  for (let i = 0; i < 40; i++, d = addDays(d, 1)) {
    if (!isTradingDay(d) || sessionCloseMs(d) <= nowMs) continue;
    const s = scheduleFromRefDate(d);
    if (isWeekendGap(s)) return s;
  }
  throw new Error("no weekend gap in the next 40 days");
}

/** Is a regular session trading now (09:30 ET to the close, early closes included)? */
export function sessionOpenAt(nowMs: number): boolean {
  const d = nyDate(nowMs);
  return isTradingDay(d) && nowMs >= nyToUtcMs(d, 9, 30) && nowMs < sessionCloseMs(d);
}

/**
 * When the tick refreshes a guard's Pyth price, as a minimum age in s:
 * - the last 20 min before a weekend gap's close: every ~4.5 min (the weekend's Friday reference, valid 4 days);
 * - the first hour after a weekend gap's open (Monday): every ~10 min, so the lender is back on Pyth after the window;
 * - other regular-session time every `weekdayMin` minutes if set (v1: WB_GUARD_WEEKDAY_REFRESH_MIN, off by default;
 *   v2: hourly, because Blend rejects a price older than 24 h).
 * undefined = no refresh now.
 */
export function guardRefreshEveryS(nowMs: number, weekdayMin = Number(process.env.WB_GUARD_WEEKDAY_REFRESH_MIN ?? 0)): number | undefined {
  if (!sessionOpenAt(nowMs)) return undefined;
  const next = nextWeekendGap(nowMs);
  const close = gapCloseMs(next);
  if (nowMs >= close - 20 * 60_000 && nowMs < close) return 270;
  const d = nyDate(nowMs);
  const prevGap = scheduleFromRefDate(prevTradingDay(d));
  const openMs = nyToUtcMs(d, 9, 30);
  if (prevGap.openDate === d && isWeekendGap(prevGap) && nowMs < openMs + 3_600_000) return 570;
  return weekdayMin > 0 ? weekdayMin * 60 - 30 : undefined;
}

/**
 * Should the tick take a guard weekend snapshot of one asset now? (pure, tested)
 * - Never when the mark the guard would read (`src`, its mark oracle's lastprice) predates the window: that is an
 *   earlier weekend's settled open (e.g. Thu 18:00 before this weekend's markets exist, or all weekend if the open
 *   fails). The guard then keeps serving the Friday reference / its held price instead of stepping toward it.
 * - Otherwise when there is no snapshot for this window, the snapshot is `everyS` old (heartbeat: the guard serves
 *   a snapshot for 1 h), or the snapshot no longer equals the mark and is `minIntervalS` old: the mark moved, the
 *   last step was capped, or someone else snapshotted a pushed mark (buy, refresh_mark, sell); the honest
 *   snapshot then replaces it at the next tick instead of ~45 min later.
 * src undefined (no published mark): the old rule; the contract answers MarkUnavailable.
 * Guard v2.1 stores the 5-min average, so the spot differs from it while the average converges; the `minIntervalS`
 * floor (the guard's min_interval) bounds that to one refresh per 5 min per token, and once the spot has been in
 * force for mark_twap the guard stores it exactly and the refreshes stop (tested).
 */
export function markDecision(
  nowMs: number, window: bigint, snap: { price: bigint; timestamp: bigint; window: bigint } | undefined,
  src: { price: bigint; timestamp: bigint } | undefined,
  o = { everyS: Number(process.env.WB_MARK_REFRESH_MIN ?? 45) * 60 - 30, minIntervalS: 300 },
): { refresh: boolean; stale?: boolean; why: string } {
  if (src && BigInt(src.timestamp) < BigInt(window)) {
    return { refresh: false, stale: true, why: `skipped: the mark (${new Date(Number(src.timestamp) * 1000).toISOString()}) predates the window (${new Date(Number(window) * 1000).toISOString()})` };
  }
  if (!snap || BigInt(snap.window) !== BigInt(window)) return { refresh: true, why: "no snapshot in this window" };
  const age = nowMs / 1000 - Number(snap.timestamp);
  if (age >= o.everyS) return { refresh: true, why: `snapshot ${Math.round(age / 60)} min old` };
  if (src && BigInt(src.price) !== BigInt(snap.price) && age >= o.minIntervalS) return { refresh: true, why: `mark ${src.price} != snapshot ${snap.price}` };
  return { refresh: false, why: `fresh (${Math.round(age / 60)} min)` };
}

/**
 * How the tick reports `refresh_mark` failing with #12 MarkUnavailable (pure, tested). Guard v2.1 averages the mark
 * over `twapS` seconds and refuses while the bell's history does not cover that period: for the first `twapS` after a
 * market is created that is expected, so it is logged, not counted as an error. A mark newer than `twapS` is also
 * logged quietly until 30 min after the gap's close; after that (or with an older mark) it is an error, and 30 min
 * after the close an alert, like the stale-mark alert. createdS: the newest market's created_at for the asset.
 */
export function markUnavailableVerdict(
  nowMs: number, o: { twapS: number; srcTs?: bigint; createdS?: number; sinceCloseMs?: number },
): { quiet: boolean; alert: boolean; why: string } {
  const now = nowMs / 1000;
  const late = o.sinceCloseMs !== undefined && o.sinceCloseMs > 30 * 60_000;
  if (o.createdS !== undefined && now - o.createdS < o.twapS) return { quiet: true, alert: false, why: `market created ${Math.round(now - o.createdS)} s ago, < mark_twap ${o.twapS} s` };
  if (o.srcTs !== undefined && now - Number(o.srcTs) < o.twapS && !late) return { quiet: true, alert: false, why: `newest mark ${Math.round(now - Number(o.srcTs))} s old, < mark_twap ${o.twapS} s` };
  return { quiet: false, alert: late, why: late ? `${Math.round(o.sinceCloseMs! / 60_000)} min after the close` : "history does not cover mark_twap" };
}

/** Void deadline of a market (unix s): max(open, close) + 72 h. */
export const voidAfterS = (m: Pick<Market, "open_ts_us" | "close_ts">) => Math.max(Number(m.open_ts_us / 1_000_000n), Number(m.close_ts)) + VOID_AFTER_S;

export type Phase = "between" | "opening" | "trading" | "closed" | "settling" | "awaiting-pyth";

/**
 * What the live product is doing, from the live (non-replay) markets, the clock and the key state.
 * between: no live weekend in progress; opening: inside a gap, markets not (all) created yet; trading;
 * closed: trading over, waiting for Monday's open; settling: open passed, settling with a working key;
 * awaiting-pyth: open passed, no working Pyth key to fetch the open message.
 */
export function phaseOf(nowMs: number, live: Market[], keyOk: boolean | null): { phase: Phase; gap?: WeekendSchedule } {
  const g = gapAt(nowMs);
  if (g) {
    const ms = LIVE_SYMBOLS.map((s) => existingLive(live, s, g.openTsUs));
    const closeMs = Number(g.closeTs) * 1000;
    if (ms.some((m) => !m)) return { phase: nowMs < closeMs - 3_600_000 ? "opening" : ms.some(Boolean) ? "closed" : "between", gap: g };
    return { phase: nowMs < closeMs ? "trading" : "closed", gap: g };
  }
  const due = live.filter((m) => settleDue(m, nowMs) && nowMs / 1000 < voidAfterS(m));
  if (due.length) return { phase: keyOk === true || due.every((m) => hasArchivedOpen(m)) ? "settling" : "awaiting-pyth" };
  return { phase: "between" };
}

const hasArchivedOpen = (m: Market) => !!findArchived(m.symbol, m.open_ts_us);

/**
 * Relay blackouts: moments when a runner handover must not happen (the timed open, Monday's settle).
 * A slice whose end falls in [start - 10 min, end] ends 10 minutes before the window instead.
 */
export function blackouts(nowMs: number): [number, number][] {
  const next = nextWeekendGap(nowMs);
  const cur = gapAt(nowMs);
  const out: [number, number][] = [];
  for (const g of [cur, next].filter((x): x is WeekendSchedule => !!x)) {
    const close = gapCloseMs(g), open = Number(g.openTsUs / 1000n);
    out.push([close - 40 * 60_000, close + 20 * 60_000], [open - 15 * 60_000, open + 45 * 60_000]);
  }
  return out.map(([a, b]) => [Math.floor(a / 1000), Math.floor(b / 1000)] as [number, number]);
}

// ------------------------------------------------------------------ status file
export interface LiveStatus {
  version: 1;
  /** last time a keeper tick ran (ISO), null if none since the file was created */
  heartbeat: string | null;
  /** who wrote it: github-actions | pc | pages-build */
  source: string;
  generatedAt: string;
  phase: Phase;
  /** one plain sentence for the site */
  note: string;
  /** the gap in progress (opening..closed), else null */
  current: GapInfo | null;
  /** the next weekend gap whose markets have not opened yet */
  nextOpen: GapInfo;
  /** Pyth access: true = key works, false = key rejected, null = no key configured (never the key itself) */
  keyOk: boolean | null;
  markets: { symbol: string; id: number; status: string; openTime: string }[];
  guard: { window: boolean; verdicts: Record<string, string> } | null;
  lastError: string | null;
  lastErrorAt: string | null;
}
export interface GapInfo {
  refDate: string; openDate: string;
  /** when markets open (the reference close), ISO and unix seconds */
  marketsOpen: string; marketsOpenEpoch: number;
  /** trading closes / the result (Monday 09:30 ET) */
  tradingCloses: string; result: string;
}
export const gapInfo = (s: WeekendSchedule): GapInfo => ({
  refDate: s.refDate, openDate: s.openDate,
  marketsOpen: new Date(gapCloseMs(s)).toISOString(), marketsOpenEpoch: Math.floor(gapCloseMs(s) / 1000),
  tradingCloses: new Date(Number(s.closeTs) * 1000).toISOString(), result: new Date(Number(s.openTsUs / 1000n)).toISOString(),
});

const fmtEt = (iso: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
}).format(new Date(iso)) + " ET";

export function noteFor(phase: Phase, keyOk: boolean | null, next?: GapInfo): string {
  switch (phase) {
    case "opening": return "Markets for this weekend are opening.";
    case "trading": return "Live: trading until Sunday 18:00 ET.";
    case "closed": return "Trading closed. The result is Monday's 09:30 ET open.";
    case "settling": return "Monday's open is in: settling.";
    case "awaiting-pyth": return "Awaiting Pyth access to settle with Monday's open.";
    default: return keyOk !== false && next ? `Next weekend markets open ${next ? fmtEt(next.marketsOpen) : "at the last close before the weekend"}.` : "Next weekend: waiting on oracle access.";
  }
}

function readStatus(): Partial<LiveStatus> {
  try { return JSON.parse(readFileSync(STATUS_FILE, "utf8")) as Partial<LiveStatus>; } catch { return {}; }
}

async function buildStatus(nowMs: number, live: Market[], keyOk: boolean | null, guard: WeekendGuard | undefined, o: { heartbeat: boolean; source: string; errors: string[] }): Promise<LiveStatus> {
  const prev = readStatus();
  const { phase, gap } = phaseOf(nowMs, live, keyOk);
  let guardInfo: LiveStatus["guard"] = null;
  if (guard) {
    try {
      const window = (await guard.weekendWindow()) !== undefined;
      const verdicts: Record<string, string> = {};
      for (const a of guard.tokens) verdicts[a.code] = (await guard.quote(a.token).catch(() => ({ verdict: "Unknown" }))).verdict;
      guardInfo = { window, verdicts };
    } catch { guardInfo = null; }
  }
  const recent = live.filter((m) => !gap || m.open_ts_us === gap.openTsUs).sort((a, b) => Number(b.open_ts_us - a.open_ts_us));
  const lastOpen = recent[0]?.open_ts_us;
  const nowIso = new Date(nowMs).toISOString();
  const next = gapInfo(nextWeekendGap(nowMs));
  return {
    version: 1,
    heartbeat: o.heartbeat ? nowIso : prev.heartbeat ?? null,
    source: o.heartbeat ? o.source : prev.source ?? o.source,
    generatedAt: nowIso,
    phase, note: noteFor(phase, keyOk, next),
    current: gap ? gapInfo(gap) : null,
    nextOpen: next,
    keyOk,
    markets: recent.filter((m) => m.open_ts_us === lastOpen).map((m) => ({
      symbol: m.symbol, id: m.id, status: m.status === "Open" && nowMs / 1000 >= Number(m.close_ts) ? "Closed" : m.status,
      openTime: new Date(Number(m.open_ts_us / 1000n)).toISOString(),
    })),
    guard: guardInfo,
    lastError: o.errors.length ? o.errors.join(" | ").slice(0, 500) : o.heartbeat ? null : prev.lastError ?? null,
    lastErrorAt: o.errors.length ? nowIso : o.heartbeat ? null : prev.lastErrorAt ?? null,
  };
}

function writeStatus(s: LiveStatus) {
  mkdirSync(dirname(STATUS_FILE), { recursive: true });
  writeFileSync(STATUS_FILE, JSON.stringify(s, null, 2) + "\n");
}

/** A dispatch of pages.yml carrying the status (the build writes it to web/public/live-status.json). */
function dispatchPages(s: LiveStatus): boolean {
  const b64 = Buffer.from(JSON.stringify(s)).toString("base64");
  const r = spawnSync("gh", ["workflow", "run", "pages.yml", "--ref", "main", "-f", `live_status=${b64}`], { encoding: "utf8" });
  if (r.status === 0) { console.log("dispatched pages.yml with the live status"); return true; }
  console.log(`pages dispatch failed: ${(r.stderr || r.error?.message || "").split("\n")[0]}`);
  return false;
}

interface TickState { signature?: string; pagesAt?: number }
const readState = (): TickState => { try { return JSON.parse(readFileSync(STATE_FILE, "utf8")) as TickState; } catch { return {}; } };
const lockHeld = () => existsSync(LOCK_FILE) && Date.now() - Number(readFileSync(LOCK_FILE, "utf8") || 0) < 25 * 60_000;

// ------------------------------------------------------------------ tick
export interface TickOpts { dryRun?: boolean; pages?: boolean; noOpen?: boolean; noBots?: boolean; cadenceMin?: number; source?: string }

export async function liveTick(o: TickOpts = {}) {
  const nowMs = Date.now();
  const errors: string[] = [];
  const alerts: string[] = [];
  const dry = !!o.dryRun;
  const step = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { const m = `${name}: ${errMsg(e).split("\n")[0]}`; errors.push(m); console.error(`  ! ${m}`); }
  };
  const wb = contract();
  const guards = readGuardDeployments().map((x) => ({ ...x, guard: new WeekendGuard(x.dep) }));
  const guard = guards[0]?.label === "guard" ? guards[0].guard : undefined; // v1: the status file's guard
  const oneshot = lockHeld();
  console.log(`live tick ${new Date(nowMs).toISOString()}${dry ? " (DRY RUN: simulate, submit nothing)" : ""}${oneshot ? " (timed open running: open and guard refresh left to it)" : ""}`);

  // 0. XLM for fees (testnet rent is volatile): friendbot + merge any live identity under its floor
  if (!dry && process.env.WB_LIVE_TOPUP !== "false") {
    for (const n of LIVE_IDENTITIES) await step(`topup ${n}`, async () => { await topUpXlm(n); });
  }

  const key = await pythKeyState();
  console.log(`  pyth key: ${key.ok === null ? "none" : key.ok ? "ok" : "REJECTED"} (${key.detail})`);
  let live: Market[] = [];
  await step("read markets", async () => { live = (await allMarkets(wb)).filter((m) => !m.replay); });

  // 1. guard Pyth refresh during regular sessions (weekdays for the lender; Thu/Fri before the close it becomes
  //    the weekend's Friday reference, valid 4 days)
  //    every guard (v1 and v2) in this step; refresh is permissionless, wb-guard pays
  for (const t of guards) {
    const refreshEvery = guardRefreshEveryS(nowMs, t.weekdayRefreshMin);
    if (oneshot || refreshEvery === undefined || !key.ok) continue;
    await step(`${t.label} pyth refresh`, async () => {
      const oldest = await t.guard.oldestPythTs();
      const age = oldest === undefined ? Infinity : nowMs / 1000 - Number(oldest);
      if (age < refreshEvery) { console.log(`  ${t.label} pyth: fresh (${Math.round(age)} s old)`); return; }
      const r = await t.guard.refreshPyth(keypair("wb-guard"), dry);
      console.log(`  ${t.label} pyth refresh: stored ${r.stored} feed(s) tx ${r.hash}`);
    });
  }

  // 2. open the weekend's markets if missing (only inside the gap, with an hour of trading left)
  const gap = gapAt(nowMs);
  if (gap && !o.noOpen && !oneshot && process.env.WB_LIVE_OPEN !== "false" && nowMs < Number(gap.closeTs) * 1000 - 3_600_000) {
    const missing = LIVE_SYMBOLS.filter((s) => !existingLive(live, s, gap.openTsUs));
    if (missing.length) {
      const fetchable = missing.filter((s) => hasPythKey() || archivedReference(s, gap.refTsUs));
      if (fetchable.length < missing.length) console.log(`  open: no key and no saved reference for ${missing.filter((s) => !fetchable.includes(s)).join(",")}`);
      if (fetchable.length) await step("open", async () => {
        const { failed } = await cmdOpenWeekend(["--symbols", fetchable.join(","), ...(dry ? ["--dry-run"] : [])]);
        process.exitCode = 0;
        if (failed.length) throw new Error(failed.map((f) => `${f.symbol} ${f.error}`).join("; "));
      });
      if (!dry && nowMs - gapCloseMs(gap) > 20 * 60_000) alerts.push(`open: ${missing.join(",")} still missing ${Math.round((nowMs - gapCloseMs(gap)) / 60_000)} min after the close`);
      if (!dry) live = (await allMarkets(wb).catch(() => live)).filter((m) => !m.replay);
    } else console.log(`  open: all ${LIVE_SYMBOLS.length} markets exist for ${gap.openDate}`);
  }

  // 3. spaced bot trades (one per market per cadence: 32-point mark history = 16 h at 30 min)
  const trading = live.filter((m) => m.status === "Open" && nowMs / 1000 < Number(m.close_ts));
  if (!o.noBots && trading.length) {
    const r = rng(nowMs);
    for (const m of trading) {
      await step(`bots #${m.id}`, async () => {
        if (dry) { console.log(`  bots #${m.id} ${m.symbol}: last trade ${Math.round((nowMs / 1000 - Number(m.last_trade_ts)) / 60)} min ago (dry run: no trade)`); return; }
        const signal = await perpMoveBps(m).catch(() => undefined);
        const h = await cadenceTrade(wb, m, r, { cadenceMin: o.cadenceMin ?? 30, signalBps: signal });
        if (!h) console.log(`  bots #${m.id} ${m.symbol}: no trade due`);
      });
    }
  }

  // 3b. forecast log: this deployment's marks and implied_open, kept beyond the 32-point ring (no Pyth prices)
  if (!dry && live.length) await step("forecast log", async () => { await recordForecast("testnet", wb, { markets: live, nowS: Math.floor(nowMs / 1000) }); });

  // 4. guard weekend snapshots (the contract enforces the window and min_interval; TooSoon is fine)
  //    (v2's market closures, e.g. Christmas Thu 18:00 to Fri 20:00, join onto its weekend window)
  for (const { label, guard } of guards) {
    await step(`${label} window`, async () => {
      const window = await guard.weekendWindow();
      if (window === undefined) return;
      const twapS = await guard.markTwap();
      for (const a of guard.tokens) {
        let src: { price: bigint; timestamp: bigint } | undefined;
        try {
          let snap;
          [snap, src] = await Promise.all([guard.markSnapshot(a.token), guard.markSource(a.token)]);
          const d = markDecision(nowMs, window, snap, src);
          // markets should have opened at the gap's close: a mark still from before the window 30 min later needs a human
          if (d.stale && gap && !dry && nowMs - gapCloseMs(gap) > 30 * 60_000) alerts.push(`${label} ${a.code}: ${d.why}, ${Math.round((nowMs - gapCloseMs(gap)) / 60_000)} min after the close`);
          if (!d.refresh) { console.log(`  ${label} refresh_mark ${a.code}: ${d.why}`); continue; }
          const r = await guard.refreshMark(keypair("wb-guard"), a.token, dry);
          console.log(`  ${label} refresh_mark ${a.code} (${d.why}): tx ${r.hash}`);
        } catch (e) {
          const m = guardErr(e);
          // TooSoon: someone snapshotted within min_interval; MarkBeforeWindow (Guard v2.1): the contract's own stale check
          if (/TooSoon|MarkBeforeWindow/.test(m)) { console.log(`  ${label} refresh_mark ${a.code}: ${m}`); continue; }
          if (/MarkUnavailable/.test(m)) {
            const sym = a.code.replace(/^wb/, "");
            const created = live.filter((x) => x.symbol === sym).reduce((t, x) => Math.max(t, Number(x.created_at)), 0);
            const v = markUnavailableVerdict(nowMs, { twapS, srcTs: src?.timestamp, createdS: created || undefined, sinceCloseMs: gap ? nowMs - gapCloseMs(gap) : undefined });
            if (v.quiet) { console.log(`  ${label} refresh_mark ${a.code}: ${m} (expected: ${v.why})`); continue; }
            if (v.alert && !dry) alerts.push(`${label} refresh_mark ${a.code}: ${m}, ${v.why}`);
          }
          errors.push(`${label} refresh_mark ${a.code}: ${m}`);
          console.error(`  ! ${label} refresh_mark ${a.code}: ${m}`);
        }
      }
    });
  }

  // 5. settle what is due (the next tick retries failures); void after the deadline
  const due = live.filter((m) => settleDue(m, nowMs));
  for (const m of due) {
    if (nowMs / 1000 >= voidAfterS(m)) {
      await step(`void #${m.id}`, async () => {
        if (dry) { console.log(`  #${m.id}: past the void deadline (dry run: would void)`); return; }
        const r = await wb.voidMarket(keypair("wb-admin"), m.id);
        console.log(`  #${m.id} voided tx ${r.hash}`);
      });
      continue;
    }
    if (!hasPythKey() && !hasArchivedOpen(m)) {
      // no key: try at most every 10 minutes; the status says "Awaiting Pyth access"
      console.log(`  settle #${m.id} ${m.symbol}: no Pyth key (awaiting access; void deadline ${new Date(voidAfterS(m) * 1000).toISOString()})`);
      continue;
    }
    if (key.ok === false && Math.floor(nowMs / 300_000) % 2 === 1) { console.log(`  settle #${m.id}: key rejected, next attempt in 5 min`); continue; }
    await step(`settle #${m.id}`, async () => {
      if (dry) { console.log(`  settle #${m.id} ${m.symbol}: due since ${fmtUs(m.open_ts_us)} (dry run: not submitted)`); return; }
      const failed = await settleMany(wb, [m.id], { tries: 1 });
      if (failed.length) {
        if (key.ok && nowMs - Number(m.open_ts_us / 1000n) > 30 * 60_000) alerts.push(`settle #${m.id} still failing 30+ min after the open: ${failed[0].error}`);
        throw new Error(failed[0].error);
      }
    });
  }
  process.exitCode = 0; // settleMany/claimAll set it on failures; the tick reports through errors/alerts instead

  // 6. claim for the bots and withdraw the funder's deposit (only where something is owed)
  if (!dry) {
    if (due.length) live = (await allMarkets(wb).catch(() => live)).filter((m) => !m.replay);
    for (const m of live.filter((x) => x.status === "Settled" || x.status === "Voided")) {
      await step(`claim #${m.id}`, async () => {
        const owed = await wb.withdrawable(m.funder, m.id);
        const held = await Promise.all(["wb-alice", "wb-bob", "wb-carol"].map((b) => wb.position(m.id, keypair(b).publicKey()).catch(() => [] as bigint[])));
        const botsOwed = held.some((p) => (m.status === "Settled" ? (p[m.winning] ?? 0n) > 0n : p.some((x) => x > 0n)));
        if (owed === 0n && !botsOwed) return;
        console.log(`  claim #${m.id} ${m.symbol} (${m.status}):`);
        await claimAll(wb, m.id);
      });
    }
    process.exitCode = 0;
  }

  // 7. status file, and a Pages dispatch when something changed (or hourly as a heartbeat)
  const status = await buildStatus(nowMs, live, key.ok, guard, { heartbeat: !dry, source: o.source ?? (process.env.GITHUB_ACTIONS ? "github-actions" : "pc"), errors });
  if (!dry) writeStatus(status);
  console.log(`  phase ${status.phase}: ${status.note}  next open ${status.nextOpen.marketsOpen}${status.lastError ? `  last error: ${status.lastError}` : ""}`);
  if (dry) console.log(JSON.stringify(status, null, 2));
  const sig = JSON.stringify([status.phase, status.markets.map((m) => `${m.id}:${m.status}`), status.keyOk]);
  const st = readState();
  if (!dry && o.pages && (sig !== st.signature || nowMs - (st.pagesAt ?? 0) > 55 * 60_000)) {
    if (dispatchPages(status)) writeFileSync(STATE_FILE, JSON.stringify({ signature: sig, pagesAt: nowMs }));
  }
  for (const a of alerts) console.error(`ALERT: ${a}`);
  return { status, errors, alerts };
}

export async function cmdLiveTick(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    "dry-run": { type: "boolean" }, pages: { type: "boolean" }, "no-open": { type: "boolean" }, "no-bots": { type: "boolean" },
    cadence: { type: "string", default: "30" }, blackouts: { type: "boolean" },
  } });
  if (values.blackouts) { for (const [a, b] of blackouts(Date.now())) console.log(`${a} ${b}`); return; }
  const r = await liveTick({ dryRun: values["dry-run"], pages: values.pages, noOpen: values["no-open"], noBots: values["no-bots"], cadenceMin: Number(values.cadence) });
  // exit 2 = needs a human (the runner remembers it and fails the job); step errors alone are retried next tick
  if (r.alerts.length) process.exitCode = 2;
}

// ------------------------------------------------------------------ timed open (one-shot)
async function sleepUntil(ms: number, what: string) {
  const left = ms - Date.now();
  if (left <= 0) return;
  console.log(`  sleeping ${Math.round(left / 1000)} s until ${new Date(ms).toISOString()} (${what})`);
  while (Date.now() < ms) await sleep(Math.min(ms - Date.now(), 60_000));
}

/**
 * Thursday 24 Dec (any weekend): refresh the guard at close - 15 and - 5 min (its Friday reference), sleep until
 * the close + 5 s, fetch the three reference messages (each saved to fixtures/pyth/live, gitignored, so the open
 * can still run if the key dies a minute later), open the markets, then check that lastprice is published.
 */
export async function cmdLiveOneshot(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    "ref-date": { type: "string" }, "dry-run": { type: "boolean" }, "no-wait": { type: "boolean" }, pages: { type: "boolean" },
    "open-ts": { type: "string" }, "close-ts": { type: "string" },
  } });
  const dry = !!values["dry-run"];
  const nowMs = Date.now();
  const s = values["ref-date"] ? scheduleFromRefDate(values["ref-date"]) : gapAt(nowMs) ?? nextWeekendGap(nowMs);
  const closeMs = gapCloseMs(s);
  console.log(`timed open: reference ${fmtUs(s.refTsUs)} -> open ${fmtUs(s.openTsUs)}${dry ? " (DRY RUN)" : ""}`);
  if (!values["no-wait"] && closeMs - nowMs > 6 * 3600_000) throw new Error(`the close is ${Math.round((closeMs - nowMs) / 3600_000)} h away; start this within 6 h of it (or pass --no-wait)`);
  mkdirSync(KEEPER_DIR, { recursive: true });
  writeFileSync(LOCK_FILE, String(Date.now()));
  const guards = readGuardDeployments().map((x) => ({ label: x.label, guard: new WeekendGuard(x.dep) }));
  const failures: string[] = [];
  try {
    // guard reference (needs the key; the regular session must still be on)
    for (const before of [15, 5]) {
      const at = closeMs - before * 60_000;
      if (values["no-wait"] || Date.now() > at + 4 * 60_000) continue;
      await sleepUntil(at, `guard refresh, close - ${before} min`);
      writeFileSync(LOCK_FILE, String(Date.now()));
      if (!guards.length || !hasPythKey()) { console.log("  guard refresh skipped (no guard deployment or no key)"); continue; }
      for (const { label, guard } of guards) {
        try {
          const r = await guard.refreshPyth(keypair("wb-guard"), dry);
          console.log(`  ${label} pyth refresh: stored ${r.stored} feed(s) tx ${r.hash}`);
        } catch (e) { console.error(`  ! ${label} refresh: ${guardErr(e)}`); }
      }
    }
    if (!values["no-wait"]) await sleepUntil(closeMs + 5_000, "the reference message exists");
    writeFileSync(LOCK_FILE, String(Date.now()));

    // references: fetch all three right away (retry for up to 3 min), save locally (gitignored)
    await Promise.all(LIVE_SYMBOLS.map(async (sym) => {
      if (archivedReference(sym, s.refTsUs)) { console.log(`  ${sym}: reference already saved`); return; }
      for (let k = 1; ; k++) {
        try {
          const { rec, steppedBackMs } = await fetchReference(sym, s.refTsUs);
          console.log(`  ${sym}: reference saved ${saveLive(rec)}${steppedBackMs ? ` (stepped back ${steppedBackMs} ms)` : ""}`);
          return;
        } catch (e) {
          if (k >= 9 || /PYTH_API_KEY is not set/.test(errMsg(e))) { failures.push(`${sym} reference: ${errMsg(e).split("\n")[0]}`); return; }
          console.log(`  ${sym}: reference not available yet (${errMsg(e).split("\n")[0].slice(0, 100)}); retry in 20 s`);
          await sleep(20_000);
        }
      }
    }));

    // open (idempotent; uses the saved references)
    const args = ["--symbols", LIVE_SYMBOLS.join(","), "--ref-ts", values["ref-date"] ?? s.refDate];
    if (values["open-ts"]) args.push("--open-ts", values["open-ts"]);
    if (values["close-ts"]) args.push("--close-ts", values["close-ts"]);
    if (dry) args.push("--dry-run");
    const { failed } = await cmdOpenWeekend(args);
    failures.push(...failed.map((f) => `${f.symbol} open: ${f.error}`));

    // check the published mark
    if (!dry) {
      const wb = contract();
      for (const sym of LIVE_SYMBOLS) {
        const lp = await wb.lastprice(sym).catch(() => undefined);
        console.log(`  lastprice(${sym}): ${lp ? `published (ts ${lp.timestamp})` : "NOT published"}`);
        if (!lp) failures.push(`${sym}: lastprice not published`);
      }
    }
  } finally {
    rmSync(LOCK_FILE, { force: true });
  }
  if (!dry) {
    const r = await liveTick({ pages: values.pages, noBots: true, noOpen: true }).catch((e: unknown) => { console.error(`status tick: ${errMsg(e)}`); return undefined; });
    if (r) console.log(`  status: ${r.status.phase}`);
  }
  if (failures.length) {
    console.error(`TIMED OPEN INCOMPLETE: ${failures.join("; ")}\n  The live tick retries the open every 5 min until an hour before the close.`);
    process.exitCode = 1;
  } else process.exitCode = 0;
}

// ------------------------------------------------------------------ read-only: status for the Pages build, alerts for cron
async function readOnlyView() {
  const nowMs = Date.now();
  const wb: WeekendBell = contract();
  const live = (await allMarkets(wb)).filter((m) => !m.replay);
  const g = readGuardDeployment();
  const guards = readGuardDeployments().map((x) => ({ label: x.label, guard: new WeekendGuard(x.dep) }));
  return { nowMs, wb, live, guard: g ? new WeekendGuard(g) : undefined, guards };
}

/** live:status: recompute phase/markets/guard from chain + clock; heartbeat, keyOk and errors carry over from the file. */
export async function cmdLiveStatus() {
  const { nowMs, live, guard } = await readOnlyView();
  const prev = readStatus();
  const keyOk = prev.keyOk ?? null;
  const s = await buildStatus(nowMs, live, keyOk, guard, { heartbeat: false, source: "pages-build", errors: [] });
  writeStatus(s);
  console.log(`live-status.json: ${s.phase} (${s.note}) heartbeat ${s.heartbeat ?? "none"}`);
}

/**
 * live:check (cron watchdog, no keys): exit 1 with a GitHub error annotation when a human is needed:
 * the runner's heartbeat is stale while a live weekend is in progress, markets are missing well after the open
 * window started, a market is unsettled 30+ min after the open while the key works, the guard refuses a price
 * inside its window while a live market trades, or Pyth rejects every configured key (in any phase: a dead key
 * has to be replaced before the next open or settle). This is the chain-and-clock part (pure, tested); the
 * guard's verdicts are added by cmdLiveCheck.
 */
export function liveProblems(nowMs: number, live: Market[], remote: Partial<LiveStatus>): { phase: Phase; gap?: WeekendSchedule; problems: string[] } {
  const problems: string[] = [];
  const { phase, gap } = phaseOf(nowMs, live, remote.keyOk ?? null);
  // the tick's pythKeyState: false = Pyth rejected every configured key (expired trial): settle and the guard stop
  if (remote.keyOk === false) problems.push("Pyth rejected the key (HTTP 401/402/403): settlement, the timed open and the guard need a new key in PYTH_API_KEY or PYTH_API_KEY_2");
  else if (remote.keyOk === null && phase !== "between") problems.push(`no Pyth key configured during phase ${phase}: set PYTH_API_KEY`);
  const hb = remote.heartbeat ? Date.parse(remote.heartbeat) : undefined;
  if (phase !== "between" && hb !== undefined && nowMs - hb > 100 * 60_000) problems.push(`runner heartbeat is ${Math.round((nowMs - hb) / 60_000)} min old during phase ${phase}`);
  if (gap && phase === "opening" && nowMs - gapCloseMs(gap) > 30 * 60_000) {
    const missing = LIVE_SYMBOLS.filter((s) => !existingLive(live, s, gap.openTsUs));
    if (missing.length < LIVE_SYMBOLS.length || remote.keyOk === true) problems.push(`markets missing ${Math.round((nowMs - gapCloseMs(gap)) / 60_000)} min after the close: ${missing.join(",")}`);
  }
  for (const m of live.filter((x) => settleDue(x, nowMs) && nowMs / 1000 < voidAfterS(x))) {
    if (nowMs - Number(m.open_ts_us / 1000n) > 30 * 60_000 && remote.keyOk === true) problems.push(`market #${m.id} ${m.symbol} unsettled ${Math.round((nowMs - Number(m.open_ts_us / 1000n)) / 60_000)} min after the open`);
  }
  return { phase, gap, problems };
}

/** live:check: liveProblems from the published status (--url) or the local file, plus the guard's verdicts. */
export async function cmdLiveCheck(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { url: { type: "string" } } });
  const { nowMs, live, guards } = await readOnlyView();
  let remote: Partial<LiveStatus> = {};
  if (values.url) {
    try { const r = await fetch(values.url, { cache: "no-store" }); if (r.ok) remote = (await r.json()) as Partial<LiveStatus>; } catch { /* site unreachable: skip heartbeat check */ }
  } else remote = readStatus();
  const { phase, problems } = liveProblems(nowMs, live, remote);
  for (const { label, guard } of guards) {
    if (phase !== "trading" || (await guard.weekendWindow().catch(() => undefined)) === undefined) continue;
    for (const a of guard.tokens) {
      const q = await guard.quote(a.token).catch(() => ({ verdict: "Unknown" }));
      if (!["Regular", "Weekend", "WeekendClamped"].includes(q.verdict)) problems.push(`${label} ${a.code}: ${q.verdict} inside the weekend window`);
    }
  }
  console.log(`phase ${phase}; heartbeat ${remote.heartbeat ?? "unknown"}; key ${remote.keyOk ?? "unknown"}`);
  for (const p of problems) console.log(`::error::${p}`);
  if (problems.length) process.exitCode = 1;
  else console.log("ok: nothing needs a human");
}

// ------------------------------------------------------------------ manual guard ops (no Stellar CLI needed)
/**
 * guard pyth | mark | quote [--dry-run] [--v2] [--source <identity>]: the guard keeper's calls with env/CLI keys.
 * refresh and refresh_mark are permissionless: wb-guard pays by default; on the PC pass --source with an identity
 * that Actions doesn't use (the runner owns wb-guard's sequence numbers).
 */
export async function cmdGuard(argv: string[]) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: {
    "dry-run": { type: "boolean" }, v2: { type: "boolean" }, source: { type: "string", default: "wb-guard" },
  } });
  const signer = () => keypair(values.source!);
  const g = readGuardDeployments().find((x) => x.label === (values.v2 ? "guard v2" : "guard"))?.dep;
  if (!g) throw new Error(`no ${values.v2 ? "deployment.v2.testnet.json" : "deployment.testnet.json"} in contracts/weekend-guard`);
  const guard = new WeekendGuard(g);
  const what = positionals[0] ?? "quote";
  if (what === "pyth") {
    const r = await guard.refreshPyth(signer(), values["dry-run"]);
    console.log(`refresh: stored ${r.stored} feed(s) tx ${r.hash}`);
  } else if (what === "mark") {
    const w = await guard.weekendWindow();
    for (const a of guard.tokens) {
      // the tick's rule: never snapshot a mark from before the window (an earlier weekend's settled open)
      const src = w === undefined ? undefined : await guard.markSource(a.token);
      if (w !== undefined && src && src.timestamp < w) { console.log(`refresh_mark ${a.code}: ${markDecision(Date.now(), w, undefined, src).why}`); continue; }
      try { console.log(`refresh_mark ${a.code}: tx ${(await guard.refreshMark(signer(), a.token, values["dry-run"])).hash}`); }
      catch (e) { console.log(`refresh_mark ${a.code}: ${guardErr(e)}`); process.exitCode = 1; }
    }
  } else if (what === "quote") {
    const w = await guard.weekendWindow();
    console.log(`weekend window: ${w === undefined ? "no" : `yes (since ${new Date(Number(w) * 1000).toISOString()})`}`);
    for (const a of guard.tokens) {
      const [q, p, snap] = await Promise.all([guard.quote(a.token), guard.pythPrice(a.token), guard.markSnapshot(a.token)]);
      const ts = (t?: bigint) => (t ? new Date(Number(t) * 1000).toISOString() : "none");
      console.log(`${a.code}: ${q.verdict}  pyth stored ${ts(p?.timestamp)} (reference valid until ${p ? new Date((Number(p.timestamp) + 4 * 86400) * 1000).toISOString() : "n/a"})  mark snapshot ${ts(snap?.timestamp)}`);
    }
  } else throw new Error("usage: guard pyth|mark|quote [--dry-run] [--v2] [--source <identity>]");
}
