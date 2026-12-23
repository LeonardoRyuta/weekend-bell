// forecast:log (read-only, no keys): append the forecast points of the live deployment and the practice sandbox
// to web/public/forecast-log.json. The Pages build runs it after carrying the deployed file forward.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ROOT, readDeployments } from "../config.ts";
import { FORECAST_FILE, ForecastLog, readForecastLog, recordForecast, unionLogs, writeForecastLog } from "../forecast.ts";
import { errMsg } from "../soroban.ts";
import { WeekendBell } from "../wb.ts";

/** forecast:log [--merge <other copy>...] [--file <path>] [--only testnet|sandbox] */
export async function cmdForecastLog(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    merge: { type: "string", multiple: true }, file: { type: "string" }, only: { type: "string" },
  } });
  const file = values.file ?? FORECAST_FILE;
  // other copies of the log (e.g. the Actions cache next to the deployed file): keep the union of their points
  let log: ForecastLog = readForecastLog(file);
  for (const f of values.merge ?? []) {
    if (existsSync(f)) { log = unionLogs(log, readForecastLog(f)); console.log(`merged ${f}`); }
  }
  writeForecastLog(log, file);
  let failed = 0;
  if (values.only !== "sandbox") {
    try { await recordForecast("testnet", new WeekendBell(readDeployments().contractId), { file }); }
    catch (e) { failed++; console.error(`forecast log (testnet): ${errMsg(e)}`); }
  }
  const sbx = join(ROOT, "deployments", "sandbox.json");
  if (values.only !== "testnet" && existsSync(sbx)) {
    const id = (JSON.parse(readFileSync(sbx, "utf8")) as { contractId: string }).contractId;
    try { await recordForecast("sandbox", new WeekendBell(id), { file, window: 48 }); }
    catch (e) { failed++; console.error(`forecast log (sandbox): ${errMsg(e)}`); }
  }
  if (failed) process.exitCode = 1;
}
