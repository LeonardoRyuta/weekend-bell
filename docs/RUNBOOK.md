# Live weekend runbook (weekend 2: Christmas, 24–28 Dec 2026)

All times are **UTC** (ET = UTC−5). Everything runs on Stellar **testnet**. The official deployment is `weekend_bell` v3
`CBY7KWF4…SZ6D` with Weekend Guard `CBHKP3SA…VHRBT`. Never paste a key into a command line or a log.

## How it runs
- **Primary: GitHub Actions.** The `live` job of `sandbox-runner.yml` runs `live:tick` every 5 minutes, at :x0:40 and :x5:40. It also runs `live:oneshot` (the timed open) when a weekend's markets are about to open.
  - It needs the secrets below and the repository variable `LIVE_WEEKEND_ENABLED=true`.
  - It runs on its own machine, so the sandbox job never sees the live keys.
  - Each run lasts about 5 h 40 min. Its last job, `relay`, starts the next run once the `sandbox` and `live` jobs have ended, even if one of them failed. It does not relay a cancelled run.
  - An hourly cron (at :11) is the watchdog. It starts a runner only if none is running, so a lost relay costs at most an hour.
- **Backup: GitHub Actions.** `live-weekend.yml` has the tasks `open`, `tick` and `settle` (see the comments at the top of the file).
  - Its `watch` job runs every 30 minutes with no secrets. It fails, and GitHub emails whoever last edited that cron, when a human is needed: a stale heartbeat, missing or unsettled markets, the guard refusing a price, or **Pyth rejecting the key** (in any phase).
