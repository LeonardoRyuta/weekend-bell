# AGENTS.md: run and verify Weekend Bell

Machine-oriented instructions. Human overview: [README.md](README.md). Everything targets **Stellar testnet**; no command spends real money.

## Requirements
- Node 22.12+ and npm. Internet access to `soroban-testnet.stellar.org`, `horizon-testnet.stellar.org`, `friendbot.stellar.org`.
- Rust stable (only for contract tests). Building Wasm also needs target `wasm32v1-none` and Stellar CLI 30.0.1.
- Not needed for any command below: Stellar CLI identities, a wallet, a Pyth key.

## Layout
- `contracts/` Cargo workspace: `weekend-bell` (main contract), `weekend-guard` + `weekend-guard/lender`, `faucet`, `mock-verifier`, `pyth-sign` (test signer). Prebuilt Wasm with sha256 in each `dist/`.
- `keeper/` TypeScript CLI (root npm workspace). `web/` Vite + React app (separate `npm ci`).
- `deployments/testnet.json` (v3 main), `deployments/sandbox.json` (rolling practice sandbox), `contracts/weekend-guard/deployment.testnet.json`.

## Commands and expected results

| Step | Command (from repo root) | Expected |
|---|---|---|
| Install | `npm ci` | exit 0 |
| Keeper tests | `npm test` | `# tests 19`, `# pass 18`, `# skipped 1` (archived-Pyth test skipped on a fresh clone), `# fail 0` |
| Keeper lint/types | `npm run lint -w keeper && npm run typecheck -w keeper` | exit 0, no output from eslint/tsc |
| Web tests | `cd web && npm ci && npm test` | `Test Files 14 passed`, `Tests 78 passed` (count as of 21 Dec; grows as tests are added) |
| Web build | `cd web && npm run build` | `dist/` written, exit 0 |
| Web dev | `cd web && npm run dev` | `http://localhost:5173/`; add `?deployment=sandbox` for practice markets, `?mock=1` for offline mock |
| Contract tests | `cd contracts && cargo test --lib` | `weekend_bell` 58, `wb_weekend_guard` 31, lender 4, faucet 5, mock verifier 3 passed (cold build ~5 min) |
| Contract tests, Windows without MSVC | `cd contracts && RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu cargo test --lib` | same counts |
| Wasm hashes | `for f in contracts/*/dist/*.wasm; do sha256sum "$f"; cat "$f.sha256"; done` | each pair matches |
| End-to-end demo (synthetic) | `npm run demo:synthetic` | ~2.5 min (153 s measured); prints `SYNTHETIC ORACLE: not Pyth data`, three rejected settle attempts (#5 WrongTimestamp, #7 WrongSession, #4 BadPayload), then `market 0 SYNTH: Settled, open price $102.30, winning bucket 7 (+1.5%..+2.5%)` and 22 stellar.expert tx links |
| End-to-end demo (real Pyth) | `PYTH_API_KEY=... npm run demo` | same, oracle line says `Pyth Pro signed messages, verified on chain by the Pyth Lazer verifier` |
| Read live state | `npm run status` | every market on the v3 deployment with odds and weekend mark |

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
- Screenshots and docs show synthetic prices only, and credit Pyth wherever Pyth data appears.
- CI (`.github/workflows/ci.yml`) runs the contract, keeper and web checks above on every push.
