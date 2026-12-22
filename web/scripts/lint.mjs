// Runs ESLint from web/lint (its own TypeScript 6 for typescript-eslint), installing it on first use.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const eslint = 'lint/node_modules/eslint/bin/eslint.js';
if (!existsSync(eslint)) {
  const npm = spawnSync('npm', ['ci', '--prefix', 'lint', '--no-audit', '--no-fund'], { stdio: 'inherit', shell: true });
  if (npm.status) process.exit(npm.status);
}
const r = spawnSync(process.execPath, [eslint, '.', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
