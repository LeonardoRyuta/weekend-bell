// End-to-end test of the web client against Stellar testnet.
// Drives the SAME StellarClient the app uses, with a throwaway Keypair signer instead of Freighter.
//
//   npm run e2e                       (public/deployments.json)
//   E2E_DEPLOYMENT=demo npm run e2e   (public/deployments.demo.json, written by the keeper's `npm run demo`)
//   E2E_FIXTURE=TSLA_2026-12-14 npm run e2e
//   E2E_MARKET=<id> npm run e2e       (reuse an Open replay market instead of asking the keeper for one)
//
// Needs the keeper set up (cd ../keeper && npm install, Stellar CLI identities) for the test USDC
// faucet and for creating the replay market. Logs tx hashes to ../docs/TESTNET_LOG.md.

import { Keypair } from '@stellar/stellar-sdk';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StellarClient, friendbot } from '../src/lib/contract';
import { KeypairSigner } from '../src/lib/signer';
import { planDrawTrade, maxCostFor, minReturnFor } from '../src/lib/draw';
import { bucketForGap, gapBps, normalise } from '../src/lib/lmsr';
import type { Deployments, Market } from '../src/lib/types';

const root = fileURLToPath(new URL('../../', import.meta.url));
const keeperDir = `${root}keeper`;
const demoFile = `${root}web/public/deployments.demo.json`;
const webFile = `${root}web/public/deployments.json`;
const logFile = `${root}docs/TESTNET_LOG.md`;

const fixtureName = process.env.E2E_FIXTURE ?? 'QQQ_2026-12-14';
const closeMinutes = process.env.E2E_MINUTES ?? '3';
const usdc = (x: bigint) => (Number(x) / 1e7).toFixed(7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const steps: [string, string][] = [];
function record(step: string, hash: string) {
  steps.push([step, hash]);
  console.log(`  ${step}: ${hash}`);
}
function assertEq(actual: bigint, expected: bigint, what: string) {
  if (actual !== expected) throw new Error(`ASSERT ${what}: expected ${expected} (${usdc(expected)}), got ${actual} (${usdc(actual)})`);
  console.log(`  ok: ${what} = ${usdc(actual)}`);
}
function assert(cond: unknown, what: string) {
  if (!cond) throw new Error(`ASSERT ${what}`);
  console.log(`  ok: ${what}`);
}

function keeper(args: string[], env: NodeJS.ProcessEnv): string {
  const r = spawnSync('npm', ['run', ...args], { cwd: keeperDir, env: { ...process.env, ...env }, encoding: 'utf8', shell: true });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status !== 0) throw new Error(`keeper ${args.join(' ')} failed:\n${out}`);
  return out;
}

