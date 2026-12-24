# Architecture

Weekend Bell is a weekend price feed for US stocks: a fully paid LMSR range market produces the price, the contract serves it over SEP-40, Weekend Guard makes it safe for a lender to read, and Pyth's signed Monday open settles it. It has four parts.

- **On chain:** the market contract `weekend_bell` (v3), and **Weekend Guard**, a SEP-40 oracle router that a lending pool can read, with a demo lender.
- **Off chain:** a keeper that carries Pyth's signed messages to the contract, run by one self-relaying GitHub Actions job (`sandbox-runner.yml`: a `sandbox` job for the practice rounds and a `live` job for the weekend markets), and a web app for traders, hosted on GitHub Pages. Integrators: [INTEGRATE.md](INTEGRATE.md).
- **External contracts and services** it relies on: Pyth's Lazer verifier, Stellar Asset Contract (SAC) tokens (test USDC as collateral, wbTSLA/wbQQQ/wbVOO test stocks for the lender), OpenZeppelin smart-account contracts and OpenZeppelin Channels (fee sponsorship, testnet).

```mermaid
flowchart TB
  subgraph pyth[Pyth Pro]
    API[REST API<br/>/v1/price, /v1/latest_price<br/>needs API key]
  end
  subgraph repo[This repo]
    FX[(fixtures/pyth<br/>local archive, not in git)]
    SY[Test-key signer<br/>keyless demo; practice signs<br/>Hyperliquid prices with it]
    K[keeper/<br/>TypeScript CLI<br/>+ GitHub Actions cron]
    W[web/<br/>React, Privy, passkeys,<br/>Stellar Wallets Kit]
  end
  subgraph chain[Stellar testnet]
    WB[weekend_bell]
    V[Pyth Lazer verifier<br/>CAYFT5JE…RU52]
    MV[wb_mock_verifier<br/>synthetic mode only]
    T[USDC SAC]
    F[wb_faucet<br/>CAKVSSSX…QJEM]
    G[Weekend Guard<br/>CBHKP3SA…VHRBT]
    L[demo lender]
    SA[OZ smart account<br/>per user, C-address]
  end
  CH[OpenZeppelin Channels<br/>pays fees, testnet]
  API -->|signed leEcdsa bytes| K
  FX -->|operator replays| K
  HL[Hyperliquid info API<br/>xyz perps, 1-min candles] -->|practice prices| SY
  SY -->|keyless demo, practice rounds| K
  K -->|create_market, settle,<br/>set_feed, bots| WB
  W -->|signed auth entries| CH
  CH -->|fee-bumped tx| SA
  SA -->|buy, sell, claim, refund| WB
  W -.->|simulate: quote_buy, odds, position| WB
  WB -->|verify_update| V
  WB -.->|verify_update, synthetic deployments| MV
  W -->|drip| F
  F -->|transfer| T
  WB -->|transfer| T
  G -->|lastprice weekend mark| WB
  G -->|refresh: verify_update| V
  L -->|lastprice| G
```

## The weekend mark, end to end

```mermaid
sequenceDiagram
  participant U as Trader
  participant WB as weekend_bell (SEP-40)
  participant G as Weekend Guard (SEP-40)
  participant L as Lender
  U->>WB: buy / sell
  WB->>WB: implied_open -> newest mark point
  Note over G: weekend window, at most every 5 min (anyone can call)
  G->>WB: lastprice(Stellar(wbTSLA))
  WB-->>G: PriceData { price, timestamp }
  G->>G: step cap 3%, band ±10% of Friday close, age checks
  L->>G: lastprice(Stellar(wbTSLA))
  G-->>L: guarded price, or None (borrows pause)
  Note over WB: Monday: settle on Pyth's signed open, which becomes the newest point
```

The mark is a by-product of trading, so no keeper is needed to produce it: every `buy` and `sell` writes it, and settlement overwrites it with the verified open. The guard pulls it with `refresh_mark`, which anyone can call (`contracts/weekend-guard/scripts/guard-keeper.mjs mark` does it), and the lender only ever sees the guard's output. Details and testnet status: [ORACLE.md](ORACLE.md#the-weekend-mark-market-to-sep-40-to-guard-to-lender).

## Contract: `contracts/weekend-bell` (v3)

