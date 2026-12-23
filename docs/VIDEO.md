# Demo video (2:30): final script

**Format.** The video is a screen recording of the live app, stellar.expert and a few animated cards. The voice is the builder's own, recorded one sentence at a time. Large captions are burned into the picture. Every caption makes sense with the sound off.
- **Plan B:** captions and quiet music only, with no voice.
- **Recording:** every shot except shot 11 was recorded on 23 Dec at 1920×1080, from a clean headless browser (no profile, bookmarks or accounts) and the live site.
- **Shot 11** is recorded after the Monday 28 Dec settle. Its wording is in [MONDAY.md](MONDAY.md).

**Rules for the words.**
- At most 245 spoken words; sentences of 12 words or fewer.
- Numbers are said rounded and shown exactly.
- "Testnet" and "test money" are said and shown.
- The Pyth credit is on screen wherever a Pyth price is.
- Weekend-2 trades are always "house bots".
- No betting words in voice or captions.

Every hash on screen is in [TESTNET_LOG.md](TESTNET_LOG.md).

**Word count:** 211 words before shot 11. With shot 11 the total is 243 (version A), 240 (B) or about 228 (C).

## Shots

[CAPS] = the burned-in caption; a bold number shows larger and in yellow. **VO** = voice-over, said exactly. Timings are for the silent cut. With the voice, each shot stretches to fit its lines, and the total stays under 2:45.

