# Weekend Bell keeper

TypeScript (Node 22.12+) operator tooling for Weekend Bell on **Stellar testnet**: deploys the
contract and test USDC, opens weekend markets from Pyth Pro signed prices, runs demo bots, settles
with the signed Monday 09:30:00.000 ET message and pays out.

```
cd keeper
npm install
export PYTH_API_KEY="$(cat /path/to/pyth.key)"   # only needed for commands that fetch from Pyth
```

All commands take `--deployment testnet|sandbox|demo` (or `WB_DEPLOYMENT`); the default is testnet.
- `demo` uses `.demo/` and its throwaway keys, so it needs no Stellar CLI.
- `npm run faucet` switches to the demo deployment automatically when the CLI is missing and `.demo/keys.json` exists.
- The Stellar CLI is `stellar` on PATH, unless `STELLAR_CLI` is set.

Secrets are never stored in the repo. Stellar identities (`wb-admin`, `wb-funder`, `wb-alice`,
`wb-bob`, `wb-carol`) live in the Stellar CLI keystore and are read at runtime with
`stellar keys show`. Set `STELLAR_CLI` if the CLI is not at the default path.

## Judge demo: fresh clone, no Stellar CLI, no Pyth key (~2–3 min)

From the repo root:
```
npm install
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

**Prebuilt wasm (contract v2).** sha256 `2a12c48da3047a0edc84ff1ac2d313e63ed4bef42296efb224ec30e891843171`, recorded in
`contracts/weekend-bell/dist/weekend_bell.wasm.sha256`. To rebuild and compare, see "Building the contract" below, then
`sha256sum contracts/target/wasm32v1-none/release/weekend_bell.wasm` (copy it to `dist/` and update the `.sha256` file when the contract changes).

## Commands

| Command | What it does |
|---|---|
| `npm run deploy [-- --wasm <path>] [--token-only] [--keep-contract]` | Creates/funds identities (friendbot), creates classic `USDC` issued by `wb-admin` and its SAC, adds trustlines and funds `wb-funder` (100k) and bots (10k each), uploads + deploys `weekend_bell` with `(admin, token, pyth verifier)`, writes `deployments/testnet.json` and `web/public/deployments.json`. Idempotent for identities/token. |
| `npm run sandbox` | Creates the shared judge sandbox. **Synthetic oracle.** It has its own `weekend_bell` on a mock verifier, whose signer key lives outside the repo in `~/.wbsecrets/sandbox-signer.key` (override with `WB_SECRETS_DIR`). It uses the official USDC and faucet, registers SYNTH_A/B/C, and opens 3 `replay=true` markets for about 29 days. Writes `deployments/sandbox.json` and `web/public/deployments.sandbox.json`. |
| `npm run sandbox:settle [-- --wait]` | After the sandbox close: settles each market with the synthetic open signed by the sandbox key, then withdraws the funder's leftover. |
| `npm run extend-ttl` | Extends to the network maximum (about 180 days): the instance and code TTLs of official and sandbox `weekend_bell`, the USDC SAC, the faucet, the mock verifier and the Pyth testnet verifier, plus the USDC balance entries held by those contracts. |
| `npm run withdraw -- <id>...` | Funder withdraws a settled or voided market's leftover. |
| `npm run set-feeds` | Admin registers TSLA->1435, QQQ->1363, VOO->1472 (v2 needs this before `create_market`; `deploy` does it automatically). |
| `npm run faucet -- <G...\|identity> [--amount 1000]` | Sends test USDC. Adds the trustline automatically for CLI identities; other accounts must add the trustline first (e.g. in Freighter). |
| `npm run fetch-pyth -- <SYM> [<ts>\|latest] [--step-back] [--kind reference]` | Fetches a signed `leEcdsa` message (`/v1/price` or `/v1/latest_price`) and saves it to `fixtures/pyth/live/<SYM>_<ts_us>.json`. `<ts>` accepts µs, ms, s or ISO. `--step-back` walks back 200 ms until a regular-session message with a price is found (max 5 s). |
| `npm run open-weekend -- --symbols TSLA,QQQ,VOO [--ref-ts <date\|ts>] [--open-ts <ts>] [--close-ts <ts>] [--close-in <min>] [--b 100] [--fee 100] [--dry-run]` | Opens one market per symbol for the gap after the most recent session close. Reference = last regular-session 200 ms mark before the close (15:59:59.800 ET, or 12:59:59.800 on early-close days), stepping back 200 ms up to 5 s if that message is not regular-session. Open = next trading day 09:30:00.000 ET. Close = 18:00 ET the day before the open. Prior = normal fit to `fixtures/pyth/index.json` gaps, 1% floor, bps summing to 10000. `--dry-run` simulates `create_market` on testnet (real Pyth verifier) without submitting. |
| `npm run settle -- [<market_id>...] [--wait] [--payload-file f]` | Uses the archived open message if one exists (fixtures or `live/`), otherwise fetches it from Pyth at `open_ts_us`, and calls `settle`. No id = all Open markets. `--wait` waits until ledger time ≥ `close_ts`. |
| `npm run claim -- <market_id>...` | Bots claim (or refund if voided); funder withdraws. |
| `npm run replay -- <fixture> [--minutes 3] [--rounds 2] [--no-bots] [--no-settle]` | Demo: creates a market with the fixture's real signed reference, `close_ts` = now + N min, `open_ts` = the fixture's (past) open; bots trade; after close it shows the pre-market message being rejected, settles with the archived signed open via the real verifier, then claims. |
| `npm run bots -- [--market <id>] [--rounds 2]` | `wb-alice`, `wb-bob`, `wb-carol` place randomized buys/sells on trading markets. |
| `npm run status -- [<market_id>...]` | Markets with status, odds ladder, shares, weekend mark. |
| `npm test` | Unit tests: NY time helpers, payload decoding, prior. |

## Live weekend runbook (Fri 18 Dec 2026)

```
# after 21:00 UTC Friday (16:00 ET):
npm run open-weekend -- --symbols TSLA,QQQ,VOO
npm run bots              # optional activity
# Monday 21 Dec after 14:30 UTC (09:30 ET); close was Sun 23:00 UTC:
npm run settle
npm run claim -- <ids>
```

Note: the Christmas weekend's reference is Thu 24 Dec 12:59:59.800 ET (early close) and the open is Mon 28 Dec.

## Building the contract on this Windows machine
There is no MSVC `link.exe`, so build with the GNU host toolchain through the Stellar CLI (soroban-sdk 30 requires that):
```
cd contracts/weekend-bell
RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu stellar contract build --optimize
```
`deploy` finds `contracts/target/wasm32v1-none/release/weekend_bell.wasm` automatically.
Set `WB_DEPLOYMENTS_FILE=<path>` to do a scratch deploy that doesn't touch `deployments/testnet.json` or `web/public`.

## Layout
- `src/config.ts` network constants, paths, deployments file, CLI identities
- `src/time.ts` New York calendar (holidays, early closes, reference/open/close times)
- `src/pyth.ts` Pyth Pro client, signed message decoder, fixture store
- `src/prior.ts` prior fitting
- `src/soroban.ts` RPC client (simulate, assemble, sign, send, poll) and Horizon helpers
- `src/wb.ts` typed `weekend_bell` wrapper
- `src/cli.ts` commands
