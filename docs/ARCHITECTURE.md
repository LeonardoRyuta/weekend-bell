# Architecture

Weekend Bell has three parts.

- **On chain:** one Soroban contract, `weekend_bell`.
- **Off chain:** a keeper that carries Pyth's signed messages to the contract, and a web app for traders.
- **Two external contracts** it relies on: Pyth's Lazer verifier and a Stellar Asset Contract (SAC) token used as collateral.

```mermaid
flowchart TB
  subgraph pyth[Pyth Pro]
    API[REST API<br/>/v1/price, /v1/latest_price<br/>needs API key]
  end
  subgraph repo[This repo]
    FX[(fixtures/pyth<br/>local archive, not in git)]
    SY[Synthetic signer<br/>test key, demo default]
    K[keeper/<br/>TypeScript CLI]
    W[web/<br/>React + Freighter]
  end
  subgraph chain[Stellar testnet]
    WB[weekend_bell]
    V[Pyth Lazer verifier<br/>CAYFT5JE…RU52]
    MV[wb_mock_verifier<br/>synthetic mode only]
    T[USDC SAC]
    F[wb_faucet<br/>CAKVSSSX…QJEM]
    X[SEP-40 consumers]
  end
  API -->|signed leEcdsa bytes| K
  FX -->|operator replays| K
  SY -->|npm run demo without a key| K
  K -->|create_market, settle,<br/>set_feed, bots| WB
  W -->|buy, sell, claim, refund<br/>simulate: quote_buy, odds, position| WB
  WB -->|verify_update| V
  WB -.->|verify_update, synthetic deployments| MV
  W -->|drip| F
  F -->|transfer| T
  WB -->|transfer| T
  X -->|lastprice| WB
```

## Contract: `contracts/weekend-bell`

| File | Role |
|---|---|
| `lib.rs` | Entry points: admin (`set_feed`, `set_verifier`), lifecycle (`create_market`, `buy`, `sell`, `settle`, `claim`, `void_market`, `refund`, `withdraw_funder`) and views (`get_market`, `odds`, `quote_buy`, `quote_sell`, `position`, `implied_open`, `decimals`, `lastprice`) |
| `math.rs` | LMSR in i128 fixed point (1e18): `exp`, `ln`, log-sum-exp, cost, prices |
| `payload.rs` | Pure-Rust parser for Pyth's inner payload (property ids 0–13) |
| `oracle.rs` | Cross-contract call to the verifier (`try_invoke_contract`), then field checks |
| `storage.rs` | Instance (admin, token, verifier, count), persistent markets, positions, feed registry and latest market per symbol, with TTL extension |
| `events.rs`, `errors.rs` | Events `("wb", name, id)` and error codes 1–18 |
| `src/test/` | Unit, property, settlement, review regressions and a budget test. On a fresh clone they run on synthetic signed payloads (`contracts/pyth-sign`). When the private local archive `fixtures/pyth/` exists, they also settle every archived real open. |

- **Other contracts in `contracts/`:**
  - `mock-verifier` (`wb_mock_verifier`): a stand-in for Pyth's verifier with the same envelope, the same hash and the same recovery. It trusts one test key and is used only for synthetic deployments.
  - `faucet` (`wb_faucet`): drips 1,000 test USDC per address per 24 h. The recipient signs.
  - `pyth-sign`: a host-side signer for tests.
- The full v2 interface is in [`contracts/weekend-bell/INTERFACE.md`](../contracts/weekend-bell/INTERFACE.md).
- The prebuilt Wasm (`dist/weekend_bell.wasm`, 38,872 bytes) has its sha256 in `dist/weekend_bell.wasm.sha256`. The demo checks it before deploying.

**State**
- The contract keeps one `Market` record per market, holding:
  - parameters: symbol, feed, reference, open time, close time, b, fee, edges and prior
  - running totals: outstanding shares per range, collateral, fees and deposit
  - status and result
  - v2 fields: `replay`, `min_publishers`, `created_at` and `last_trade_ts`
- Each user has one `Vec<i128>` of 11 share counts per market.
- No order book, no off-chain matching: every trade is priced by the contract.

**Trust**

| Role | Can | Cannot |
|---|---|---|
| Admin | create markets (with a funder), register symbol→feed, replace the verifier address | move user funds, change a market's parameters, pick a result |
| Funder | deposit the maximum loss; withdraw the rest plus fees after settle or void | withdraw before the market ends |
| Anyone | `settle` with a valid signed message, `void_market` after the deadline, `withdraw_funder` (always pays the funder) | settle with any message other than the one exact open message |
| Users | `buy`, `sell` before the close; `claim` or `refund` their own position | touch another user's position |

## Keeper: `keeper/`

A TypeScript CLI on `@stellar/stellar-sdk`. Each command reads, simulates, signs and sends transactions and waits for the result.

- `demo`: the fresh-clone judge path. It uses throwaway keys and needs no Stellar CLI. With `PYTH_API_KEY` it uses real Pyth data and Pyth's verifier; without one it uses the synthetic oracle.
- `deploy`: creates the test USDC and deploys the contract.
- `open-weekend`: computes the New York schedule (holidays, early closes) and fetches the Friday reference. It walks back 200 ms at a time if that message is not regular-session.
- `settle`: uses the archived open message or fetches it.
- `replay`, `bots`, `claim`, `faucet`, `status`, `fetch-pyth`.

The keeper holds no special power over results. The contract checks every byte it carries. If no keeper runs, anyone with a Pyth key can call `settle`. If nobody does for 72 h, anyone can void the market.

See [`keeper/README.md`](../keeper/README.md).

## Web app: `web/`

Vite + React + TypeScript, `@stellar/stellar-sdk` and `@stellar/freighter-api`.

- **Pages**
  - **Markets:** symbol, reference, weekend mark, countdowns, status.
  - **Market detail:**
    - an odds ladder with dollar ranges
    - a draw-your-prediction canvas plus Up / Flat / Down buttons
    - the position and the payout per outcome
    - after settlement, the verified open with a link to stellar.expert, and Claim
  - **How it works.**
- **Reads:** reads are contract simulations. The settle transaction link comes from RPC `getEvents`. There is no off-chain indexer.
- **Quotes:** a trade is planned locally with the same LMSR maths, then quoted exactly by `quote_buy`. It is submitted with a 1% slippage guard (`max_cost` / `min_return`).
- **Client choice:** `src/lib/client.ts` picks the testnet client for `public/deployments.json`, or for `public/deployments.demo.json` with `?deployment=demo` (your own `npm run demo` deployment). `?mock=1`, or a missing deployment, selects the mock client: synthetic instruments and prices, in-memory, labelled on every page, never touching the network.
- **Faucet:** *Get test USDC* walks through friendbot XLM, the USDC trustline, then `drip` on the faucet contract.
- **Attribution:** Pyth attribution is shown wherever Pyth-verified prices appear (`PythCredit`).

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
  Note over WB: Sunday 18:00 ET, trading closes
  Note over K: Monday 09:30:00.000 ET
  K->>P: price at Mon 09:30:00.000 ET
  K->>WB: settle(open_payload)
  WB->>V: verify_update(open_payload)
  V-->>WB: inner payload
  WB->>WB: ts == open_ts exactly, channel, feed, session 0, publishers >= 3 -> winning range
  U->>WB: claim -> 1 USDC per winning share
```
