// `npm run judge`: check every headline claim against public Stellar testnet data, in one command.
// Read-only: no keys, nothing signed or sent. Node 22, after `npm ci`.
//
//   npm run judge                 code and TTL checks (`npm run verify`), then every claim's transactions
//   npm run judge -- --tests      also run the contract, keeper and web test suites and print their counts
//   npm run judge -- --snapshot   re-capture return values and events from Soroban RPC (maintainers; read-only)
//
// The claims live in web/src/lib/proofs.ts, shared with the site's #/verify page. How a transaction is
// checked (Horizon envelope + result, events matched to the result hash): web/src/lib/proofsChain.ts.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROOFS, allProofTxs, evidenceTxs, judgeProof, tally, txLink, type Judged } from "../web/src/lib/proofs.ts";
import { captureEvidence, loadFacts, proofState, type Evidence } from "../web/src/lib/proofsChain.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCE = join(ROOT, "deployments/proofs-evidence.json");
const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);

function cell(s: string, w: number) {
  return s.length > w ? `${s.slice(0, w - 1)}…` : s.padEnd(w);
}

function table(rows: Judged[]): string {
  const mark = (v: Judged["verdict"]) => (v === "ok" ? "ok" : v === "fail" ? "FAIL" : "n/a");
  const out: string[] = [];
  const W = { n: 3, claim: 50, tx: 10, exp: 38, chain: 56 };
  out.push(`${cell("#", W.n)} ${cell("claim", W.claim)} ${cell("tx", W.tx)} ${cell("expected", W.exp)} ${cell("on chain", W.chain)} ok`);
  let group = "";
  rows.forEach((r, i) => {
    if (r.proof.group !== group) {
      group = r.proof.group;
      out.push(`\n${group}`);
    }
    const tx = r.proof.txs[0] ? `${r.proof.txs[0].slice(0, 8)}…` : r.proof.state ? "(state)" : "-";
    out.push(`${cell(String(i + 1), W.n)} ${cell(r.proof.claim, W.claim)} ${cell(tx, W.tx)} ${cell(r.proof.expected, W.exp)} ${cell(r.onChain, W.chain)} ${mark(r.verdict)}`);
  });
  return out.join("\n");
}

function sh(cmd: string, cwd = ROOT) {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

async function snapshot() {
  const hashes = evidenceTxs();
  const old: Evidence = existsSync(EVIDENCE) ? JSON.parse(readFileSync(EVIDENCE, "utf8")) : { txs: {} };
  const { txs, missing } = await captureEvidence(hashes.filter((h) => !old.txs[h] || flag("force")));
  const ev: Evidence = {
    note: "Return values and contract events of the proof transactions, captured from Soroban RPC (which keeps 7 days). npm run judge checks each entry against the success hash in the transaction's result on Horizon. Settle and grade transactions are left out: their events carry Pyth prices, which this repo does not store.",
    capturedAt: new Date().toISOString().slice(0, 10),
    txs: Object.fromEntries(hashes.filter((h) => txs[h] ?? old.txs[h]).map((h) => [h, txs[h] ?? old.txs[h]])),
  };
  writeFileSync(EVIDENCE, `${JSON.stringify(ev, null, 1)}\n`);
  console.log(`wrote ${Object.keys(ev.txs).length} of ${hashes.length} transactions to deployments/proofs-evidence.json`);
  if (missing.length) console.log(`not captured (outside RPC's window, or hash mismatch): ${missing.join(", ")}`);
}

function tests(): boolean {
  console.log("\nTest suites (--tests)");
  const rows: [string, string, boolean][] = [];
  const count = (out: string, re: RegExp) => [...out.matchAll(re)].reduce((s, m) => s + Number(m[1]), 0);

  const k = sh("npm test -w keeper");
  rows.push(["keeper (node:test)", `${count(k.out, /^# pass (\d+)/gm)} passed, ${count(k.out, /^# fail (\d+)/gm)} failed`, k.status === 0]);

  if (!existsSync(join(ROOT, "web/node_modules"))) sh("npm ci --no-audit --no-fund", join(ROOT, "web"));
  const w = sh("npx vitest run", join(ROOT, "web"));
  const wm = /Tests\s+(?:(\d+) failed \| )?(\d+) passed/.exec(w.out.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), ""));
  rows.push(["web (vitest)", wm ? `${wm[2]} passed, ${wm[1] ?? 0} failed` : "no summary", w.status === 0]);

  if (sh("cargo --version").status === 0) {
    // Windows without the MSVC build tools links with the GNU toolchain (as `npm run check` notes).
    if (process.platform === "win32" && !process.env.RUSTUP_TOOLCHAIN && sh("rustup toolchain list").out.includes("stable-x86_64-pc-windows-gnu")) {
      process.env.RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-gnu";
    }
    const c = sh("cargo test --lib", join(ROOT, "contracts"));
    const why = c.status ? `: ${(c.out.match(/^error.*$/m)?.[0] ?? "see cargo test --lib in contracts/").slice(0, 70)}` : "";
    rows.push(["contracts (cargo test --lib)", `${count(c.out, /test result: \w+\. (\d+) passed/g)} passed, ${count(c.out, /(\d+) failed;/g)} failed${why}`, c.status === 0]);
  } else rows.push(["contracts (cargo test --lib)", "skipped: no Rust toolchain (rustup)", true]);

  for (const [n, r, ok] of rows) console.log(`  ${n.padEnd(30)} ${r.padEnd(40)} ${ok ? "ok" : "FAIL"}`);
  return rows.every(([, , ok]) => ok);
}