- **Last resort: the PC.** Use the same commands from a terminal (see [Manual fallback](#manual-fallback-pc)).
  - Run only one of Actions or the PC at a time: both use the same accounts, and running both makes their sequence numbers clash.
  - Before you start on the PC, set `LIVE_WEEKEND_ENABLED=false` (or cancel the sandbox-runner run and re-dispatch it once the variable is false).

The tick works out what to do from chain state and the clock alone, so running it twice is harmless:
- A market is keyed by (symbol, open time, live), so a second run never opens a duplicate.
- A settled market is skipped.
- The guard rate-limits its snapshots.

The status goes to `web/public/live-status.json`, which holds: heartbeat, phase, `nextOpen`, `keyOk` and `lastError`. It never contains the key. On Actions, the tick hands the status to a `pages.yml` build.

The forecast history goes to `web/public/forecast-log.json` (gitignored). For each market it keeps the contract's mark after every trade and samples of `implied_open`. These are our own on-chain numbers only: no Pyth prices, and the settled open is left out. Every Pages build carries the deployed file forward, also from an Actions cache, and appends the newest 32 marks per symbol with `npm run forecast:log -w keeper`. So the weekend chart keeps more history than the contract's 32-point ring.

`npm run verify` (read-only, no keys) checks what runs on testnet against the repo:
- every contract's on-chain wasm hash matches the committed `dist/*.wasm`, its `.sha256` file and the hash in the deployment files;
- TTLs: fails under 14 days, warns under 30;
- XLM floors, and the funder's test USDC against the next open;
- `lastprice` for every live and practice feed;
- the site's heartbeat and Pyth key state.

It exits 1 on any failure.

## Timeline

### Thu 24 Dec: NYSE closes early at 13:00 ET (18:00 UTC)
| UTC | What | Who / check |
|---|---|---|
| ≤ 10:30 | Ops changes pushed and CI green; then the **freeze** (no keeper, workflow or deployment pushes from 11:00 until Mon 28 Dec 16:00) | PM |
| 11:00 | **Re-dispatch the runner** so the slice that covers the open runs the frozen code (see [Re-dispatch](#re-dispatch-the-runner)) | PM |
| ≤ 14:30 | Pyth key check | `npm run verify` shows `pyth key ok`; or the `pyth key: ok (…)` line of `npm run live:tick -w keeper -- --dry-run` |
| 17:20 | Relay blackout starts: no runner handover until 18:20 | automatic (`live:tick --blackouts`) |
| 17:30 | Pre-flight | runner run is green and not about to relay; the status says `between` and `keyOk: true`; `npm run verify` has no failure apart from known ones (every identity at or above its floor) |
| 17:40–17:55 | Guard Pyth refresh (v1 and v2), every ~5 min | the tick does it automatically during the 20 min before the close. Check: `npm run guard -w keeper -- quote` (and `-- quote --v2`) shows `pyth stored` ≥ 17:45, valid until Mon ~17:55 |
| 17:56 | Timed open starts | the runner starts `live:oneshot` |
| 18:00:05 | Three reference messages fetched at 12:59:59.800 ET (steps back ≤ 5 s if needed) and saved to `fixtures/pyth/live/` (gitignored) | `live:oneshot` |
| 18:00:10–18:03 | `create_market` for TSLA, QQQ and VOO at liquidity **b = 300** (each ~0.2 XLM at 23 Dec fees; the funder deposits 1,381.55 test USDC per market) | one-shot log: `liquidity b = 300 …`, `created market N` ×3, then `lastprice(SYM): published` |
| 18:05 onward | If anything failed, the tick retries the open every 5 min (until an hour before the Sunday close) | status phase `opening` → `trading` |
| 18:10 | Check | `npm run status -w keeper -- --last 3`; the site shows Live; the status says `trading` |
| 18:30 onward | Bots: one labelled bot trade per market every 30 min (rotating alice, bob, carol) | the tick |

### Fri 25 Dec (market holiday) to Sun 27 Dec
| UTC | What |
|---|---|
| Thu 18:00 → Fri 20:00 | The guard answers `StalePrice` (no fresh Pyth price, not yet in its window). This is expected: the lender pauses for the holiday. |
| Fri 20:00 → Mon 14:30 | Guard weekend window. The tick calls `refresh_mark` for each token every ~45 min (a snapshot stays valid for 1 h), and sooner (at most every 5 min, the guard's `min_interval`) when Bell's mark no longer equals the stored snapshot: after a bot trade, a capped step, or someone else's snapshot of a pushed mark. It never snapshots a mark stamped before the window start (see [Stale marks](#stale-marks-before-the-window)). The guard serves `Weekend`. |
| during the weekend | Capture the three proofs: a weekend `refresh_mark` tx; a lender borrow priced from the mark next to one priced from Friday's close; a big push that the guard caps at 3% per update. |
| Sun 27 Dec 23:00 | Trading closes (the contract enforces it) |

### Mon 28 Dec: open at 09:30 ET (14:30 UTC)
| UTC | What |
|---|---|
| 14:15 | Relay blackout starts (until 15:15) |
| 14:30:40 | Tick: the guard refreshes Pyth (Monday's first hour, every ~10 min) and settles each market with the 09:30:00.000 message |
| 14:35:40 | Tick: any market whose 09:30 price was stale is settled with `settle_late` and the 09:35:00.000 message. Failures retry every 5 min. |
| next tick | Claims for the bots, funder withdraw, Pages dispatch |
| 15:00 | Save the scorecard: run `npm run scoreboard -w keeper` and commit `web/public/scoreboard.json` (rows vanish from RPC after ~7 days) |
| after 16:00 | Grade weekend 2 on chain, from any PC (fresh friendbot signer, no key): `npm run grade`. It grades every settled market of v2 and v3 not graded yet and prints each grade tx and `record(symbol)`. Check first with `npm run grade -- --dry`. A market that is still open is skipped; rerun after it settles. Add the txs to [TESTNET_LOG](TESTNET_LOG.md#on-chain-grader-wb_grader-23-dec-2026). Grade before the next weekend trades (the mark history keeps 32 points) |
| Thu 31 Dec 14:30 | Void deadline: after this the tick voids any unsettled market, and the bots get refunds |

**No Pyth key on Monday:** the tick does not spin. It logs `no Pyth key (awaiting access)` each tick and the status phase becomes `awaiting-pyth`.
- Settlement can run any time until Thu 31 Dec 14:30, as soon as a key works. Set `PYTH_API_KEY_2` (or replace `PYTH_API_KEY`).
- The live loop is one long step, so it only sees a new secret in the next run. Re-dispatch the runner outside the blackout windows (see [Re-dispatch](#re-dispatch-the-runner)); the first tick of the new run settles.

## Pyth key fallback
The trial key may expire during the weekend. The keeper reads `PYTH_API_KEY` first and the optional `PYTH_API_KEY_2` second:
- every Pyth request (the open's references, the settle messages, the guard's refresh) tries key 1;
- on HTTP 401, 402 or 403 it retries the same request with key 2, then keeps using whichever key worked;
- other errors (5xx, network) are retried as before, with the same key;
- the tick logs `pyth key: ok (latest_price 200 (key 2 of 2))`. Logs name keys by number only.

The status `keyOk` is `false` only when every configured key is rejected. `live:check` then alerts, in any phase.

To add the second key: `gh secret set PYTH_API_KEY_2 < <keyfile>` (on the PC, `export PYTH_API_KEY_2="$(cat <keyfile>)"`). Both workflows pass it to the live steps when it is set. A running slice picks it up only at its next relay, or when you re-dispatch.

## Manual fallback (PC)
In Git Bash, from the repo root. The Stellar CLI holds the identities (`wb-admin`, `wb-funder`, `wb-alice`, `wb-bob`, `wb-carol`, `wb-guard`).
```bash
export STELLAR_CLI=~/tools/stellar-cli-30.0.1/stellar.exe
export PYTH_API_KEY="$(cat ~/.wbsecrets/pyth.key)"      # never echo it
# export PYTH_API_KEY_2="$(cat <second keyfile>)"        # optional fallback key

npm run topup -w keeper                                  # XLM floors (friendbot + merge)
npm run live:tick -w keeper -- --dry-run                 # see what the tick would do, submit nothing
npm run live:tick -w keeper                              # one pass; repeat every 5 min
while true; do npm run live:tick -w keeper; sleep 300; done   # or loop it

# Thursday: start any time between 12:00 and 17:40 UTC, and leave the terminal open
npm run live:oneshot -w keeper                           # waits; guard refresh 17:45/17:55, open at 18:00:05
```
Single steps, if the tick itself is broken:
| Step | Command |
|---|---|
| guard reference (Thu 17:45–17:59) | `npm run guard -w keeper -- pyth` |
| save the references at ≥ 18:00:05 | `for s in TSLA QQQ VOO; do npm run fetch-pyth -w keeper -- $s 2026-12-24T17:59:59.800Z --step-back --kind reference; done` |
| open (idempotent, uses the saved references; b = 300 by default) | `npm run open-weekend -w keeper -- --symbols TSLA,QQQ,VOO` |
| bots | `npm run bots -w keeper -- --strategy weekend --cadence 30 --loop 5` |
| guard snapshots (weekend window) | `npm run guard -w keeper -- mark` (every ~45 min; add `--v2` for Guard v2; it skips a mark from before the window) |
| guard state | `npm run guard -w keeper -- quote` |
| settle (Mon ≥ 14:30:05; retries each market, exits 1 if any is left) | `npm run settle -w keeper -- --tries 5 --gap 120` |
| claim + withdraw | `npm run claim -w keeper -- --all` |
| status file | `npm run live:status -w keeper` |
| what needs a human | `npm run live:check -w keeper` |
| does testnet match the repo (read-only) | `npm run verify` |

On the PC, `live:tick --pages` also dispatches `pages.yml` with the status, using your `gh` login.

## Christmas fallbacks (24–31 Dec)
Nobody may be at a computer over Christmas, so these need only a terminal, the repo and Node. None of them needs a `wb-*` key.

### Settle from a fresh account
`settle` and `settle_late` are **permissionless** in `weekend_bell` v3: no `require_auth` (`contracts/weekend-bell/src/lib.rs`). The signer only pays the fee (about 0.001 XLM), so any friendbot account can settle. The keeper signs settle as `wb-admin` and reads that identity from env `WB_SECRET_ADMIN` before the Stellar CLI, so point the variable at a fresh account for this one command:
```bash
export STELLAR_CLI=~/tools/stellar-cli-30.0.1/stellar.exe
"$STELLAR_CLI" keys generate xmas-settler --network testnet --fund     # fresh friendbot account, not a wb-* key
export PYTH_API_KEY="$(cat <keyfile>)"                                # never echo it
WB_SECRET_ADMIN="$("$STELLAR_CLI" keys show xmas-settler)" npm run settle -w keeper -- --tries 5 --gap 120
unset PYTH_API_KEY
```
- When: Mon 28 Dec from 14:30:05 UTC (`settle` with the 09:30:00.000 message; the command switches to `settle_late` with 09:35:00.000 if the first is stale), until the void deadline **Thu 31 Dec 14:30 UTC**.
- With no market ids, it settles every live market whose open has passed and lists the rest. Running it while the runner also settles is harmless: the second settle of a market fails with `AlreadySettled`, and the fresh account has its own sequence numbers.
- Check: `npm run status -w keeper -- --last 3` shows `Settled`. Claims for the bots and the funder's withdraw need their own keys: leave them to the runner (no deadline).
- Without the Stellar CLI: create a keypair with the SDK, fund it at `https://friendbot.stellar.org/?addr=<G…>`, and pass its secret the same way.

### If the Pyth key dies
| When it dies | What breaks | What to do |
|---|---|---|
| before Thu 18:00:05 | the timed open cannot fetch the references: no markets this weekend | Add a working key (below). The tick retries the open every 5 min until Sun 22:00 UTC. Meanwhile Guard v2 serves `Held` (its last Pyth price) and never snapshots last Monday's open (see [Stale marks](#stale-marks-before-the-window)). |
| Thu 18:00:05 → Mon 14:30 | nothing yet: the references are saved locally (`fixtures/pyth/live/`, gitignored), so a late open retry needs no key; weekend snapshots need no key | Add a key before Monday. |
| Mon 14:30 → Thu 31 Dec 14:30 | settle (needs the signed 09:30 open message) and the guards' Monday Pyth refresh. Guard v2 then serves `Held` (its last weekend snapshot); Blend refuses it 24 h after that snapshot, about Tue 29 Dec 14:30, until a refresh lands. | Any working Pyth Pro key settles, any time before the deadline. Then run the fresh-account settle above. |
| past Thu 31 Dec 14:30 | settle is no longer allowed | The tick voids each market (needs `wb-admin`, so the runner) and the bots get refunds. Say so in the scorecard notes; never back-fill a result. |

Adding a key: `gh secret set PYTH_API_KEY_2 < <keyfile>` (key 2 is tried after a 401/402/403 on key 1), then [re-dispatch the runner](#re-dispatch-the-runner) outside the blackout windows: a running slice only sees a new secret after a relay. `live:check` (the `watch` job) alerts while every key is rejected.

**Archive the open while a key works.** The settle path first looks for a saved message in `fixtures/pyth/live/` and needs no key if it finds one. If the key is about to expire on Monday, save the open messages on the PC right after 14:30:05 (`settle` saves them too, after it fetches them), then settle from there with no key at all:
```bash
for s in TSLA QQQ VOO; do npm run fetch-pyth -w keeper -- $s 2026-12-28T14:30:00Z --kind open; done
# and from 14:35:05 the 09:35 fallback, in case a 09:30 price is stale (settle_late)
for s in TSLA QQQ VOO; do npm run fetch-pyth -w keeper -- $s 2026-12-28T14:35:00Z --kind open-fallback; done
```
Never commit those files (they are Pyth payloads).

### Stale marks before the window
Bell's `lastprice` is the newest mark of a symbol's latest live market. Between weekends that is the **previous** settled open (last Monday 09:30). The guard's `refresh_mark` does not check that timestamp, so a snapshot taken before this weekend's markets exist would step the guard toward last Monday's price, 3% at a time. The window can open before the markets do: the Christmas closure starts at Thu 18:00:00 and the markets are created at about 18:00:10; on winter Fridays the guard's window starts at 20:00 and the markets at 21:00; and if the open fails, all weekend.
- The tick (and `guard mark`) reads the mark the guard would read (`mark_oracle().lastprice(mark_asset)`) and **skips** the snapshot when its timestamp is before the window start, with the log line `skipped: the mark (…) predates the window (…)`. The guard then serves its Friday reference or `Held` price.
- If that is still the case 30 min after the close while markets should be trading, the tick raises an alert (exit 2; the runner job fails at the end of its slice and GitHub emails).
- Anyone can still call the permissionless `refresh_mark` by hand at that moment; the contract-side check is the Guard v2 upgrade's `MarkBeforeWindow` (#14). The keeper treats `MarkBeforeWindow` like `TooSoon`: logged, not an error.

## Secrets and variables (names only)
| Name | Kind | Maps to | Used by |
|---|---|---|---|
| `PYTH_API_KEY` | secret | the Pyth Pro key file | guard refresh, open (references), settle. Read only from this env var. |
| `PYTH_API_KEY_2` | secret (optional) | a second Pyth Pro key | tried when `PYTH_API_KEY` gets 401/402/403 |
| `WB_SECRET_ADMIN` | secret | CLI identity `wb-admin` | co-signs `create_market`, settle, void, TTL |
| `WB_SECRET_FUNDER` | secret | `wb-funder` | funds markets (deposit 1,381.55 test USDC each at b = 300; 98k held), withdraw |
| `WB_SECRET_ALICE`, `WB_SECRET_BOB`, `WB_SECRET_CAROL` | secret | `wb-alice`, `wb-bob`, `wb-carol` | labelled bots, claims |
| `WB_SECRET_GUARD` | secret | `wb-guard` | guard `refresh`, `refresh_mark` |
| `WB_SECRET_SBX_ADMIN`, `WB_SANDBOX_SIGNER_KEY` | secret | sandbox (exists) | practice sandbox only |
| `LIVE_WEEKEND_ENABLED` | variable | `true` | enables the live job, the backup tasks and the watchdog |

Set a secret from stdin: `"$STELLAR_CLI" keys show wb-admin | gh secret set WB_SECRET_ADMIN`; for the Pyth key, `gh secret set PYTH_API_KEY < ~/.wbsecrets/pyth.key`.

Optional env: `WB_LIVE_B` (liquidity b of new live markets in test USDC, default 300; weekend 1 used 100), `WB_FORECAST_FILE`, `WB_LIVE_OPEN=false` (the tick never opens), `WB_LIVE_TOPUP=false`, `WB_MARK_REFRESH_MIN` (default 45), `WB_GUARD_WEEKDAY_REFRESH_MIN` (weekday lender refresh, off by default), `WB_FEE_BUMP_ABOVE`, `WB_TTL_DAYS`, `WB_TTL_DRY=1`, `WB_RPC_URL`.

## Relay pinning
The runner relays itself every ~5 h 40 min. `live:tick --blackouts` lists the two windows around the next weekend:
- the open: 40 min before to 20 min after the Thursday close;
- Monday's settle: 15 min before to 45 min after the open.

Both runner jobs end a slice 10 minutes before a window instead of inside it, and the `relay` job then starts the next run. To pin by hand, re-dispatch (below) any time 6 h to 30 min before the window.

## Re-dispatch the runner
A run uses the code it checked out for its whole slice, so a push reaches the live job only at the next relay. To start a new slice on the current `main` now (outside a blackout window):
```bash
id=$(gh run list -w sandbox-runner.yml -s in_progress --json databaseId -q '.[0].databaseId')
gh run cancel "$id"                     # a cancelled run does not relay
gh run watch "$id" >/dev/null || true   # wait until it has stopped (about a minute)
gh workflow run sandbox-runner.yml --ref main
gh run list -w sandbox-runner.yml -L 3  # the new run is in progress
```
- Check: the new run's `live` job logs `slice ends …`. For a dispatch at Thu 11:00, that is about 16:38. The next slice then starts about 16:41 and covers the 18:00 open.
- If the hourly watchdog starts a run between the cancel and your dispatch, that's fine. Your dispatch then waits behind it and exits at once.
- Never cancel inside [17:20, 18:20] Thu or [14:15, 15:15] Mon.

## Weekend Guard v2 (the Blend pool's oracle)
Guard v2 `CCIMYFD6…JXQV5` (`contracts/weekend-guard/deployment.v2.testnet.json`) prices a real Blend v2 testnet pool, `CDSZ2MMA…3HTZ`. Blend refuses any price older than 24 h, so the tick looks after v2 in the same steps as v1:
- **Pyth refresh:** every regular session, whenever v2's oldest stored price is over an hour old. That's hourly from 14:30 to the close, so the worst overnight age is about 18 h. Before each weekend or holiday close it refreshes every ~4.5 min, like v1, and in Monday's first hour every ~10 min.
- **Weekend marks:** `refresh_mark` every ~45 min while v2's window is open, sooner when the mark changed (at most every 5 min), never of a mark from before the window. Its market closures join onto that window, so the Christmas closure runs from Thu 24 Dec 18:00 to Fri 25 20:00, then straight into the weekend.
- **Timed open:** the one-shot refreshes both guards at close − 15 min and close − 5 min.
- **Source:** `refresh` and `refresh_mark` are permissionless in v2 (no `require_auth`; checked in `contracts/weekend-guard/src/lib.rs` at the deployed commit). wb-guard pays, and v2's admin key isn't needed.
- **Check:** `npm run verify` fails if v2's oldest Pyth price is over 24 h old outside its window, and warns over 20 h. `npm run guard -w keeper -- quote --v2` shows v2's verdicts (`Held` between sessions in Hold mode).
- **By hand:** `npm run guard -w keeper -- pyth --v2 --source <identity>`. Only during a regular session, because the guard refuses other messages (`WrongSession`). On the PC, use an identity that Actions doesn't own.
- **Settings:** `WB_GUARD2_WEEKDAY_REFRESH_MIN` (default 60); `WB_GUARD2=false` leaves v2 out; `GUARD2_DEPLOYMENT` points at another file.

## Fee budget
Fees are back to normal: on 23 Dec 2026 a `create_market` costs about 0.12–0.18 XLM (simulated at 02:00 UTC with the real Pyth verifier: 0.176 XLM resource fee). Settle and withdraw cost about 0.001 XLM. The whole weekend now costs a few tens of XLM against balances of 10k–40k.

**The 22 Dec spike, in case it returns.** Testnet Soroban rent is priced by the total network state. On 22 Dec it went above the target, and `create_market` rose from about 1 XLM to about 350 XLM in a few hours.
- A single transaction's fee is capped at 429.5 XLM (uint32). Above that, the keeper sends a fee bump (`signAssembled` in `keeper/src/soroban.ts`, verified on testnet), paid by the same account.
- At the spike's rates the weekend would cost about 19,000 XLM: 3 opens at ~450, ~270 guard snapshots at ~20, ~450 bot trades at ~25, plus refreshes, settles and claims. The floors below were sized for that, so they still cover it.

Floors and refill targets (`XLM_POLICY` in `keeper/src/commands/deploy.ts`; the tick tops up every pass, and the sandbox runner before each cycle):
- admin, funder and sbx-admin: floor 15k, refill to 30k;
- guard: floor 10k, refill to 25k;
- bots: floor 3k, refill to 10k.

Each top-up is a fresh friendbot account (10,000 XLM) merged into the target. On 23 Dec 02:00 UTC (`npm run verify`): admin 38.6k, funder 40.0k, guard 29.8k, sbx-admin 33.0k, bots ~10k each.

If fees spike again, you can stretch two settings:
- `WB_MARK_REFRESH_MIN=55` (the guard needs a snapshot younger than 60 min);
- `--cadence 60` for the bots (the mark history then covers 32 h).

## Market depth (weekend 2)
Live markets open with LMSR liquidity **b = 300 test USDC** (`WB_LIVE_B`, default 300). Weekend 1 used b = 100.
- **Cost to move the forecast:** `mark_cost` scales linearly with b, so every move costs 3× as much. With the default ranges and a 1% fee, +1% costs about 47 test USDC instead of 15.6, and −3% about 169 instead of 56.2.
- **The funder's deposit:** at most b · ln(1 / 1%) = 1,381.55 test USDC per market, 4,145 for the three. The funder holds about 98k test USDC.
- **Bots:** their trade budgets stay at $40, $25 and $15, so a trade of the same size moves the forecast about a third as far as before, as deeper liquidity should.
- **Checked:** `create_market` at b = 300 for TSLA, QQQ and VOO was simulated against the real Pyth verifier on 23 Dec (reference: Tue 22 Dec close). Nothing was submitted.

## Freeze (weekend 2)
No keeper, workflow or deployment changes from **Thu 24 Dec 11:00 UTC to Mon 28 Dec 16:00 UTC**. Web-only pushes are fine: Pages deploys on push and doesn't touch the runner.
- Before 11:00 Thu: push the last ops changes, check that CI is green, then [re-dispatch the runner](#re-dispatch-the-runner).
- During the freeze, only fix the runner by hand if `live:check` alerts. Use the PC fallback below, or a re-dispatch, never inside a blackout window.

## TTL
`npm run extend-ttl -w keeper` extends these, capped by `WB_TTL_DAYS`; `WB_TTL_DRY=1` prices it first:
- the contract instances and code;
- the USDC balances held by contracts;
- the guard, the lender, the wbTSLA/wbQQQ/wbVOO SACs, the lender's token balances and the borrower's position.

State on 22 Dec:
- v3, guard and lender: about 59–60 days;
- wbTSLA/wbQQQ/wbVOO: 6.1 → 60 days;
- USDC, faucet and the Pyth verifier: about 175 days.

Extending v3 itself to 60 days would cost about 1,165 XLM at current rent, and it is not needed before the end of February.
