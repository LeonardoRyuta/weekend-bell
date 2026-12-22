import { txUrl, contractUrl } from '../lib/format';
import { PythCredit } from '../components/PythCredit';
import { OFFICIAL_PYTH_VERIFIER, oracleKind } from '../lib/oracle';
import { useApp } from '../state';

const ORACLE_TX = '8018b904e7fdb592dec3936f17783952274619fe815791d4e69cd648fcf1421e';
const PYTH_TESTNET = OFFICIAL_PYTH_VERIFIER;

export function AboutPage() {
  const { client } = useApp();
  return (
    <article className="page about prose">
      <header className="page-head">
        <div>
        <h1 className="question">Stocks stop trading on Friday. The news doesn&rsquo;t.</h1>
        <p className="page-dek">
          Weekend Bell is a market for one question: where will a stock open on Monday morning? You trade it over the weekend,
          you pay in full up front, and it settles on the signed opening price at 09:30:00.000 New York time.
        </p>
        </div>
      </header>

      <section className="about-sec">
        <h2>Weekend prices with nothing to anchor them</h2>
        <div className="about-cols">
          <p>
            US exchanges close from Friday 16:00 to Monday 09:30. Crypto venues keep trading stock perpetuals through the
            weekend anyway, on venues such as Hyperliquid, with no real stock price to anchor them.
          </p>
          <p>
            Those weekend prices are thin and often wrong, and they come with leverage. Over the weekend of 20 November the NVDA
            perp was up about <strong>6%</strong> on Friday&rsquo;s close by Sunday; on Monday the stock opened about{' '}
            <strong>33%</strong> higher. Wrong weekend prices liquidate people, and one large seller can set off a cascade.
          </p>
        </div>
        <p>
          We tested 318 market-weekends across 11 stocks and indexes from May to December 2026. The Sunday perp price missed the
          real Monday open by 1.13% on average, and Monday&rsquo;s open moved about 1.5 times as far as the Sunday move.
        </p>
      </section>

      <section className="about-sec">
        <h2>How a market works</h2>
        <ol className="timeline">
          <li>
            <b>Friday 16:00</b>
            <p>A market opens for each stock. Its reference is Pyth&rsquo;s signed price just before the close, checked on-chain.</p>
          </li>
          <li>
            <b>The weekend</b>
            <p>
              You buy shares in ranges of Monday&rsquo;s gap from that price, from &ldquo;below −6%&rdquo; to &ldquo;+6% or
              more&rdquo;. Draw the whole curve you expect, or just pick Up, Flat or Down.
            </p>
          </li>
          <li>
            <b>Sunday 18:00</b>
            <p>Trading stops when stock futures reopen, because from then on the market maker would be quoting stale prices.</p>
          </li>
          <li>
            <b>Monday 09:30:00.000</b>
            <p>Anyone submits Pyth&rsquo;s signed price for that exact moment. The winning range is fixed, and each winning share pays $1.</p>
          </li>
        </ol>
        <p>
          Every share is paid for in full, so there is no margin, no leverage and nothing to liquidate. The most you can lose is
          what you paid. If no valid opening price arrives within 72 hours, the market is voided and everyone gets their money
          back, minus fees.
        </p>
      </section>

      <section className="about-sec">
        <h2>Who takes the other side</h2>
        <div className="about-cols">
          <p>
            The contract itself quotes every trade, using a standard automated market maker (a logarithmic market scoring rule), so you can trade on day one
            with nobody else around. Buying a range raises its price; the prices of all ranges always add up to $1.
          </p>
          <p>
            The market maker&rsquo;s worst case is known before the market opens, and the funder deposits exactly that amount.
            The contract checks after every trade that the pool can pay out whatever range wins.
          </p>
        </div>
        <table className="about-table">
          <caption>Backtest of the market maker with $1,000 of liquidity and the 1% fee, against a skilled trader using Sunday perp prices</caption>
          <tbody>
            <tr>
              <th scope="row">Average result per market</th>
              <td className="fig">+$127</td>
            </tr>
            <tr>
              <th scope="row">Markets where it lost</th>
              <td className="fig">32%</td>
            </tr>
            <tr>
              <th scope="row">Hard cap on loss, never exceeded</th>
              <td className="fig">$4,605</td>
            </tr>
          </tbody>
        </table>
        <p className="muted small">
          Backtest (318 market-weekends, b = $1,000, 1% fee): against a trader using the Sunday perp price, the market maker
          averaged +$127 per market and lost in 32% of markets, never beyond its $4,605 cap. The data is Hyperliquid trade.xyz
          hourly perps and Yahoo daily opens over 29 weekends, dominated by November; treat it as a sanity check, not a forecast.
        </p>
      </section>

      <section className="about-sec">
        <h2>Drawing a prediction</h2>
        <p>
          When you draw a curve, the app reads it as your probabilities p for the 11 ranges and compares them with the
          market&rsquo;s odds m. The trade that moves the market to your view is b × ln(p ÷ m) shares of each range. Ranges where
          you are less confident than the market are left out, so the contract only ever sees a simple buy. The trade is then
          scaled to your budget and priced by the contract before you sign.
        </p>
      </section>

      <section className="about-sec">
        <h2>Why the settlement price can be trusted</h2>
        <p>
          Pyth publishes signed equity prices every 200 milliseconds. For a given stock there is exactly one message stamped
          09:30:00.000 on the 200 ms channel in the regular session. The pre-market message 200 ms earlier is marked
          &ldquo;pre-market&rdquo; and is rejected. The contract checks the signature through Pyth&rsquo;s verifier on Stellar,
          then the timestamp, channel, feed and session. Nobody needs to trust whoever submits it.
        </p>
        {oracleKind(client) === 'synthetic' && (
          <p className="muted">
            Practice rounds use a stand-in verifier with made-up prices. The proof below is for Pyth&rsquo;s verifier, which the
            real-price markets use.
          </p>
        )}
        <div className="proof-block">
          <p>
            Test on Stellar testnet: Pyth&rsquo;s verifier accepted TSLA&rsquo;s signed price for Monday 14 December 2026,
            09:30:00.000 ET, in the transaction below, and anyone can inspect it on chain. Changing a single byte of the message
            made the verifier refuse it.
          </p>
          <ul className="proof">
            <li>
              <a href={txUrl(ORACLE_TX)} target="_blank" rel="noreferrer">
                Verification transaction {ORACLE_TX.slice(0, 10)}… on stellar.expert
              </a>
            </li>
            <li>
              <a href={contractUrl(PYTH_TESTNET)} target="_blank" rel="noreferrer">
                Pyth verifier contract on testnet
              </a>
            </li>
          </ul>
          <PythCredit what="Signed prices" real />
        </div>
      </section>

      <section className="about-sec">
        <h2>The weekend mark</h2>
        <p>
          Each market&rsquo;s odds imply a best guess of Monday&rsquo;s open. The contract publishes it in the SEP-40 oracle
          format, so lending and perp protocols on Stellar could read a live weekend price instead of Friday&rsquo;s stale close.
        </p>
      </section>

      <section className="about-sec">
        <h2>What is real and what is not</h2>
        <ul>
          <li>This runs on Stellar testnet only. The dollars are a test USDC token with no value.</li>
          <li>
            Demo &ldquo;replay&rdquo; markets reuse past weekends. Our settlement bot settles them with the real signed Pyth message for
            that past open, so trading on them happens after the real open is already known. Pyth data is not stored in the
            repo.
          </li>
          <li>
            Pyth&rsquo;s price at 09:30:00.000 is close to, but not the same as, the exchange&rsquo;s official opening auction
            print.
          </li>
          <li>
            Practice rounds start every 30 minutes on made-up prices from a test key, with the same contract code as the
            real-price markets.
          </li>
          <li>Accounts made in the app don&rsquo;t pay network fees: a testnet sponsor (OpenZeppelin Channels) covers them.</li>
          <li>Markets on stock prices raise regulatory questions. This is a hackathon prototype, not an offer to trade.</li>
          <li>
            In the offline demo nothing touches the network and the data is invented: Demo stocks A, B and
            C have made-up prices, traded with the same maths.
          </li>
        </ul>
      </section>
    </article>
  );
}
