# Mainnet oracle scan: stock prices while US markets are shut

On Sat 26 Dec 2026 at 14:45 UTC (ledger 66200967) we asked the price oracles on Stellar mainnet for stock and ETF prices. US markets were shut: the last regular session ended at Thu 24 Dec 18:00 UTC (13:00 ET early close), Fri 25 Dec was a holiday, and the next open is Mon 28 Dec 14:30 UTC. "Inside the closure" below means a timestamp in that window.

The scan is read-only: Soroban RPC `simulateTransaction` from an unfunded dummy account, with no keys and no transactions. Rerun it with `npm run scan:mainnet` (set `SCAN_RPC_URL` to use another mainnet RPC; the default is `https://mainnet.sorobanrpc.com`). Raw rows: [mainnet-scan.json](mainnet-scan.json).

| Oracle | Contract | What we asked | Stock or ETF listed? | Price | Timestamp (UTC) | Age at scan | Inside the closure |
|---|---|---|---|---|---|---|---|
| Reflector, Stellar DEX | `CALI2BYU…PLE6M` | `assets()` (52), `lastprice` | No | – | – | – | – |
| | | control: XLM (native) | – | 0.115883 | 26 Dec 14:40:00 | 0.1 h | yes |
| Reflector, CEX & DEX | `CAFJZQWS…34DLN` | `assets()` (16), `lastprice` | No | – | – | – | – |
| | | control: BTC | – | 49,371.36 | 26 Dec 14:40:00 | 0.1 h | yes |
| Reflector, fiat FX | `CBKGPWGK…MCJZC` | `assets()` (24), `lastprice` | No | – | – | – | – |
| | | control: EUR | – | 1.070132 | 26 Dec 14:40:00 | 0.1 h | yes |
| RedStone SEP-40 | `CBMGLKUQ…4WYRF` | `assets()` (23), `lastprice` | No | – | – | – | – |
| | | control: XLM (native) | – | 0.115883 | 26 Dec 14:37:00 | 0.1 h | yes |
| RedStone multi-feed adapter | `CA526Y2N…DXUSG` | `read_price_data_for_feed("SPXU")` | **Yes: SPXU** (ProShares) | 35.833768 | 25 Dec 18:00:18 | 20.7 h | yes, but the value is Thursday's (below) |
| | | `read_price_data_for_feed("TSLA")` | No (`Error(Context, InvalidAction)`) | – | – | – | – |
| | | control: BTC | – | 49,326.38 | 26 Dec 14:20:36 | 0.4 h | yes |
| Band Protocol | `CCQXWMZV…BGG5M` | `get_reference_data` TSLA, AAPL, NVDA, SPY, QQQ vs USD | No (`NoRefDataError` for each) | – | – | – | – |
| | | control: XLM/USD | – | 0.116176 | 26 Dec 14:09:27 | 0.6 h | yes |
| Chainlink | `CDQBHEUG…S32ZLZ` | Chainlink's published Stellar feed list (10 feeds), `latest_round` | No | – | – | – | – |
| | | control: BTC/USD | – | 49,264.16 | 26 Dec 10:53:29 | 3.9 h | yes |

**SPXU in detail.** The adapter's `read_price_history("SPXU", 10)` shows prints every few minutes up to Thu 24 Dec 18:00:16 UTC (35.83376842), then one print at Fri 25 Dec 18:00:18 with exactly the same value. So the timestamp is fresh by about a day, but the price is Thursday's close, re-stamped. RedStone's manifest gives SPXU a 24 h heartbeat and a 0.1% deviation trigger, which fits.

**Not scanned.** DIA: Stellar's oracle page lists no DIA mainnet contract, only testnet. Pyth: left out on purpose (its terms do not let us commit its data). Four of the Reflector DEX instance's assets are token contracts that answer no `symbol()`, so they are listed by address in the JSON; we did not identify them.

**Contract ids and where we checked them.**
- Reflector: `CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M` (Stellar DEX), `CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN` (CEX & DEX, in the [reflector-contract README](https://github.com/reflector-network/reflector-contract)), `CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC` (fiat). All three are on [Stellar's oracle providers page](https://developers.stellar.org/docs/data/oracles/oracle-providers); the first two also appear in [reflector-shared](https://github.com/reflector-network/reflector-shared) tests.
- RedStone: `CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF` (SEP-40) and `CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG` (adapter), from RedStone's [stellar-connector deployments](https://github.com/redstone-finance/redstone-oracles-monorepo/tree/main/packages/stellar-connector/deployments/stellarMultiFeed) and its `stellarMultiFeed.json` relayer manifest (feed list), and Stellar's oracle page.
- Band: `CCQXWMZVM3KRTXTUPTN53YHL272QGKF32L7XEDNZ2S6OSUFK3NFBGG5M`, from Stellar's oracle page and StellarExpert's [public directory](https://github.com/stellar-expert/public-directory) ("Band Oracle", bandprotocol.com). We found no Band-hosted page naming it.
- Chainlink: `CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ`, from [Chainlink's Stellar guide](https://docs.chain.link/data-feeds/stellar); feed ids from Chainlink's [feeds-stellar-mainnet.json](https://docs.chain.link/files/json/feeds-stellar-mainnet.json).
- Function names and types come from each contract's on-chain spec. RPC from [Stellar's RPC providers list](https://developers.stellar.org/docs/data/apis/rpc/providers).

**Credits.** Data: Reflector, RedStone, Band Protocol, Chainlink, read from Stellar mainnet through sorobanrpc.com.

**What this shows.** Every oracle answered, and every crypto or FX control was fresh: minutes to a few hours old, inside the closure. For stocks, six of the seven contracts list none. Band and RedStone's adapter have no TSLA, and Band no AAPL, NVDA, SPY or QQQ either. The one stock-type price we found is RedStone's SPXU, a ProShares ETF. Its timestamp was 20.7 h old and fell inside the closure, but its value was unchanged since Thursday's 18:00 UTC close. So on this weekend, no oracle we read on Stellar mainnet gave a weekend price for a stock: a contract could get a crypto price that moved this morning, or SPXU's Thursday close with a newer timestamp. This is one scan at one moment. It does not cover oracles we did not find, and it says nothing about prices off Stellar.