| # | Time | On screen (exact) | Caption | VO |
|---|---|---|---|---|
| 1 | 0:00–0:10 | **Cold open.** Animated card (dark): "Weekend Guard · Stellar testnet", tag "23 Dec 2026 · $100 test stock · test USDC". The orange forecast line jumps from $100 to $120 ("Forecast pushed to $120 (+20%)"). The blue guard line steps $103.00 → $106.09 → $109.27, 5 minutes apart, under a dashed +10% band. A red ⊗ shows "$112.55 refused · past ±10%: the guard serves nothing". | Faked **+20%** → lenders saw **+9%**, then nothing | 01 "We paid three thousand test dollars to fake a stock's weekend price." 02 "Lenders saw nine percent. Then nothing." |
| 2 | 0:10–0:24 | Card: "Stocks close on Friday. Their tokens don't." Mon–Fri blocks, Sat–Sun "Closed", a 24/7 bar for tokenized stocks, then "Friday 4 pm → Monday 9:30 am: 65 hours with no exchange price". At about 6 s it cross-fades to a big orange "−3.5%": "A Nasdaq-100 perp, one weekend sell-off. Traders liquidated." Source line: The Defiant. | Stocks close Friday 4 pm · tokens trade all weekend → One weekend sell-off: a Nasdaq-100 perp **−3.5%** · traders liquidated | 03 "Stocks close on Friday. Their tokens trade all weekend." 04 "One sell-off moved a Nasdaq perp three and a half percent." |
| 3 | 0:24–0:32 | Card: "Stellar lending pools can't read a weekend stock price." Rows appear one at a time (Chainlink, Pyth, RedStone, Reflector), then the Weekend Bell row lights up. Columns: weekend stock prices / Can a Blend pool read it? Sources are listed in the footer. | No Stellar oracle gives lending pools a weekend stock price | 05 "And Stellar lending pools can't read any weekend stock price." |
| 4 | 0:32–0:44 | Card: "A market that becomes a price feed." Three boxes light up in turn with arrows: **Market** makes the price (forecast, range, cost to move) → **Weekend Guard** protects lenders (5-minute average, ≤3% per 5 min, never past ±10%) → **Lender** reads it (one standard call). An orange bar: "Monday, 9:30 am ET: the bell grades it", with "Data: Pyth Network". | A market makes the price · a guard protects lenders · Monday's bell grades it | 06 "In Weekend Bell, a market makes the price." 07 "A guard protects lenders." 08 "And Monday's opening bell grades it." |
| 5 | 0:44–0:56 | Live site home: the lender hero and last weekend's table with Pyth badges. Scroll to the practice Tesla card. Click **Higher**; the ticket shows how far $10 moves the forecast. Click **Buy $10 (fees covered)**. The wait for account set-up is cut. The card then shows the position and "You moved the forecast". This is a real practice trade from a fresh test wallet. | Practice 24/7 · free test money · fees covered → One tap moves the forecast | 09 "Anyone can try it, with free test money." 10 "One tap moves the forecast." |
| 6 | 0:56–1:06 | **For developers**: the price cards ("Reference and opening prices from Pyth Network"), then a scroll to **Read it**, which is boxed: the contract, `lastprice(Asset)`, the Stellar CLI and the Rust snippet. | One call: **lastprice** · the price format Blend reads (SEP-40) | 11 "That forecast is a price feed." 12 "Any Stellar contract reads it with one call." |
| 7 | 1:06–1:28 | `#/fake`: click +5%, then +20%; the staircase chart draws. Cut to stellar.expert (closure run at the live 300 s spacing), each page with our label: push tx [`579e6ef6…`](https://stellar.expert/explorer/testnet/tx/579e6ef6a829f98f5eb0f06f44a955cceeaecb64403d9526e7585eb6b8dd4e26) "forecast $100 → $120 · 3,074.97 test USDC held"; raw lender [`308000c8…`](https://stellar.expert/explorer/testnet/tx/308000c8aa65e84465c362cab486eadc12de3db8904710bb517000b9f2b8e6a7) "lends 900 USDC"; guarded lender [`2bfb3824…`](https://stellar.expert/explorer/testnet/tx/2bfb382485b4199d92e8987596ae6aa5422ced70f3b06b398b1a663fff543b9c) "819.55 USDC in all"; refused [`b44f0d71…`](https://stellar.expert/explorer/testnet/tx/b44f0d715e79b0b55b2872ee9d1bb766848b61ed048092da914464995515f23d) "$112.55 past ±10% → Diverged". | Push the forecast **+20%** · capital held: **$3,075** → Raw lender lends **$900** · guarded lender at most **$819.55** → Guard: $103.00 → $106.09 → $109.27 → **refused** at $112.55 | 13 "On testnet, we pushed the forecast up twenty percent." 14 "A normal lender believed it, and lent too much." 15 "Our guard moves three percent at a time." 16 "Past ten percent, it refuses." |
| 8 | 1:28–1:40 | Terminal card: an excerpt of the real `npm run demo:attack:atomic` output, including the "SYNTHETIC ORACLE: not Pyth data" banner. It ends on "guard v2 stored $103.00 / guard v2.1 stored $100.00 / net cost 11.6755 USDC / RESULT: v2 took the flash push, v2.1 ignored it." Cut to stellar.expert [`75016f52…`](https://stellar.expert/explorer/testnet/tx/75016f52687be074703e916a828378c96159fdd731e019cb333d1a937a4514df) with the label "One transaction: buy +6%, refresh both guards, sell back". | Buy, read, sell in **one transaction** · cost: 11.68 USDC in fees → Old guard (v2): **$103.00** · live guard (v2.1): **$100.00** | 17 "What about a push inside one transaction?" 18 "The live guard reads a five-minute average." 19 "It did not move at all." |
| 9 | 1:40–1:54 | stellar.expert, Blend pool [`CDSZ2MMA…3HTZ`](https://stellar.expert/explorer/testnet/contract/CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ), labelled "Blend's own Wasm · oracle: Weekend Guard v2.1". Then the borrow [`ef6016ac…`](https://stellar.expert/explorer/testnet/tx/ef6016ace9fb0f40cd07ae20e01bd2d908e8e11f980794ce32a9a295dc419caa), with three labels: "1 wbTSLA × $392.11 × 0.50 × 0.95 = $186.25 · source: Pyth Network", "✓ 186 USDC passes" and "✕ 187 USDC refused (#1205, in simulation)". | A real Blend v2 pool · Blend's own code · our guard as its oracle → **$186** yes, **$187** no | 20 "This is a real Blend pool on testnet." 21 "It runs Blend's own code, with our guard as oracle." 22 "It lent up to its limit, and refused one dollar more." |
| 10 | 1:54–2:06 | `#/lab`: "318 past stock-weekends". In Attack 2, click +10%, then +50%; the bars animate, and "$123,543 vs $0" is boxed. The page footer says it is a replay of Hyperliquid perps and public daily data. | 318 past stock-weekends · fake **+50%** push → Lost per $1M: **$123,543** raw vs **$0** guard rules (perp stand-in) | 23 "We replayed three hundred eighteen past stock weekends." 24 "On a fake fifty percent push, lenders lost twelve percent." 25 "Through the guard's rules, nothing." |
| 11 | 2:06–2:20 | **Recorded Mon 28 Dec after 14:30 UTC.** stellar.expert: the TSLA weekend-2 settle tx, labelled "Settled on Pyth's signed 9:30:00 open, verified on chain · Data: Pyth Network". Then the site's Track record, boxed, with n. Use the version below that matches the result. | See below | See below |
| 12 | 2:20–2:30 | End card: logo, "Weekend Bell", "The weekend oracle for tokenized stocks on Stellar", "Price it all weekend. Prove it on Monday.", the live URL, the GitHub URL, a QR code to `#/fake`, "Stellar testnet · test money", "Data: Pyth Network". | Price it all weekend. Prove it on Monday. · Testnet, test money | 26 "Weekend Bell. Price it all weekend, prove it on Monday." 27 "Try to fake it yourself." |

## Shot 11: three versions (pick by the numbers, per [MONDAY.md](MONDAY.md))

Placeholders are as in MONDAY.md: `{K}` is the markets where the forecast was closer, `{N}` the settled markets, `{REASON}` why weekend 2 did not run. All trades on weekend 2 were made by our house bots (`wb-alice`, `wb-bob`, `wb-carol`), and the captions say so.

| Version | When | Caption | VO |
|---|---|---|---|
| **A** | The forecast was closer on 2 or 3 of 3 | Settled on Pyth's signed 9:30 price · data: Pyth Network → Closer than Friday's close on **{K} of {N}** · n = {N}, house bots only | m1 "This morning, every market settled on Pyth's signed opening price." m2 "Nobody picks the result." m3 "The forecast was closer than Friday's close on {K} of {N}." m4 "A small sample, and we show it." |
| **B** | Closer on 0 or 1 of 3 | Settled on Pyth's signed 9:30 price · data: Pyth Network → Friday's close was closer this weekend · n = {N}, house bots only | m1 "This morning, every market settled on Pyth's signed opening price." m2 "Nobody picks the result." m3 "This weekend, Friday's close was closer." m4 "We fixed the rule first, so we show it." |
| **C** | No weekend-2 settle by Mon 16:00 UTC | Weekend 2 did not run: {REASON} → Weekend 1 settled **3 of 3** on Pyth's signed open · data: Pyth Network | m1 "Weekend two did not run, because {REASON}." m2 "Here is weekend one's settle, on Pyth's signed opening price." On screen: weekend 1's TSLA settle [`bf60afd0…`](https://stellar.expert/explorer/testnet/tx/bf60afd00694e794d20ce96d3a4c0f66881e7f9c533b778692262c76938b33b8), then the Track record (this clip is already recorded). |

Version A's last line is shorter than MONDAY.md's ("That is a small sample, and we show it anyway"), to stay under 245 words. The meaning is the same.

## Production

- **Voice:** one sentence per file (`01` … `27`, then `m1` … `m4`), recorded on a phone or PC in a quiet room, about 15 cm from the mic. The build trims silence and evens out the loudness. Each shot stretches to fit the voice, so never rush; the screen clips are sped up at most 1.4×, never the voice.
- **Captions:** Inter Bold, white on a dark box at the bottom, at most 2 lines, with numbers larger and in yellow. A `.srt` of the spoken lines goes to YouTube.
- **Build:** the video workspace (clips, scenes, script, build command) lives outside the repo. Video files are never committed.
- **Upload:** YouTube, **Unlisted**. Title: "Weekend Bell: a weekend stock price lenders can't cheaply fake (Stellar Hacks: Full Orbit)". Check that it plays in a logged-out window, then fill TODO-VIDEO in the README and SUBMISSION.

## Checks before upload

- Under 2:45. "Testnet" and "test money" are said and shown.
- The Pyth credit is visible on shots 4, 5, 6, 9, 11 and 12, and wherever a Pyth price appears.
- The terminal excerpt keeps its "SYNTHETIC ORACLE: not Pyth data" line. Shots 1 and 7 say "$100 test stock".
- Weekend-2 numbers are read as they are, good or bad, always with n and "house bots".
- No secrets, personal paths, emails or browser profile details on screen.
