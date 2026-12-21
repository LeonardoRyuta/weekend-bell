// `status`: markets with odds ladder, shares and the weekend mark.
import { parseArgs } from "node:util";
import { readDeployments } from "../config.ts";
import { fmtNy, fmtUs } from "../time.ts";
import { bucketLabels } from "../wb.ts";
import { allMarkets, contract, usdc } from "../util.ts";

export async function cmdStatus(argv: string[]) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { last: { type: "string" } } });
  const d = readDeployments();
  const wb = contract();
  console.log(`contract ${d.contractId}  token ${d.token.contractId}`);
  const from = values.last ? (await wb.marketCount()) - Number(values.last) : 0;
  const ms = positionals.length ? await Promise.all(positionals.map((p) => wb.getMarket(Number(p)))) : await allMarkets(wb, from);
  const now = Math.floor(Date.now() / 1000);
  for (const m of ms) {
    const scale = 10 ** m.exponent;
    const status = m.status === "Open" && now >= Number(m.close_ts) ? "Closed" : m.status;
    console.log(`\n#${m.id} ${m.symbol} [${status}]${m.replay ? " (replay)" : ""} ref $${(Number(m.ref_price) * scale).toFixed(2)} @ ${fmtUs(m.ref_ts_us)}`);
    console.log(`   close ${fmtNy(Number(m.close_ts) * 1000)} | open ${fmtUs(m.open_ts_us)} | b ${usdc(m.b)} fee ${m.fee_bps}bps`);
    console.log(`   collateral ${usdc(m.collateral)} deposit ${usdc(m.deposit)} fees ${usdc(m.fees)}`);
    const odds = await wb.odds(m.id).catch(() => [] as bigint[]);
    bucketLabels(m.edges_bps).forEach((l, i) => console.log(
      `   ${String(i).padStart(2)} ${l.padEnd(14)} ${odds[i] !== undefined ? ((Number(odds[i]) / 1e5).toFixed(2) + "%").padStart(7) : ""}  shares ${usdc(m.shares[i])}${m.status === "Settled" && m.winning === i ? "  <== WIN" : ""}`));
    const io = await wb.impliedOpen(m.id).catch(() => undefined);
    if (io !== undefined) console.log(`   weekend mark (implied open) $${(Number(io) / 1e7).toFixed(2)}`);
    if (m.status === "Settled") console.log(`   open price $${(Number(m.open_price) * scale).toFixed(2)}, winning ${m.winning}`);
  }
}
