# Monday 28 Dec: results wording, written in advance

Weekend 2 settles on Mon 28 Dec at 09:30 ET (14:30 UTC). This page holds the wording for every outcome, written on 23 Dec, before the result. Pick the version that matches, fill the placeholders, paste. Never pick the wording first and the numbers after.

**The rule** (fixed 22 Dec, unchanged): per settled live market, **|forecast − open|** against **|Friday close − open|**, as a share of the open. The forecast is the last `lastprice` before trading closed (Sun 27 Dec 18:00 ET); the open is Pyth's verified 09:30:00.000 price. A market "beats Friday's close" if its miss is smaller. Always show n. Never an "accuracy %".

**Which version:**
- **A. Beat Friday's close:** the forecast is closer on 2 or 3 of the 3 settled markets.
- **B. Missed:** closer on 0 or 1 of 3 (or fewer than 3 settled, and closer on fewer than half).
- **C. Did not run:** no weekend-2 market settled by Mon 16:00 UTC.

**Who traded, in every version:** only our house bots, `wb-alice`, `wb-bob` (Sunday-perp signal) and `wb-carol` (noise). Say so every time. Never "users" or "traders".

**Placeholders:** `{T_TR}` `{Q_TR}` `{V_TR}` trades per market; `{T_F}` `{Q_F}` `{V_F}` |forecast − open| in %; `{T_C}` `{Q_C}` `{V_C}` |Friday close − open| in %; `{T_TX}` `{Q_TX}` `{V_TX}` settle tx hashes (check each on Horizon: `"successful": true`); `{K}` markets where the forecast was closer; `{N}` settled markets; `{REASON}` why weekend 2 did not run. n in total = 3 (weekend 1, priors) + `{N}`.

---

## README: scorecard rows (all versions A and B)

Replace the three TODO-MON rows:

```markdown
| 2 (24–28 Dec, v3) | TSLA | {T_TR} (house bots) | {T_F}% | {T_C}% | [tx](https://stellar.expert/explorer/testnet/tx/{T_TX}) |
| 2 | QQQ | {Q_TR} (house bots) | {Q_F}% | {Q_C}% | [tx](https://stellar.expert/explorer/testnet/tx/{Q_TX}) |
| 2 | VOO | {V_TR} (house bots) | {V_F}% | {V_C}% | [tx](https://stellar.expert/explorer/testnet/tx/{V_TX}) |
```

Also: add the three settle links to the Proof row "Settled on Pyth's real Monday open", the "On-chain record" row for weekend 2, and the "For judges" step that shows a settle.

---

## Version A: the forecast beat Friday's close

**README, paragraph under the scorecard:**
> Graded in public: on weekend 2 the forecast was closer to Monday's open than Friday's close on **{K} of {N}** markets. n = {N} with trades, all from our house bots (`wb-alice`, `wb-bob`, `wb-carol`), which follow the Sunday perp; weekend 1's 3 rows are priors. {N} markets is far too few to call the forecast better. It shows the loop works: trade, serve, settle on Pyth, grade.