| File | Role |
|---|---|
| `lib.rs` | Entry points: admin (`set_feed`, `set_verifier`, `map_asset`), lifecycle (`create_market`, `buy`, `sell`, `settle`, `settle_late`, `claim`, `void_market`, `refund`, `withdraw_funder`), views (`get_market`, `odds`, `quote_buy`, `quote_sell`, `position`, `implied_open`, `mark_cost`) and the SEP-40 surface (`base`, `assets`, `decimals`, `resolution`, `price`, `prices`, `lastprice`) |
| `math.rs` | LMSR in i128 fixed point (1e18): `exp`, `ln`, log-sum-exp, cost, prices |
| `payload.rs` | Pure-Rust parser for Pyth's inner payload (property ids 0–13, including `feedUpdateTimestamp`) |
| `oracle.rs` | Cross-contract call to the verifier (`try_invoke_contract`), field checks and the v3 freshness rule |
| `storage.rs` | Instance (admin, token, verifier, count), persistent markets, positions, feed registry, token-to-symbol map, latest market and the 32-point mark history per symbol, with TTL extension |
| `events.rs`, `errors.rs` | Events `("wb", name, id)` and error codes 1–22 |
| `src/test/` | Unit, property, settlement, v3 (stale open, buckets, SEP-40, `mark_cost`), review regressions, a budget test and `proptest` property tests: 66 tests. On a fresh clone they run on synthetic signed payloads (`contracts/pyth-sign`). When the private local archive `fixtures/pyth/` exists, they also settle every archived real open, and the 8 stale VOO weekends through `settle_late`. |

- **Other contracts in `contracts/`:**
  - `weekend-guard` (`wb_weekend_guard`, 31 tests) and `weekend-guard/lender` (`wb_weekend_lender`, 4 tests): see [`contracts/weekend-guard/README.md`](../contracts/weekend-guard/README.md).
  - `mock-verifier` (`wb_mock_verifier`): a stand-in for Pyth's verifier with the same envelope, the same hash and the same recovery. It trusts one test key and is used only for synthetic deployments (the practice sandbox and the keyless demo).
  - `faucet` (`wb_faucet`): drips 1,000 test USDC per address per 24 h. The recipient signs.
  - `pyth-sign`: a host-side signer for tests.
- The full v3 interface is in [`contracts/weekend-bell/INTERFACE.md`](../contracts/weekend-bell/INTERFACE.md).
- The prebuilt Wasm (`dist/weekend_bell.wasm`, 51,655 bytes) has its sha256 in `dist/weekend_bell.wasm.sha256`. CI and the demo check it.

**State**
- The contract keeps one `Market` record per market, holding:
  - parameters: symbol, feed, reference, open time, close time, b, fee, edges and prior
  - running totals: outstanding shares per range, collateral, fees and deposit
  - status and result
  - v2 fields: `replay`, `min_publishers`, `created_at` and `last_trade_ts`; v3: `settle_ts_us`
- Each user has one `Vec<i128>` of share counts per market, one per range (2–16 ranges; 11 by default, 12 with a 0 bps edge for exact Higher/Lower presets).
- No order book, no off-chain matching: every trade is priced by the contract.

**Trust**

| Role | Can | Cannot |
|---|---|---|
| Admin | create markets (with a funder), register symbol-to-feed and token-to-symbol, replace the verifier address | move user funds, change a market's parameters, pick a result |
| Funder | deposit the maximum loss; withdraw the rest plus fees after settle or void | withdraw before the market ends |
| Anyone | `settle` / `settle_late` with valid signed messages, `void_market` after the deadline, `withdraw_funder` (always pays the funder) | settle with any message other than the one exact open message (or, for a provably stale open, the one 09:35:00.000 message) |
| Users | `buy`, `sell` before the close; `claim` or `refund` their own position | touch another user's position |

## Keeper: `keeper/`

A TypeScript CLI on `@stellar/stellar-sdk` (`src/cli.ts` dispatches to `src/commands/*.ts`; ESLint, `tsc` and 41 unit tests in CI). Each command reads, simulates, signs and sends transactions and waits for the result.

