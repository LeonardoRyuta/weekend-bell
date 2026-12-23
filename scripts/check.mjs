#!/usr/bin/env node
// `npm run check`: every gate CI runs, in one command, with a summary table at the end.
//
//   npm run check                      keeper, web, contracts and backtest
//   npm run check -- --only keeper,web  a subset (keeper | web | contracts | backtest)
//
// Contracts need a Rust toolchain (`rustup`); on Windows set RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu.
// The contract group is skipped, not failed, when cargo is not installed. Exits 1 if any gate fails.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.indexOf('--only');
const only = arg > 0 ? new Set(process.argv[arg + 1].split(',')) : undefined;

const GATES = [
  ['keeper', 'lint', 'npm run lint -w keeper', '.'],
  ['keeper', 'typecheck', 'npm run typecheck -w keeper', '.'],
  ['keeper', 'test', 'npm test -w keeper', '.'],
  ['keeper', 'tools lint + typecheck', 'npm run lint:tools && npm run typecheck:tools', '.'],
  ['web', 'lint', 'npm run lint', 'web'],
  ['web', 'test', 'npm test', 'web'],
  ['web', 'build (tsc -b, vite)', 'npm run build', 'web'],
  ['contracts', 'fmt', 'cargo fmt --all -- --check', 'contracts'],
  ['contracts', 'clippy', 'cargo clippy --workspace --all-targets -- -D warnings', 'contracts'],
  ['contracts', 'test', 'cargo test --lib', 'contracts'],
  ['backtest', 'replay self-check', 'python backtest/replay.py --check', '.'],
  ['backtest', 'capacity self-check', 'python backtest/capacity.py --check', '.'],
];

const run = (cmd, cwd) => spawnSync(cmd, { cwd: join(ROOT, cwd), stdio: 'inherit', shell: true }).status;
const hasCargo = spawnSync('cargo --version', { shell: true, stdio: 'ignore' }).status === 0;
const hasPython = spawnSync('python --version', { shell: true, stdio: 'ignore' }).status === 0;
const results = [];

for (const [group, name, cmd, cwd] of GATES) {
  if (only && !only.has(group)) continue;
  if (group === 'contracts' && !hasCargo) { results.push([group, name, 'skipped (no cargo)', 0]); continue; }
  if (group === 'backtest' && !hasPython) { results.push([group, name, 'skipped (no python)', 0]); continue; }
  if (group === 'keeper' && !existsSync(join(ROOT, 'node_modules')) && run('npm ci', '.')) process.exit(1);
  if (group === 'web' && !existsSync(join(ROOT, 'web', 'node_modules')) && run('npm ci', 'web')) process.exit(1);
  console.log(`\n=== ${group}: ${name}  (${cmd})`);
  const t0 = Date.now();
  const status = run(cmd, cwd);
  results.push([group, name, status === 0 ? 'ok' : `FAIL (exit ${status})`, (Date.now() - t0) / 1000]);
}

console.log('\n  group      gate                    result               time');
for (const [g, n, r, s] of results) console.log(`  ${g.padEnd(10)} ${n.padEnd(23)} ${r.padEnd(20)} ${s ? `${s.toFixed(0)} s` : ''}`);
const failed = results.filter(([, , r]) => r.startsWith('FAIL'));
console.log(failed.length ? `\n${failed.length} gate(s) failed` : '\nall gates passed');
process.exit(failed.length ? 1 : 0);