async function main() {
  if (flag("snapshot")) return snapshot();
  const t0 = Date.now();
  let failed = 0;

  console.log("Weekend Bell: checking the README's claims against Stellar testnet (read-only, no keys)\n");
  console.log("1. Code, TTLs and balances (npm run verify)");
  const v = sh("npm run --silent verify");
  const lines = v.out.split("\n");
  for (const l of lines) if (/^(FAIL|WARN)\s/.test(l)) console.log(`   ${l.trimEnd()}`);
  const summary = lines.find((l) => /checks: \d+ ok/.test(l));
  console.log(`   ${summary?.trim() ?? "verify printed no summary"}${v.status ? "  FAIL" : ""}`);
  if (flag("verbose")) console.log(v.out);
  if (v.status) failed++;

  console.log("\n2. Every claim's transactions (Horizon), events matched to each result's hash");
  const evidence: Evidence = JSON.parse(readFileSync(EVIDENCE, "utf8"));
  const facts = await loadFacts(allProofTxs(), evidence);
  const rows: Judged[] = [];
  for (const p of PROOFS) {
    const { values, error } = await proofState(p);
    rows.push(judgeProof(p, facts, values, error));
  }
  console.log(table(rows));
  const t = tally(rows);
  console.log(`\n${t.ok} ok, ${t.fail} failed, ${t.offChain} not on chain (shown only in a simulation; see the note)`);
  for (const r of rows.filter((x) => x.verdict === "not on chain")) console.log(`  n/a ${r.proof.claim}: ${r.proof.notOnChain}`);
  if (t.fail) failed++;

  console.log("\nTransactions");
  rows.forEach((r, i) => r.proof.txs.forEach((h) => console.log(`  #${i + 1} ${txLink(h)}`)));

  if (flag("tests") && !tests()) failed++;

  console.log(`\n${failed ? "SOME CHECKS FAILED" : "all checks passed"} (${((Date.now() - t0) / 1000).toFixed(0)} s). Return values and events: ${evidence.capturedAt ? `snapshot of ${evidence.capturedAt}` : "snapshot"}, each matched to its transaction's result hash on Horizon.`);
  process.exitCode = failed ? 1 : 0;
}

// Exit when done: keep-alive sockets to Horizon and RPC would otherwise hold the process open for a while.
main()
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