- `demo`: the fresh-clone path. Throwaway keys, no Stellar CLI. With `PYTH_API_KEY` it uses real Pyth data and Pyth's verifier; without one, the synthetic oracle.
- `open-weekend`: computes the New York schedule (holidays, early closes) and fetches the Friday reference, stepping back 200 ms if that message is not regular-session. v3 markets default to 12 ranges with a 0 bps edge.
- `settle`: fetches the 09:30:00.000 message with `feedUpdateTimestamp`; if it is stale, fetches the 09:35:00.000 message and calls `settle_late`.
- `bots`: our three house bots for the weekend markets, `wb-alice` and `wb-bob` (Sunday-perp signal) and `wb-carol` (noise), labelled in the deployments file; `scoreboard`: writes `web/public/scoreboard.json` (derived numbers only, no prices).
- `sandbox:deploy` / `sandbox:cycle`: the practice sandbox, priced by Hyperliquid's 24/7 `xyz` perps (Tesla, US100, US500) and signed with the sandbox test key (code in `src/practice/`, spec in [PRACTICE.md](PRACTICE.md)). The `sandbox` job of `.github/workflows/sandbox-runner.yml` relays itself before GitHub's 6 h limit, so no PC is needed. It wakes 20 s after :00, :25, :30 and :55 UTC: at :25 and :55 it opens the next 30-minute round per symbol on the Hyperliquid 1-minute close, and at :00 and :30 it settles the round that just ended and withdraws. Trading closes 5 minutes before each round's end. If Hyperliquid is unreachable, no round opens and nothing is invented. The old `SYNTH_A/B/C` rounds are retired. `sandbox-keeper.yml` is a manual single cycle.
- `live:tick` / `live:oneshot`: the live weekend. The `live` job of `sandbox-runner.yml` (enabled by the repository variable `LIVE_WEEKEND_ENABLED=true`, on since 22 Dec) runs `live:tick` every 5 minutes on its own machine, so the practice job never sees the live keys. The tick decides from chain state and the clock: open the weekend's markets if missing, guard `refresh` and `refresh_mark`, house-bot trades (ours, labelled), settle per market with retries, claims, XLM top-ups and a status file (`web/public/live-status.json`) for the site. `live:oneshot` is the timed open at the Thursday/Friday close. `.github/workflows/live-weekend.yml` is the manual backup with a no-secrets watchdog. Timeline and fallbacks: [RUNBOOK.md](RUNBOOK.md).
- Transactions whose fee would pass the 429.5 XLM single-transaction cap go out as fee bumps (`signAssembled` in `src/soroban.ts`), since testnet rent spiked on 22 Dec.
- `deploy`, `replay`, `claim`, `faucet`, `status`, `fetch-pyth`, `extend-ttl`.

The keeper holds no special power over results. The contract checks every byte it carries. If no keeper runs, anyone with a Pyth key can call `settle`. If nobody does for 72 h, anyone can void the market.

See [`keeper/README.md`](../keeper/README.md).

## Web app: `web/`

Vite + React 19 + TypeScript on `@stellar/stellar-sdk`, hosted at https://leonardoryuta.github.io/weekend-bell/ by `.github/workflows/pages.yml`.

**Design (v3).** Familiar trading-app patterns, few words. Inter (`@fontsource-variable/inter`) with tabular figures; neutral dark (default) and light themes following the OS until the visitor picks one (`ThemeToggle`); one blue for actions, green and red only for up/down and won/lost. Tokens live in `styles/tokens.css`, primitives (buttons, cards, pills, tabs, stats, tables, modal) in `styles/components.css`; `styles/README.md` lists them. The Markets page is a card grid (two likeliest ranges, Up / Down buttons that deep-link to `#/market/<id>?pick=up|down`, compact settled cards). The market page has a stats row, a chance-by-range bar chart (`trade/ChanceBars.tsx`), the outcome table (`trade/OutcomeTable.tsx`) and a sticky trade panel (`trade/TradePanel.tsx`) that becomes a bottom sheet under 1024 px (`trade/PanelSheet.tsx`).

**Pages**: Home (`home/`, the Higher/Lower hero and proof strip), Markets (`#/markets`), Market detail, Portfolio (`#/bets`), For developers (`#/developers`: per-stock feed tiles from `lib/markInfo.ts`, CLI and Rust snippets, guard status, track record; `#/scoreboard` opens the same page), How it works (`#/about`).

**Modules**

| Path | Role |
|---|---|
| `trade/` | Market page parts: chance bars, outcome table, trade and sell panels, result panel, rules / activity / details; quick picks (Up, Down, About flat, Big move), short labels (`words.ts`), schedule and span helpers |
| `bets/` | Positions across every market the app knows (`BetsProvider`), bet states and the Portfolio summary (`aggregate.ts`), a browser ledger of what was paid and collected (`ledger.ts`), Collect and Collect all (`useCollect.ts`) |
| `copy/` | Every sentence that changes with the kind of market, one table per mode: practice, live, replay, mock |
| `status/` | One status toast per transaction (`TxStatus.tsx`, `runTx`), and `errors.ts`, which turns contract codes, RPC text and wallet refusals into one sentence, whether money moved and whether a retry makes sense |
| `components/ui/` | Icons, avatar, theme toggle and other small primitives |
| `wallet/`, `onboarding/` | Sign-in chooser, account chip, Quick trades toggle, the "fees covered" line, Privy bridge, Stellar Wallets Kit, one-click account setup |
| `lib/aa/` | Account abstraction, below |
| `lib/` | Contract client (`contract.ts`, `client.ts`), LMSR maths, drawing, mock market (`mock.ts`), oracle and rolling-sandbox helpers |
| `scoreboard/` | Schema and sentences for `public/scoreboard.json` |

