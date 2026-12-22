# Live weekend runbook (weekend 2: Christmas, 24–28 Dec 2026)

All times are **UTC** (ET = UTC−5). Everything runs on Stellar **testnet**. The official deployment is `weekend_bell` v3
`CBY7KWF4…SZ6D` with Weekend Guard `CBHKP3SA…VHRBT`. Never paste a key into a command line or a log.

## How it runs
- **Primary: GitHub Actions.** The `live` job of `sandbox-runner.yml` runs `live:tick` every 5 minutes, at :x0:40 and :x5:40. It also runs `live:oneshot` (the timed open) when a weekend's markets are about to open.
  - It needs the secrets below and the repository variable `LIVE_WEEKEND_ENABLED=true`.
  - It runs on its own machine, so the sandbox job never sees the live keys.
- **Backup: GitHub Actions.** `live-weekend.yml` has the tasks `open`, `tick` and `settle` (see the comments at the top of the file).
  - Its `watch` job runs every 30 minutes with no secrets. It fails, and GitHub emails whoever last edited that cron, when a human is needed.
- **Last resort: the PC.** Use the same commands from a terminal (see [Manual fallback](#manual-fallback-pc)).
  - Run only one of Actions or the PC at a time: both use the same accounts, and running both makes their sequence numbers clash.
  - Before you start on the PC, set `LIVE_WEEKEND_ENABLED=false` (or cancel the sandbox-runner run and re-dispatch it once the variable is false).

The tick works out what to do from chain state and the clock alone, so running it twice is harmless:
- A market is keyed by (symbol, open time, live), so a second run never opens a duplicate.
- A settled market is skipped.
- The guard rate-limits its snapshots.

The status goes to `web/public/live-status.json`, which holds: heartbeat, phase, `nextOpen`, `keyOk` and `lastError`. It never contains the key. On Actions, the tick hands the status to a `pages.yml` build.

## Timeline

### Thu 24 Dec: NYSE closes early at 13:00 ET (18:00 UTC)
| UTC | What | Who / check |
|---|---|---|
| ≤ 14:30 | Pyth key check | `npm run guard -w keeper -- quote` and look at the `pyth key: ok` line of `npm run live:tick -w keeper -- --dry-run` |
| 17:20 | Relay blackout starts: no runner handover until 18:20 | automatic (`live:tick --blackouts`) |
| 17:30 | Pre-flight | runner run is green and not about to relay; the status says `between` and `keyOk: true`; `npm run topup -w keeper` reports every identity at or above its floor |
| 17:40–17:55 | Guard Pyth refresh, every ~5 min | the tick does it automatically during the 20 min before the close. Check: `npm run guard -w keeper -- quote` shows `pyth stored` ≥ 17:45, valid until Mon ~17:55 |
| 17:56 | Timed open starts | the runner starts `live:oneshot` |
| 18:00:05 | Three reference messages fetched at 12:59:59.800 ET (steps back ≤ 5 s if needed) and saved to `fixtures/pyth/live/` (gitignored) | `live:oneshot` |
| 18:00:10–18:03 | `create_market` for TSLA, QQQ and VOO (each about 450 XLM at 22 Dec fees, sent as a fee bump) | one-shot log: `created market N` ×3, then `lastprice(SYM): published` |
| 18:05 onward | If anything failed, the tick retries the open every 5 min (until an hour before the Sunday close) | status phase `opening` → `trading` |
| 18:10 | Check | `npm run status -w keeper -- --last 3`; the site shows Live; the status says `trading` |
| 18:30 onward | Bots: one labelled bot trade per market every 30 min (rotating alice, bob, carol) | the tick |

### Fri 25 Dec (market holiday) to Sun 27 Dec
| UTC | What |
|---|---|
| Thu 18:00 → Fri 20:00 | The guard answers `StalePrice` (no fresh Pyth price, not yet in its window). This is expected: the lender pauses for the holiday. |
| Fri 20:00 → Mon 14:30 | Guard weekend window. The tick calls `refresh_mark` for each token every ~45 min (a snapshot stays valid for 1 h). The guard serves `Weekend`. |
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
| Thu 31 Dec 14:30 | Void deadline: after this the tick voids any unsettled market, and the bots get refunds |

**No Pyth key on Monday:** the tick does not spin. It logs `no Pyth key (awaiting access)` each tick and the status phase becomes `awaiting-pyth`.
- Settlement can run any time until Thu 31 Dec 14:30, as soon as a key is in `PYTH_API_KEY`: update the secret, or export it on the PC.

## Manual fallback (PC)
In Git Bash, from the repo root. The Stellar CLI holds the identities (`wb-admin`, `wb-funder`, `wb-alice`, `wb-bob`, `wb-carol`, `wb-guard`).
```bash
export STELLAR_CLI=~/tools/stellar-cli-30.0.1/stellar.exe
export PYTH_API_KEY="$(cat ~/.wbsecrets/pyth.key)"      # never echo it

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
| open (idempotent, uses the saved references) | `npm run open-weekend -w keeper -- --symbols TSLA,QQQ,VOO` |
| bots | `npm run bots -w keeper -- --strategy weekend --cadence 30 --loop 5` |
| guard snapshots (weekend window) | `npm run guard -w keeper -- mark` (every ~45 min) |
| guard state | `npm run guard -w keeper -- quote` |
| settle (Mon ≥ 14:30:05; retries each market, exits 1 if any is left) | `npm run settle -w keeper -- --tries 5 --gap 120` |
| claim + withdraw | `npm run claim -w keeper -- --all` |
| status file | `npm run live:status -w keeper` |
| what needs a human | `npm run live:check -w keeper` |

On the PC, `live:tick --pages` also dispatches `pages.yml` with the status, using your `gh` login.

## Secrets and variables (names only)
| Name | Kind | Maps to | Used by |
|---|---|---|---|
| `PYTH_API_KEY` | secret | the Pyth Pro key file | guard refresh, open (references), settle. Read only from this env var. |
| `WB_SECRET_ADMIN` | secret | CLI identity `wb-admin` | co-signs `create_market`, settle, void, TTL |
| `WB_SECRET_FUNDER` | secret | `wb-funder` | funds markets (deposit about 460.5 test USDC each), withdraw |
| `WB_SECRET_ALICE`, `WB_SECRET_BOB`, `WB_SECRET_CAROL` | secret | `wb-alice`, `wb-bob`, `wb-carol` | labelled bots, claims |
| `WB_SECRET_GUARD` | secret | `wb-guard` | guard `refresh`, `refresh_mark` |
| `WB_SECRET_SBX_ADMIN`, `WB_SANDBOX_SIGNER_KEY` | secret | sandbox (exists) | practice sandbox only |
| `LIVE_WEEKEND_ENABLED` | variable | `true` | enables the live job, the backup tasks and the watchdog |

Set a secret from stdin: `"$STELLAR_CLI" keys show wb-admin | gh secret set WB_SECRET_ADMIN`; for the Pyth key, `gh secret set PYTH_API_KEY < ~/.wbsecrets/pyth.key`.

Optional env: `WB_LIVE_OPEN=false` (the tick never opens), `WB_LIVE_TOPUP=false`, `WB_MARK_REFRESH_MIN` (default 45), `WB_GUARD_WEEKDAY_REFRESH_MIN` (weekday lender refresh, off by default), `WB_FEE_BUMP_ABOVE`, `WB_TTL_DAYS`, `WB_TTL_DRY=1`, `WB_RPC_URL`.

## Relay pinning
The runner relays itself every ~5 h 40 min. `live:tick --blackouts` lists the two windows around the next weekend:
- the open: 40 min before to 20 min after the Thursday close;
- Monday's settle: 15 min before to 45 min after the open.

Both runner jobs end a slice 10 minutes before a window instead of inside it. To pin by hand, cancel the sandbox-runner run and dispatch it again (`gh workflow run sandbox-runner.yml`) any time 6 h to 30 min before the window.

## Fee budget (testnet rent spike)
Testnet Soroban rent is priced by the total network state. On 22 Dec 2026 it went above the target, and fees rose from about 1 XLM at 09:00 UTC to about 350 XLM per `create_market` at 14:40 UTC, climbing about 60 XLM an hour. A single transaction's fee is capped at 429.5 XLM (uint32). Above that, the keeper sends a fee bump (`signAssembled` in `keeper/src/soroban.ts`, verified on testnet), and the same account pays.

Rough weekend cost at 22 Dec 15:00 UTC rates. Plan for 2–3× by Thursday:
| Item | Count | Each (XLM) | Total (XLM) | Paid by |
|---|---|---|---|---|
| `create_market` | 3 | ~450 | ~1,350 | wb-funder |
| guard `refresh` (Thu before the close, Mon first hour) | ~10 | ~60 | ~600 | wb-guard |
| guard `refresh_mark` (every 45 min × 3 tokens × 66.5 h) | ~270 | ~20 (est.) | ~5,400 | wb-guard |
| bot trades (1 per market per 30 min, 74.5 h) | ~450 | ~25 | ~11,000 | alice/bob/carol |
| settle / settle_late | 3 | ~100 (est.) | ~300 | wb-admin |
| claims and withdraws | ~9 | ~25 | ~225 | bots, funder |
| **Total** | | | **~19,000 (×2–3 = 40–60k)** | |

Floors and refill targets (`XLM_POLICY` in `keeper/src/commands/deploy.ts`; the tick tops up every pass, and the sandbox runner before each cycle):
- admin, funder and sbx-admin: floor 15k, refill to 30k;
- guard: floor 10k, refill to 25k;
- bots: floor 3k, refill to 10k.

Each top-up is a fresh friendbot account (10,000 XLM) merged into the target. Balances after the 22 Dec top-up: admin ~39k, funder ~40k, guard ~29.8k, bots ~10k each.

If fees keep climbing, you can stretch two settings:
- `WB_MARK_REFRESH_MIN=55` (the guard needs a snapshot younger than 60 min);
- `--cadence 60` for the bots (the mark history then covers 32 h).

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