async function main() {
  const usingDemo = process.env.E2E_DEPLOYMENT === 'demo';
  if (usingDemo && !existsSync(demoFile)) throw new Error('E2E_DEPLOYMENT=demo but web/public/deployments.demo.json is missing');
  const depFile = usingDemo ? demoFile : webFile;
  const dep = JSON.parse(readFileSync(depFile, 'utf8')) as Deployments;
  const keeperEnv: NodeJS.ProcessEnv = usingDemo ? { WB_DEPLOYMENTS_FILE: demoFile } : {};
  console.log(`deployment: ${depFile}\ncontract ${dep.contractId}, token ${dep.token.contractId}`);

  const fixture = JSON.parse(readFileSync(`${root}fixtures/pyth/${fixtureName}.json`, 'utf8'));

  // 1. A fresh wallet, funded by friendbot.
  const kp = Keypair.random();
  const user = kp.publicKey();
  const client = new StellarClient(dep, new KeypairSigner(kp));
  console.log(`\n1. wallet ${user}`);
  await friendbot(user);
  assert((await client.connect()) === user, 'signer address matches');

  // 2. Trustline, signed by the client's own changeTrust path.
  console.log('2. trustline');
  assert(!(await client.hasTrustline(user)), 'no trustline yet');
  record('changeTrust USDC', (await client.addTrustline(user)).hash);
  assert(await client.hasTrustline(user), 'trustline exists');
  assertEq((await client.balance(user))!, 0n, 'balance after trustline');

  // 3. Test USDC: the faucet contract through the client (drip, signed by the wallet) when
  //    deployed, otherwise the keeper faucet (needs the admin identity).
  const funding = dep.faucet ? 1_000n : 200n;
  if (client.faucet && dep.faucet) {
    console.log('3. faucet contract drip');
    record('faucet drip', (await client.faucet(user)).hash);
  } else {
    console.log('3. faucet 200 USDC via keeper');
    const fout = keeper(['faucet', '--', user, '--amount', '200'], keeperEnv);
    const fhash = /[0-9a-f]{64}/.exec(fout)?.[0];
    if (fhash) record('keeper faucet 200 USDC', fhash);
  }
  let balance = (await client.balance(user))!;
  assertEq(balance, funding * 10_000_000n, 'balance after faucet');

  // 4. A replay market that settles on the archived signed open.
  console.log(`4. market for ${fixtureName}`);
  let id: number;
  if (process.env.E2E_MARKET) {
    id = Number(process.env.E2E_MARKET);
  } else {
    const out = keeper(['replay', '--', fixtureName, '--minutes', closeMinutes, '--no-bots', '--no-settle'], keeperEnv);
    const m = /created market (\d+) tx ([0-9a-f]{64})/.exec(out);
    if (!m) throw new Error(`could not parse keeper replay output:\n${out}`);
    id = Number(m[1]);
    record(`keeper create_market #${id}`, m[2]);
  }
  let snap = await client.getMarket(id);
  const market: Market = snap.market;
  assert(market.status === 'Open' && Number(market.close_ts) * 1000 > Date.now() + 30_000, `market ${id} is open for at least 30 s`);
  assert(BigInt(fixture.meta.open_ts_us) === market.open_ts_us, 'fixture open timestamp matches the market');
  if (market.replay !== undefined) assert(market.replay === true, 'contract flags the market as a replay (v2)');
  const oracle = await client.oracle(market.symbol);
  if (market.replay) assert(oracle.decimals === 7, `oracle decimals() = 7; lastprice ${oracle.price === null ? 'None (replays never feed it)' : oracle.price}`);
  const expected = bucketForGap(Number(gapBps(BigInt(fixture.meta.open_price), market.ref_price)), market.edges_bps);

  // 5. Buy from a drawing. Test-only hindsight: the drawing leans on the bucket the archived
  //    open will land in, so the claim path pays something.
  console.log('5. buy from a drawing');
  const belief = normalise(snap.odds.map((p, i) => (i === expected ? p * 4 : Math.abs(i - expected) === 1 ? p * 2 : p)));
  const plan = planDrawTrade(market, belief, 20);
  assert(plan.shares.some((s) => s > 0n), 'drawing produced a trade');
  const quote = await client.quoteBuy(id, plan.shares);
  assert(quote <= 20n * 10_000_000n + 10_000_000n, `quote ${usdc(quote)} fits the 20 USDC budget`);
  const bought = await client.buy(user, id, plan.shares, maxCostFor(quote));
  record(`buy (drawing) quote ${usdc(quote)}`, bought.hash);
  const paid = BigInt(bought.value!);
  assert(paid <= maxCostFor(quote), `paid ${usdc(paid)} <= max_cost ${usdc(maxCostFor(quote))}`);
  assertEq((await client.balance(user))!, balance - paid, 'balance after buy');
  balance -= paid;
  let pos = await client.position(id, user);
  pos.forEach((p, i) => assertEq(p, plan.shares[i], `position[${i}] after buy`));

  // 6. Sell half of the largest holding.
  console.log('6. sell part');
  const big = pos.reduce((best, p, i) => (p > pos[best] ? i : best), 0);
  const sellVec = pos.map((p, i) => (i === big ? p / 2n : 0n));
  const sq = await client.quoteSell(id, sellVec);
  const sold = await client.sell(user, id, sellVec, minReturnFor(sq));
  record(`sell half of bucket ${big} quote ${usdc(sq)}`, sold.hash);
  const got = BigInt(sold.value!);
  assert(got >= minReturnFor(sq), `received ${usdc(got)} >= min_return ${usdc(minReturnFor(sq))}`);
  assert(got < paid, 'selling part returns less than the buy cost');
  assertEq((await client.balance(user))!, balance + got, 'balance after sell');
  balance += got;
  const before = pos;
  pos = await client.position(id, user);
  assertEq(pos[big], before[big] - sellVec[big], `position[${big}] after sell`);

  // 7. Wait for the trading cutoff, then settle with the archived signed open (real Pyth verifier).
  console.log('7. wait for close, then settle');
  while (Date.now() / 1000 < Number(market.close_ts) + 8) {
    process.stdout.write(`  ${Math.ceil(Number(market.close_ts) + 8 - Date.now() / 1000)} s to close   \r`);
    await sleep(5_000);
  }
  let settled = false;
  for (let attempt = 0; attempt < 6 && !settled; attempt++) {
    try {
      const st = await client.settle(user, id, fixture.open.payload_hex);
      record(`settle #${id} with signed 09:30:00.000 open`, st.hash);
      settled = true;
    } catch (e) {
      const msg = (e as Error).message;
      if (/already settled/i.test(msg)) {
        console.log('  (already settled by someone else)');
        settled = true;
      } else if (/Too early/i.test(msg)) {
        await sleep(5_000);
      } else throw e;
    }
  }
  snap = await client.getMarket(id);
  assert(snap.market.status === 'Settled', 'market settled');
  assert(snap.market.winning === expected, `winning bucket ${snap.market.winning} == expected ${expected}`);
  assert(snap.market.open_price === BigInt(fixture.meta.open_price), `verified open price ${Number(snap.market.open_price) * 10 ** snap.market.exponent} matches the archived message`);

  // 8. Claim.
  console.log('8. claim');
  const win = pos[expected];
  assert(win > 0n, `holding ${usdc(win)} winning shares`);
  const claimed = await client.claim(user, id);
  record(`claim ${usdc(win)}`, claimed.hash);
  assertEq(BigInt(claimed.value!), win, 'claim paid position[winning]');
  assertEq((await client.balance(user))!, balance + win, 'balance after claim');
  assertEq((await client.position(id, user))[expected], 0n, 'winning position cleared');

  const settleHash = await client.settleTxHash(id);
  assert(settleHash, `settle tx found from events: ${settleHash}`);

  // 9. Log.
  const net = balance + win - funding * 10_000_000n;
  const lines = [
    '',
    `## web client e2e (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`,
    `\`cd web && npm run e2e\`${usingDemo ? ' (E2E_DEPLOYMENT=demo)' : ''}: the web app's StellarClient with a throwaway Keypair signer, contract \`${dep.contractId}\`${usingDemo ? ' (demo deployment)' : ''}, market ${id} (${fixtureName}), wallet \`${user}\`.`,
    `All balance and position assertions passed. Winning bucket ${expected}; net result for the test wallet ${usdc(net)} USDC (hindsight drawing, test only).`,
    '',
    '| Step | tx |',
    '|---|---|',
    ...steps.map(([s, h]) => `| ${s} | \`${h}\` |`),
    '',
  ];
  appendFileSync(logFile, lines.join('\n'));
  console.log(`\nPASS. Logged ${steps.length} transactions to docs/TESTNET_LOG.md`);
}

main().catch((e) => {
  console.error(`\nFAIL: ${(e as Error).message}`);
  process.exit(1);
});
