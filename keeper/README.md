# Weekend Bell keeper

TypeScript (Node 22.12+) operator tooling for Weekend Bell on **Stellar testnet**: deploys the
contract and test USDC, opens weekend markets from Pyth Pro signed prices, runs demo bots, settles
with the signed Monday 09:30:00.000 ET message and pays out.

```
cd keeper
npm install
export PYTH_API_KEY="$(cat /path/to/pyth.key)"   # only needed for commands that fetch from Pyth
# export PYTH_API_KEY_2=...                      # optional second key, tried on HTTP 401/402/403
```

All commands take `--deployment testnet|sandbox|demo` (or `WB_DEPLOYMENT`); the default is testnet.
- `demo` uses `.demo/` and its throwaway keys, so it needs no Stellar CLI.
- `npm run faucet` switches to the demo deployment automatically when the CLI is missing and `.demo/keys.json` exists.
- The Stellar CLI is `stellar` on PATH, unless `STELLAR_CLI` is set.

Secrets are never stored in the repo. Stellar identities (`wb-admin`, `wb-funder`, `wb-alice`,
`wb-bob`, `wb-carol`) live in the Stellar CLI keystore and are read at runtime with
`stellar keys show`. Set `STELLAR_CLI` if the CLI is not at the default path.

## Judge demo: fresh clone, no Stellar CLI, no Pyth key (~2–3 min)

From the repo root (verified on a fresh clone: 153 s, 22 transactions):
```
npm ci
npm run demo                                   # synthetic oracle (no key needed)
PYTH_API_KEY=<your key> npm run demo           # live Pyth: real signed data + the real Pyth testnet verifier
npm run demo:synthetic                         # force synthetic mode even if PYTH_API_KEY is set
```
Options: `--symbol TSLA|QQQ|VOO` (live mode), `--close 75` (seconds of trading), `--synthetic` (force synthetic mode).

There are two oracle modes:
- **Live Pyth.** Used when `PYTH_API_KEY` is set, with your own free Pyth Terminal trial key from app.pyth.com: no card, valid 7 days.
  - The demo picks the most recent completed weekend for TSLA.
  - It fetches the signed Friday-close reference and the signed Monday 09:30:00.000 ET open straight from Pyth with your key.
  - It settles through the **real Pyth Lazer testnet verifier** `CAYFT5JE…RU52`.
- **Synthetic.** The default, used when there is no key. **SYNTHETIC ORACLE: not Pyth data.**
  - Messages use the exact Pyth Lazer layout, but carry fake round prices ($100.00 → $102.30) for the symbol `SYNTH`.
  - They are signed by a secp256k1 test key generated at demo time.
  - They are checked by `contracts/mock-verifier`, which trusts only that key.
  - `weekend_bell` itself is identical in both modes; only the verifier address differs.
  - The run is labelled synthetic throughout, and `deployment.json` gets `"oracle": "synthetic"`.

The demo uses only the JS SDK:
1. It checks the prebuilt wasm files against their recorded `.sha256`.
2. It generates 5 throwaway testnet keypairs and funds them with friendbot.
3. It creates your own test `USDC` (a classic asset plus its Stellar Asset Contract), then adds trustlines and funds the accounts.
4. It deploys `weekend_bell` (plus the mock verifier in synthetic mode) and registers the feed.
5. It creates a `replay=true` market from the signed reference, and three bots trade.
6. After the close (75 s), settle is shown rejecting bad messages:
   - a pre-market message
   - in synthetic mode, also a pre-market session at the exact open timestamp, and a tampered signature
7. It then settles with the signed open; the winners claim and the funder withdraws.

**Pyth data policy.** Pyth's terms forbid redistributing signed updates as files. They allow submitting them on chain
through the Pyth contracts. So `fixtures/pyth/` (our archived messages) is **local only and gitignored**.
`npm run replay -- <fixture>` and the archived-fixture unit test work only where those files exist.

Every transaction is printed as a stellar.expert link. The deployment is written to `.demo/deployment.json` and
`web/public/deployments.demo.json`, so the web app can point at it. The throwaway keys are in `.demo/keys.json`.
Both files are gitignored and testnet only.

