# AGENTS.md: run and verify Weekend Bell

Machine-oriented instructions. Human overview: [README.md](README.md); integrating the feed: [docs/INTEGRATE.md](docs/INTEGRATE.md); keys and admin powers: [docs/SECURITY.md](docs/SECURITY.md); risks and attack costs: [docs/RISK.md](docs/RISK.md). Weekend Bell is a weekend price feed for US stocks: a fully paid LMSR range market whose implied Monday open is served as a SEP-40 feed (`lastprice`), read by Weekend Guard, and settled on Pyth's signed Monday open. Everything targets **Stellar testnet**; no command spends real money.

## Requirements
- Node 22.18+ and npm (web/lint needs 22.18; `engines` says so in every package.json). Internet access to `soroban-testnet.stellar.org`, `horizon-testnet.stellar.org`, `friendbot.stellar.org` (and `channels.openzeppelin.com` for the web app's fee sponsorship).
- Rust stable (only for contract tests). Building Wasm also needs target `wasm32v1-none` and Stellar CLI 30.0.1.
- Not needed for any command below: Stellar CLI identities, a wallet, a Pyth key.

## Layout
- `contracts/` Cargo workspace: `weekend-bell` (main contract), `weekend-guard` + `weekend-guard/lender`, `faucet`, `mock-verifier`, `pyth-sign` (test signer), `demo-attacker` (the one-transaction push used by `demo:attack:atomic`), `demo-raw-oracle` (the raw-forecast SEP-40 adapter used by `demo:attack:blend`), `wb-grader` (admin-less on-chain report card). Prebuilt Wasm with sha256 in each `dist/`.
- `keeper/` TypeScript CLI (root npm workspace). `web/` Vite + React app (separate `npm ci`); account abstraction in `web/src/lib/aa/`, module map in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#web-app-web).
- `.github/workflows/`: `ci.yml`, `pages.yml`, `sandbox-runner.yml` (self-relaying: a `sandbox` job for the Hyperliquid-priced practice rounds and, when the repo variable `LIVE_WEEKEND_ENABLED` is `true` (set since 22 Dec), a `live` job running `live:tick` every 5 min), `sandbox-keeper.yml` (one manual practice cycle), `live-weekend.yml` (manual live backup and watchdog). Operator timeline: [docs/RUNBOOK.md](docs/RUNBOOK.md).
- `deployments/testnet.json` (v3 main), `deployments/sandbox.json` (practice sandbox: Hyperliquid `xyz` perp prices signed by a test key, see [docs/PRACTICE.md](docs/PRACTICE.md)), `contracts/weekend-guard/deployment.testnet.json`, `contracts/weekend-guard/deployment.v2.testnet.json` (Guard v2 and the Blend v2 pool it prices, see `contracts/weekend-guard/BLEND.md`).

## Commands and expected results

| Step | Command (from repo root) | Expected |
|---|---|---|
| Install | `npm ci` | exit 0 |
| Every gate at once | `npm run check` (`-- --only keeper,web,contracts` for a subset) | the gates below plus `cargo fmt --check` and clippy `-D warnings`; ends with a table and `all gates passed` (contracts are skipped when cargo is missing) |
| Keeper tests | `npm test` | `# tests 129`, `# pass 128`, `# skipped 1` (archived-Pyth test skipped on a fresh clone; 129 pass with the local archive), `# fail 0` |
| Keeper lint/types | `npm run lint -w keeper && npm run typecheck -w keeper` | exit 0, no output from eslint/tsc |
| Web tests | `cd web && npm ci && npm test` | `Test Files 58 passed`, `Tests 385 passed` (count as of 23 Dec; grows as tests are added) |
| Web build | `cd web && npm run build` | `dist/` written, exit 0 |
| Web dev | `cd web && npm run dev` | `http://localhost:5173/`; add `?deployment=sandbox` for practice rounds (the hosted build picks practice or live by the clock), `?mock=1` for the offline mock (header button **Sign in** uses a demo wallet that starts with 1,000 test dollars), `?aa=0` to turn smart accounts off |
| Contract tests | `cd contracts && cargo test --lib` | `weekend_bell` 66, `wb_weekend_guard` 80, `wb_grader` 12, lender 4, faucet 5, mock verifier 3, demo attacker 1, demo raw oracle 1 passed (172; 16 of them property-based, see [docs/AUDIT.md](docs/AUDIT.md)) (cold build ~5 min) |
| Contract tests, Windows without MSVC | `cd contracts && RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu cargo test --lib` | same counts |
| Wasm hashes | `for f in contracts/*/dist/*.wasm; do sha256sum "$f"; cat "$f.sha256"; done` | each pair matches |
| End-to-end demo (synthetic) | `npm run demo:synthetic` | ~2.5 min (153 s measured); prints `SYNTHETIC ORACLE: not Pyth data`, three rejected settle attempts (#5 WrongTimestamp, #7 WrongSession, #4 BadPayload), then `market 0 SYNTH: Settled, open price $102.30, winning bucket 7 (+1.5%..+2.5%)` and 22 stellar.expert tx links |
| Manipulation demo (synthetic) | `npm run demo:attack` | ~2.5 min (147 s measured on a Wednesday); fresh market, Weekend Guard and two 75% lenders; pushes the forecast +20% (`--push` bps; the demo market's outer edges are ±20%, wider than live markets, whose forecast cannot leave about ±7%); the raw-forecast lender `lent 900.0000 USDC`. Fri 00:00 to Mon 23:59 UTC it then runs up to 8 `refresh_mark` steps (3% each, refused beyond ±10%) and the guarded lender lends at most 825 USDC; on other days it prints `guard verdict StalePrice` and the guarded lender lends 0. `npm run demo:attack:closure` (~7 min, 424 s measured on 23 Dec; ends `guarded lender (Weekend Guard) lent 819.5453 USDC`) shows the capped steps any day: a Guard v2 with a market closure set to now, the same `set_closures` the live guard uses for Christmas |
| One-transaction push (synthetic) | `npm run demo:attack:atomic` | ~13 min (17:31 to 17:44 UTC on 23 Dec); fresh market (live ±6% ranges, b = 300), a Guard v2 and a Guard v2.1 (committed builds) and an attacker contract (`contracts/demo-attacker`). One transaction buys +6%, calls `refresh_mark` on both guards and sells back; ends `RESULT: v2 took the flash push, v2.1 ignored it.` (23 Dec run: v2 stored $103.00, v2.1 $100.00, fees 11.68 USDC) |
| Attack real Blend (synthetic) | `npm run demo:attack:blend` | ~7 min (18:07 to 18:14 UTC on 23 Dec); two fresh Blend v2 pools from Blend's own testnet Wasm, one priced by the raw forecast (`contracts/demo-raw-oracle`), one by a Guard v2.2 demo instance with the cost-of-corruption check; pushes +20%; ends `RESULT: the raw pool lent against the pushed price; the guarded pool refused it by Blend's own code.` (raw pool lent 10,259 USDC on $10,000; guarded borrow refused `#1205`, 8,549 lent) |
| Live proofs (weekend only) | `npm run proof:live` | ~15 to 25 min; needs the local `wb-stocks` identity (test wbTSLA issuer), so it is for the maintainers; fresh friendbot accounts. Borrows from the live Blend pool at the guard's weekend mark, then holds a +6% push on the live TSLA market through one runner refresh and sells back. 26 Dec run: limit $186.29, $185 lent, $2.29 more refused `#1205`; push stored +3.00% (`capped: true`), $12.42 more refused `#1205`; back to $392.09 one refresh later ([TESTNET_LOG](docs/TESTNET_LOG.md#live-weekend-2-24-28-dec-christmas)) |
| On-chain report card | `npm run grade -- --read` | prints the admin-less `wb_grader`'s grades (weekend 1: graded 3, scored 0, no trades); `npm run grade` grades newly settled markets |
| End-to-end demo (real Pyth) | `PYTH_API_KEY=... npm run demo` | same, oracle line says `Pyth Pro signed messages, verified on chain by the Pyth Lazer verifier` |
| Read live state | `npm run status` | every market on the v3 deployment with odds and weekend mark |
| Read the weekend mark (SEP-40) | `stellar contract invoke --network testnet --source-account <any funded G address> --send=no --id <weekend_bell id> -- lastprice --asset '{"Other":"TSLA"}'` (v3 id in `deployments/testnet.json`, practice id in `deployments/sandbox.json`; with `--send=no` a public address is enough) | `{"price":"<7 decimals>","timestamp":<unix s>}`, or `null` before the symbol's first live market (v3: until Thu 24 Dec 18:00 UTC). More calls: [docs/INTEGRATE.md](docs/INTEGRATE.md) |

The demo creates throwaway keys with friendbot, writes `.demo/` and `web/public/deployments.demo.json` (both gitignored); open the web app with `?deployment=demo` to see that deployment.

## Environment variables (no secrets in the repo)
| Name | Used by | Meaning |
|---|---|---|
| `PYTH_API_KEY` | keeper | Pyth Pro key. Optional; only for live mode and fetching messages. Never commit or print it. |
| `STELLAR_CLI` | keeper operator commands | Path to the Stellar CLI if not on `PATH` |
| `WB_DEPLOYMENT` | keeper | `testnet` (default), `sandbox` or `demo` |
| `WB_DEPLOYMENTS_FILE` | keeper `deploy` | scratch deployments file |
| `WB_SYNTHETIC=1` | contract tests | force synthetic payloads even if the local archive exists |
| `WB_SECRET_<NAME>`, `WB_SANDBOX_SIGNER_KEY` | CI sandbox keeper | operator secrets, GitHub Actions only |
| `VITE_PRIVY_APP_ID` | web build | enables Google/email sign-in; without it that option is hidden |
| `VITE_BASE`, `VITE_DEFAULT_DEPLOYMENT` | web build | sub-path for hosting (`/weekend-bell/`), default deployment |
| `RUSTUP_TOOLCHAIN` | cargo on Windows | `stable-x86_64-pc-windows-gnu` when MSVC `link.exe` is missing |

## Verifying on-chain claims
All tx hashes are in [docs/TESTNET_LOG.md](docs/TESTNET_LOG.md) and [contracts/weekend-bell/INTERFACE.md](contracts/weekend-bell/INTERFACE.md). Check one with Horizon:

```bash
curl -s https://horizon-testnet.stellar.org/transactions/<hash> | grep '"successful"'   # "successful": true
```

## Rules for agents changing this repo
- Never commit Pyth signed payloads or prices. `fixtures/pyth/` and `**/test_snapshots/` stay gitignored; tests must pass on synthetic data.
- Never commit secrets (Pyth key, Stellar secret keys). Testnet only.
- Screenshots and docs show synthetic prices (`?mock=1` or the practice rounds) except where a Pyth-derived number is the point (the weekend lead, the scorecard); those carry a visible Pyth credit. Never commit Pyth payloads or price tables.
- The OpenZeppelin smart-account stack and Channels are unaudited by us and testnet only; do not point them at mainnet.
- CI (`.github/workflows/ci.yml`) runs the contract, keeper and web checks above on every push.
- Weekend trades on the live markets come from our house bots (`wb-alice`, `wb-bob`, `wb-carol`). Never describe them as users or traders in docs or UI copy.