**Accounts and fees (`lib/aa/`, testnet only).** Sign-in with Google or email (Privy's embedded wallet), a passkey, or the test wallet creates an OpenZeppelin smart account (`stellar-accounts` v0.8.0, a C-address) owned by that key.

- `account.ts`: the address is derived from the owner key, so signing in again finds the same account with no indexer. A squatted address moves to the next salt.
- `passkey.ts`: passkeys through smart-account-kit, with the WebAuthn verifier as the account's signer (Face ID, fingerprint, device PIN). A passkey works only on the host it was made on.
- `auth.ts`, `owners.ts`: owners sign Soroban auth entries, never whole transactions.
- `channels.ts`, `invoke.ts`: OpenZeppelin Channels submits each call and pays the fee. Each browser mints its own free testnet key at runtime, so no secret ships in the bundle. If the pool moves between signing and inclusion, silent signers re-simulate and retry up to 3 times. If Channels is down, an owner with a classic key pays its own fee (`friendbot.ts`).
- `session.ts`: **Quick trades**, an optional session key kept in the browser. It adds two context rules to the account: one for Weekend Bell calls, one for test USDC with an OpenZeppelin spending-limit policy of 100 test dollars. Both expire at the next Monday bell, and turning Quick trades off removes them. The limit caps the amount, not the recipient.
- `config.ts`: contract addresses (account Wasm hash, ed25519 and WebAuthn verifiers, spending-limit policy, Channels URL). `?aa=0` or localStorage `weekend-bell.aa.v1 = "off"` falls back to classic G-accounts.
- Browser extension wallets (Varial, formerly Freighter, xBull, Lobstr, Albedo, Rabet, Hana) keep the classic G-account flow and pay their own fees.

The OpenZeppelin smart-account contracts and Channels are unaudited by us and used on testnet only. See the note in the README.

**Data and deployments**
- **Reads:** contract simulations; settle tx links come from RPC `getEvents`. There is no off-chain indexer.
- **Quotes:** a trade is planned locally with the same LMSR maths, then quoted exactly by `quote_buy`, and submitted with a 1% slippage guard (`max_cost` / `min_return`).
- **Deployments:** with no `?deployment=`, the site picks by the clock (`clockDeployment` in `onboarding/site.ts`): the live weekend markets (`main`) while the stock market is shut for a weekend or holiday, otherwise practice (`sandbox`). `?deployment=demo` reads your own `npm run demo`; `?mock=1` is an offline mock with invented stocks, where the header button says **Sign in** and uses a demo wallet and the wallet starts with 1,000 test dollars.
- **Attribution:** Pyth credit is shown wherever Pyth-verified prices appear (`PythCredit`).
- Screens (offline demo or an older practice round, invented prices only, captured before the hero redesign): [markets](screenshots/home.jpg), [market, dark](screenshots/market-dark.jpg), [market, light](screenshots/market-light.jpg), [settled](screenshots/settled.jpg), [portfolio](screenshots/portfolio.jpg), [sign-in](screenshots/sign-in.jpg), [phone](screenshots/phone.jpg), [leaderboard](screenshots/leaderboard.jpg), [demo GIF](screenshots/demo.gif).

## Data flow for one weekend

```mermaid
sequenceDiagram
  participant P as Pyth Pro API
  participant K as Keeper (anyone)
  participant WB as weekend_bell
  participant V as Pyth verifier
  participant U as Trader
  Note over K: Friday after 16:00 ET
  K->>P: price at Fri 15:59:59.800 ET (leEcdsa)
  K->>WB: create_market(ref_payload, open_ts, close_ts, b, fee, edges, prior)
  WB->>V: verify_update(ref_payload)
  V-->>WB: inner payload
  WB->>WB: check ts, channel 3, feed, regular session; take deposit
  Note over U: Weekend
  U->>WB: buy / sell (LMSR, fully paid)
  WB->>WB: store implied_open as the SEP-40 weekend mark
  Note over WB: Sunday 18:00 ET, trading closes
  Note over K: Monday 09:30:00.000 ET
  K->>P: price at Mon 09:30:00.000 ET
  K->>WB: settle(open_payload)
  WB->>V: verify_update(open_payload)
  V-->>WB: inner payload
  WB->>WB: ts == open_ts exactly, channel, feed, session 0, publishers >= 3, fresh -> winning range
  Note over K,WB: If the 09:30:00.000 price is stale: settle fails (StaleOpen), keeper calls settle_late with the 09:35:00.000 message
  U->>WB: claim -> 1 USDC per winning share
```
