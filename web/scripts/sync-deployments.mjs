// Copies ../deployments/testnet.json to public/deployments.json when the keeper wrote it
// there instead of directly into web/public. Never overwrites a newer public copy.
import { existsSync, statSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../../deployments/testnet.json', import.meta.url));
const dst = fileURLToPath(new URL('../public/deployments.json', import.meta.url));

if (existsSync(src) && (!existsSync(dst) || statSync(src).mtimeMs > statSync(dst).mtimeMs)) {
  copyFileSync(src, dst);
  console.log('[sync-deployments] copied deployments/testnet.json -> web/public/deployments.json');
} else if (!existsSync(dst)) {
  console.log('[sync-deployments] no deployments yet: the app will run in mock mode');
}