**SUBMISSION, Working product bullet:**
> **Weekend 2 settled and was graded in public** (Mon 28 Dec, Pyth's 09:30:00.000 open, checked on chain): the forecast beat Friday's close on {K} of {N} markets. Trades came only from our house bots. n is small, and we say so. Settles: [TSLA](https://stellar.expert/explorer/testnet/tx/{T_TX}), [QQQ](https://stellar.expert/explorer/testnet/tx/{Q_TX}), [VOO](https://stellar.expert/explorer/testnet/tx/{V_TX}).

**Deck, graded slide:**
- Headline: **Graded in public, every Monday.**
- Sub-head: **Closer than Friday's close on {K} of {N}. n = {N}, house bots only.**
- Table: stock · trades (house bots) · forecast miss · Friday-close miss · settle tx.
- Footer: Rule fixed 22 Dec, before the weekend. Data: Pyth Network.

**Video, shot 11:**
- Caption: **Settled on Pyth's signed 9:30 price · closer than Friday's close on {K} of {N} · n = {N}, house bots**
- Voice-over: "This morning, every market settled on Pyth's signed opening price. Nobody picks the result. The forecast was closer than Friday's close on {K} of {N}. That is a small sample, and we show it anyway."

---

## Version B: the forecast missed

**README, paragraph under the scorecard:**
> Graded in public: on weekend 2 the forecast was closer to Monday's open than Friday's close on **{K} of {N}** markets, so this weekend Friday's close did better. n = {N} with trades, all from our house bots (`wb-alice`, `wb-bob`, `wb-carol`), which follow the Sunday perp; weekend 1's 3 rows are priors. We fixed the rule before the weekend and publish the result as it came.

**SUBMISSION, Working product bullet:**
> **Weekend 2 settled and was graded in public** (Mon 28 Dec, Pyth's 09:30:00.000 open, checked on chain). Friday's close beat the forecast on {N − K} of {N} markets; we publish it because the rule was fixed in advance. Trades came only from our house bots. Settles: [TSLA](https://stellar.expert/explorer/testnet/tx/{T_TX}), [QQQ](https://stellar.expert/explorer/testnet/tx/{Q_TX}), [VOO](https://stellar.expert/explorer/testnet/tx/{V_TX}).

**Deck, graded slide:**
- Headline: **Graded in public, every Monday.**
- Sub-head: **This weekend Friday's close won: forecast missed by {avg F}% vs {avg C}%. That's why we grade it.**
- Table and footer as in version A.

**Video, shot 11:**
- Caption: **Settled on Pyth's signed 9:30 price · Friday's close won this weekend · n = {N}, house bots**
- Voice-over: "This morning, every market settled on Pyth's signed opening price. Nobody picks the result. This weekend, Friday's close was closer. We fixed the rule first, so we show it."

---

## Version C: weekend 2 did not run

**README, replace the three weekend-2 rows with:**

```markdown
| 2 (24–28 Dec, v3) | TSLA, QQQ, VOO | – | not run | not run | {REASON} |
```

**README, paragraph under the scorecard:**
> Weekend 2 did not run: {REASON}. The settle path is proven by weekend 1's three live settles and by the v3 real-Pyth [`settle`](https://stellar.expert/explorer/testnet/tx/5e8b861d58caeea7088433514319c9e090267961cbff2cd809b47e621bd3ac60) and [`settle_late`](https://stellar.expert/explorer/testnet/tx/927d82f6f7b56381273c11433b7fa1113a5a69b587494bbc63584386bdd9ba37); the guard's weekend path by its tests and the attack demo. n stays 3, all priors. We say so rather than show a partial grade.

**SUBMISSION, Working product bullet:**
> **Weekend 2 did not run** ({REASON}). Weekend 1 settled all three markets on Pyth's signed open, and v3 settled both a fresh and a stale open through Pyth's real verifier. Any open market voids after 72 h with refunds, as designed.

**Deck, graded slide:**
- Headline: **Graded in public, every Monday.**
- Sub-head: **Weekend 2 did not run: {REASON}. Weekend 1 settled 3 of 3 on Pyth.**
- Table: weekend 1 rows (labelled "prior, no trades") and one row "Weekend 2: not run".

**Video, shot 11:**
- Caption: **Weekend 2 did not run: {REASON} · weekend 1 settled 3 of 3 on Pyth**
- Voice-over: "Weekend two did not run, because {REASON}. Here is weekend one's settle, on Pyth's signed opening price."

---

## Checklist before pasting
- Every settle tx returns `"successful": true` on Horizon.
- n is shown next to every result; weekend 1 is labelled as priors.
- Every mention of trades says house bots.
- No "accuracy %", no "first", no "users".
- Pyth credited wherever the open or Friday's close appears.