**Prebuilt wasm (contract v3).** sha256 `ae3cc74c47f3b962bb1f1d11281b1ac4fefe6ca96df06e1d24dec32d1badc925`, recorded in
`contracts/weekend-bell/dist/weekend_bell.wasm.sha256`. To rebuild and compare, see "Building the contract" below, then
`sha256sum contracts/target/wasm32v1-none/release/weekend_bell.wasm` (copy it to `dist/` and update the `.sha256` file when the contract changes).

## Commands

| Command | What it does |
|---|---|
| `npm run deploy [-- --wasm <path>] [--token-only] [--keep-contract]` | Creates/funds identities (friendbot), creates classic `USDC` issued by `wb-admin` and its SAC, adds trustlines and funds `wb-funder` (100k) and bots (10k each), uploads + deploys `weekend_bell` with `(admin, token, pyth verifier)`, writes `deployments/testnet.json` and `web/public/deployments.json`. Idempotent for identities/token. |
| `npm run sandbox:deploy [-- --edges v2\|v3] [--fund 20000] [--verifier <C...>]` | Creates the **practice sandbox** (prices signed by a test key, not Pyth data). Admin and funder are one identity, `wb-sbx-admin`. It deploys its own `weekend_bell` on the existing mock verifier (which trusts the sandbox test signer, kept outside the repo), trading the official test USDC with the official faucet. It registers the practice feeds (TSLA, US100, US500), funds the funder from `wb-admin` once, and writes `deployments/sandbox.json` and `web/public/deployments.sandbox.json` with `"rolling": true`, the schedule and the labelled sandbox bots. |
| `npm run sandbox:cycle [-- --dry-run] [--no-create] [--bots]` | One practice step, priced by Hyperliquid's 24/7 `xyz` perps ([docs/PRACTICE.md](../docs/PRACTICE.md)). `.github/workflows/sandbox-runner.yml` runs it 20 s after :00, :25, :30 and :55 UTC. At :25 and :55 it opens the next 30-minute round per symbol (Tesla, US100, US500), with the Hyperliquid 1-minute close as its start price; at :00 and :30 it settles the round that just ended on the close of the 1-minute candle ending then, and withdraws the funder's leftover. Trading closes 5 minutes before each result. If Hyperliquid is unreachable, no round opens and no price is invented. The step is idempotent and safe if a run is late or repeated. In CI the keys come from `WB_SECRET_SBX_ADMIN` and `WB_SANDBOX_SIGNER_KEY`. Labelled noise bots are off by default (`--bots` turns them on). The old SYNTH_A/B/C random-walk rounds are retired. |
| `npm run extend-ttl` | Extends to the network maximum (about 180 days): the instance and code TTLs of official and sandbox `weekend_bell`, the USDC SAC, the faucet, the mock verifier and the Pyth testnet verifier, plus the USDC balance entries held by those contracts. |
| `npm run withdraw -- <id>...` | Funder withdraws a settled or voided market's leftover. |
| `npm run set-feeds` | Admin registers TSLA->1435, QQQ->1363, VOO->1472 (v2 needs this before `create_market`; `deploy` does it automatically). |
| `npm run faucet -- <G...\|identity> [--amount 1000]` | Sends test USDC. Adds the trustline automatically for CLI identities; other accounts must add the trustline first (the web app's one-click setup does it, or a wallet such as Varial, formerly Freighter). |
| `npm run fetch-pyth -- <SYM> [<ts>\|latest] [--step-back] [--kind reference]` | Fetches a signed `leEcdsa` message (`/v1/price` or `/v1/latest_price`) and saves it to `fixtures/pyth/live/<SYM>_<ts_us>.json`. `<ts>` accepts µs, ms, s or ISO. `--step-back` walks back 200 ms until a regular-session message with a price is found (max 5 s). |
| `npm run open-weekend -- --symbols TSLA,QQQ,VOO [--ref-ts <date\|ts>] [--open-ts <ts>] [--close-ts <ts>] [--close-in <min>] [--b 300] [--fee 100] [--dry-run]` | Opens one market per symbol for the gap after the most recent session close. Reference = last regular-session 200 ms mark before the close (15:59:59.800 ET, or 12:59:59.800 on early-close days), stepping back 200 ms up to 5 s if that message is not regular-session. Open = next trading day 09:30:00.000 ET. Close = 18:00 ET the day before the open. Prior = normal fit to `fixtures/pyth/index.json` gaps, 1% floor, bps summing to 10000. `--dry-run` simulates `create_market` on testnet (real Pyth verifier) without submitting. |
| `npm run settle -- [<market_id>...] [--wait] [--payload-file f]` | Uses the archived open message if one exists (fixtures or `live/`), otherwise fetches it from Pyth at `open_ts_us`, and calls `settle`. No id = all Open markets. `--wait` waits until ledger time ≥ `close_ts`. |
| `npm run claim -- <market_id>...` | Bots claim (or refund if voided); funder withdraws. |
| `npm run replay -- <fixture> [--minutes 3] [--rounds 2] [--no-bots] [--no-settle]` | Demo: creates a market with the fixture's real signed reference, `close_ts` = now + N min, `open_ts` = the fixture's (past) open; bots trade; after close it shows the pre-market message being rejected, settles with the archived signed open via the real verifier, then claims. |
| `npm run bots -- [--strategy random\|weekend] [--market <id>] [--rounds 1] [--loop <min>] [--write-labels]` | Keeper bots on trading markets. `random`: randomized demo buys/sells. `weekend`: the labelled weekend crowd: `wb-alice` and `wb-bob` trade toward the Sunday-perp signal (the Hyperliquid 24/7 perp's move since the Friday reference; QQQ uses the Nasdaq-100 perp, VOO the S&P 500 perp) only when the trade has positive expected value after fees, and `wb-carol` is a small noise trader. `--loop 60` repeats hourly until trading closes. `--write-labels` records the bot wallets and strategies under `"bots"` in the deployments file. |
| `npm run scoreboard` | Writes `web/public/scoreboard.json` (schema `web/src/scoreboard/schema.ts`, version 1) for every settled live market and the newest sandbox markets. It holds only derived numbers: the crowd mark's and Friday close's errors vs the open (bps), odds, Brier scores, and trade, trader and settle-tx counts. There are no prices. Rows found earlier are kept once RPC has dropped the events (about 7 days). |
| `npm run status -- [<market_id>...]` | Markets with status, odds ladder, shares, weekend mark. |
| `npm run forecast:log [-- --merge <file>] [--only testnet\|sandbox]` | Read-only. Appends each recent market's marks (the contract's 32-point ring) and `implied_open` to `web/public/forecast-log.json`, so the forecast chart keeps more history than the ring. Our on-chain numbers only: no Pyth prices, and settled opens are left out. The Pages build runs it on the deployed copy; the live tick and the sandbox cycle append too. |
| `npm run verify` (also from the repo root) | Read-only, no keys. Checks that each contract's on-chain wasm equals the committed `dist/*.wasm`, its `.sha256` and the recorded hashes. Also checks TTLs, XLM floors and the funder's USDC, every feed's `lastprice`, and the site's heartbeat and Pyth key. Exits 1 on any failure. |
| `npm test` / `npm run lint` / `npm run typecheck` | Unit tests (NY time, payload decoding, prior, rolling schedule and walk, bot math, Brier, settle freshness), ESLint, `tsc`. |

## Live weekend runbook

Weekend 1 (Fri 18 → Mon 21 Dec) is done. Weekend 2 is the Christmas gap: the reference is **Thu 24 Dec 12:59:59.800 ET**
(early close), trading closes Sun 27 Dec 18:00 ET, and the open is **Mon 28 Dec 09:30:00.000 ET**.

```
# Thu 24 Dec after 18:00 UTC (13:00 ET), on the v3 official deployment:
npm run open-weekend -- --symbols TSLA,QQQ,VOO --dry-run   # then without --dry-run (12 buckets with a 0 bps edge by default; --edges v2 for 11)
npm run bots -- --strategy weekend --loop 120   # labelled bot crowd: a round every 2 h until the close
# Mon 28 Dec after 14:35 UTC (the fallback message exists from 09:35 ET):
npm run settle          # settle, or settle_late if the 09:30:00.000 price is stale
npm run claim -- <ids>
npm run scoreboard      # web/public/scoreboard.json: crowd vs Friday close
```

**Bots (weekend 2).** The wallets `wb-alice`, `wb-bob` and `wb-carol` are labelled under `"bots"` in `deployments/testnet.json`
(`--write-labels` rewrites them). Every round, alice and bob trade toward the Sunday-perp signal only when the trade
has positive expected value after the fee, and carol always makes a small noise trade. So each market trades at least
once per round, which keeps the SEP-40 `lastprice` timestamp (the last trade time) under 24 h old for consumers like
Blend that reject older marks.
- **Start:** run the bots command above in its own terminal (or `nohup … > bots.log 2>&1 &`).
- **Stop:** press Ctrl-C (or `kill` the process).
- The loop ends by itself once no market is trading (Sun 18:00 ET).
- A single round is `npm run bots -- --strategy weekend`.

## Running without a PC (GitHub Actions)

The repository is public, so GitHub-hosted runners are free and unmetered.

- **One self-relaying runner: `.github/workflows/sandbox-runner.yml`.**
  GitHub cron runs arrive minutes to hours late, too late for 30-minute rounds. So one long job loops for about 5 h 40 min:
  - **`sandbox` job (practice):** runs `sandbox:cycle` 20 s after :00, :25, :30 and :55 UTC. At :25 and :55 it opens the next 30-minute round per symbol on the Hyperliquid 1-minute close; at :00 and :30 it settles the round that just ended and withdraws. Secrets: `WB_SECRET_SBX_ADMIN` and `WB_SANDBOX_SIGNER_KEY` only.
  - **`live` job (weekend markets):** runs only when the repository variable `LIVE_WEEKEND_ENABLED` is `true` (on since 22 Dec). It runs `live:tick` every 5 minutes, which decides from chain state and the clock what to do (open, guard refresh, bot trades, settle with retries, claims, the site's status file), plus the timed open at the session close. It runs on its own machine, so the practice job never sees the live keys.
  - It dispatches `pages.yml` to refresh the hosted scoreboard and status.
  - Before the 6 h job limit, it dispatches itself again (`actions: write` on `GITHUB_TOKEN`). A failed cycle is logged and the loop continues.
  - A cron every 3 h is only a watchdog: it restarts the chain if a relay was lost, and exits at once when a runner is already going.
  - Start it once with `gh workflow run sandbox-runner.yml`. Stop it by cancelling the run (`gh run cancel <id>`) and disabling the workflow (`gh workflow disable sandbox-runner.yml`). Code changes take effect at the next relay.
- **Manual backups.** `sandbox-keeper.yml` runs one practice cycle. `live-weekend.yml` runs one live task (`open`, `bots`, `guard`, `settle`) as a manual dispatch with a start time; its header lists the secrets it needs. The operator timeline is in [docs/RUNBOOK.md](../docs/RUNBOOK.md).

## Building the contract on this Windows machine
There is no MSVC `link.exe`, so build with the GNU host toolchain through the Stellar CLI (soroban-sdk 30 requires that):
```
cd contracts/weekend-bell
RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu stellar contract build --optimize
```
`deploy` finds `contracts/target/wasm32v1-none/release/weekend_bell.wasm` automatically.
Set `WB_DEPLOYMENTS_FILE=<path>` to do a scratch deploy that doesn't touch `deployments/testnet.json` or `web/public`.

## Layout
- `src/cli.ts` command dispatcher; `src/commands/*.ts` one module per command group (deploy, weekend, status, bots, replay, demo, ttl, sandbox, scoreboard, live, forecast, verify)
- `src/config.ts` network constants, paths, deployments file and its type, identities (Stellar CLI, or `WB_SECRET_<NAME>` in CI)
- `src/time.ts` New York calendar (holidays, early closes, reference/open/close times)
- `src/pyth.ts` Pyth Pro client, signed message decoder, fixture store
- `src/prior.ts` prior fitting
- `src/rolling.ts` rolling sandbox schedule and seeded price walk
- `src/strategy.ts` bot beliefs and LMSR trade sizing
- `src/soroban.ts` RPC client (simulate, assemble, sign, send, poll) and Horizon helpers
- `src/wb.ts` typed `weekend_bell` wrapper (v2 and v3: `settle_late`, 2..16 buckets)
- `src/util.ts` shared helpers

## Settlement (v3)
`settle` reads the signed 09:30:00.000 message and checks its `feedUpdateTimestamp`. If the price is fresh (updated
at most 1 s before), it calls `settle`. If it is stale, it fetches the fixed fallback message at 09:35:00.000 and calls
`settle_late(id, stale_open, fallback)`. The contract re-checks both messages, so the keeper cannot choose a price.
On a v2 contract (no `settle_late`) it settles with the 09:30:00.000 message as before.
