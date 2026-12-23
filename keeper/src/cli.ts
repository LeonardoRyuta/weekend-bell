// Weekend Bell keeper CLI. Usage: npm run <command> -- [args]   (commands live in src/commands/)
import { existsSync } from "node:fs";
import { DEMO_KEYS_FILE, cliAvailable, selectDeployment } from "./config.ts";
import { cmdAttack } from "./commands/attack.ts";
import { cmdAttackAtomic } from "./commands/attack-atomic.ts";
import { cmdBots } from "./commands/bots.ts";
import { cmdDemo } from "./commands/demo.ts";
import { cmdForecastLog } from "./commands/forecast.ts";
import { cmdDeploy, cmdFaucet, cmdSetFeeds, cmdTopup } from "./commands/deploy.ts";
import { cmdGuard, cmdLiveCheck, cmdLiveOneshot, cmdLiveStatus, cmdLiveTick } from "./commands/live.ts";
import { cmdReplay } from "./commands/replay.ts";
import { cmdSandboxCycle, cmdSandboxDeploy } from "./commands/sandbox.ts";
import { cmdScoreboard } from "./commands/scoreboard.ts";
import { cmdStatus } from "./commands/status.ts";
import { cmdExtendTtl } from "./commands/ttl.ts";
import { cmdVerify } from "./commands/verify.ts";
import { cmdClaim, cmdFetchPyth, cmdOpenWeekend, cmdSettle, cmdWithdraw } from "./commands/weekend.ts";

const COMMANDS: Record<string, (argv: string[]) => Promise<unknown>> = {
  demo: cmdDemo, "demo:attack": cmdAttack, "demo:attack:atomic": cmdAttackAtomic, deploy: cmdDeploy, "set-feeds": cmdSetFeeds, faucet: cmdFaucet,
  "fetch-pyth": cmdFetchPyth, "open-weekend": cmdOpenWeekend, settle: cmdSettle, claim: cmdClaim, withdraw: cmdWithdraw,
  replay: cmdReplay, bots: cmdBots, status: cmdStatus, scoreboard: cmdScoreboard, "extend-ttl": cmdExtendTtl,
  "sandbox:deploy": cmdSandboxDeploy, "sandbox:cycle": cmdSandboxCycle,
  "live:tick": cmdLiveTick, "live:oneshot": cmdLiveOneshot, "live:status": cmdLiveStatus, "live:check": cmdLiveCheck, guard: cmdGuard, topup: cmdTopup,
  "forecast:log": cmdForecastLog, verify: cmdVerify,
};

const [cmd, ...rest] = process.argv.slice(2);
const depIdx = rest.indexOf("--deployment");
let deployment = process.env.WB_DEPLOYMENT;
if (depIdx >= 0) { deployment = rest[depIdx + 1]; rest.splice(depIdx, 2); }
if (!deployment && cmd === "faucet" && existsSync(DEMO_KEYS_FILE) && !cliAvailable()) {
  console.log("(no Stellar CLI: using the demo deployment and keys from .demo/)");
  deployment = "demo";
}
if (deployment && cmd !== "demo") selectDeployment(deployment);
if (!cmd || !COMMANDS[cmd]) {
  console.log(`commands: ${Object.keys(COMMANDS).join(", ")}`);
  process.exit(cmd ? 1 : 0);
}
COMMANDS[cmd](rest).catch((e: unknown) => {
  console.error(`\nERROR: ${process.env.DEBUG && e instanceof Error ? e.stack : e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
