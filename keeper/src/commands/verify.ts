// verify (read-only, no keys): is what runs on testnet what this repo says it is?
//   - code: on-chain wasm sha256 == the committed dist/*.wasm == its .sha256 file == the hash recorded in the
//     deployment files, for every contract we deployed;
//   - TTL: instance and code entries (and the SACs) live long enough for judging;
//   - balances: every keeper identity at or above its XLM floor, and enough test USDC for the next open;
//   - marks: the current lastprice of every feed (live and practice), and its age;
//   - the site's live-status.json heartbeat and Pyth key state.
// Exit 1 if any check fails. Addresses come from the deployment files; nothing is signed or submitted.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Asset } from "@stellar/stellar-sdk";
import { Deployments, FEEDS, ROOT, readDeployments } from "../config.ts";
import { classicBalance, errMsg, server, xlmBalance } from "../soroban.ts";
import { codeKey, instanceKey, liveUntil, wasmHashOf } from "../ttl.ts";
import { WeekendBell } from "../wb.ts";
import { WeekendGuard } from "../guard.ts";
import { GuardDeployment } from "./ttl.ts";
import { allMarkets } from "../util.ts";
import { XLM_POLICY } from "./deploy.ts";
import { LiveStatus } from "./live.ts";
import { LIVE_B, depositFor } from "./weekend.ts";

type Level = "ok" | "WARN" | "FAIL";
export interface Check { level: Level; what: string; detail: string }

/** TTL days below which a check warns / fails (judging runs into January). */
export const TTL_WARN_DAYS = 30;
export const TTL_FAIL_DAYS = 14;
const LEDGER_S = 5;

/** Pure: compare the hashes we know for one contract. `recorded` are fields from the deployment files. */
export function codeCheck(name: string, onChain: string | undefined, dist?: { file: string; sha: string; recorded: string }, recorded: [string, string | undefined][] = []): Check[] {
  const out: Check[] = [];
  if (!onChain) return [{ level: "FAIL", what: `code ${name}`, detail: "no wasm on chain (contract missing or archived)" }];
  if (dist) {
    if (dist.sha !== dist.recorded) out.push({ level: "FAIL", what: `code ${name}`, detail: `${dist.file} sha256 ${dist.sha.slice(0, 12)}… != its .sha256 file ${dist.recorded.slice(0, 12)}…` });
    out.push(dist.sha === onChain
      ? { level: "ok", what: `code ${name}`, detail: `on chain == ${dist.file} (${onChain.slice(0, 12)}…)` }
      : { level: "FAIL", what: `code ${name}`, detail: `on chain ${onChain.slice(0, 12)}… != ${dist.file} ${dist.sha.slice(0, 12)}…` });
  } else out.push({ level: "ok", what: `code ${name}`, detail: `on chain ${onChain.slice(0, 12)}… (no committed dist: recorded hash only)` });
  for (const [field, h] of recorded) {
    if (h === undefined) continue;
    if (h.toLowerCase() !== onChain) out.push({ level: "FAIL", what: `code ${name}`, detail: `${field} = ${h.slice(0, 12)}… does not match the code on chain (${onChain.slice(0, 12)}…)` });
  }
  return out;
}

/** Pure: TTL verdict from ledgers left. */
export function ttlCheck(name: string, latest: number, liveUntilLedger: number | undefined): Check {
  if (liveUntilLedger === undefined) return { level: "FAIL", what: `ttl ${name}`, detail: "entry not found (archived?)" };
  const days = ((liveUntilLedger - latest) * LEDGER_S) / 86_400;
  const level: Level = days < TTL_FAIL_DAYS ? "FAIL" : days < TTL_WARN_DAYS ? "WARN" : "ok";
  return { level, what: `ttl ${name}`, detail: `${days.toFixed(1)} days (until ${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)})` };
}

/** Pure: the site's live status, as live:check reads it. */
export function statusCheck(s: Partial<LiveStatus> | undefined, nowMs: number): Check[] {
  if (!s) return [{ level: "FAIL", what: "live-status", detail: "site unreachable or no live-status.json" }];
  const out: Check[] = [];
  const hb = s.heartbeat ? Date.parse(s.heartbeat) : undefined;
  if (hb === undefined) out.push({ level: "WARN", what: "live-status heartbeat", detail: "no heartbeat yet (no live tick has published)" });
  else {
    const min = Math.round((nowMs - hb) / 60_000);
    out.push({ level: min > 100 ? "FAIL" : "ok", what: "live-status heartbeat", detail: `${min} min old (${s.source ?? "?"}), phase ${s.phase ?? "?"}` });
  }
  out.push(s.keyOk === false
    ? { level: "FAIL", what: "pyth key", detail: "the runner reports the key rejected (HTTP 401/402/403)" }
    : { level: s.keyOk ? "ok" : "WARN", what: "pyth key", detail: s.keyOk ? "accepted (as of the last tick)" : "not configured on the runner" });
  if (s.lastError) out.push({ level: "WARN", what: "live-status lastError", detail: `${s.lastError.slice(0, 160)} (${s.lastErrorAt ?? ""})` });
  return out;
}

function distOf(dir: string, file: string) {
  const f = join(ROOT, dir, file);
  if (!existsSync(f)) return undefined;
  const sha = createHash("sha256").update(readFileSync(f)).digest("hex");
  const recorded = existsSync(`${f}.sha256`) ? readFileSync(`${f}.sha256`, "utf8").trim().split(/\s+/)[0] : "";
  return { file: `${dir}/${file}`, sha, recorded };
}

interface GuardFile {
  guard: { contractId: string; wasm?: string; wasmSha256?: string; wasmHash?: string; admin?: string; verifier?: string };
  assets: { code: string; token: string }[];
  lender?: { contractId: string; wasmSha256?: string };
}

export async function cmdVerify(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { url: { type: "string" } } });
  const t: Deployments & { previous?: { contractId: string; wasmHash?: string } } = readDeployments();
  const sbxFile = join(ROOT, "deployments", "sandbox.json");
  const sbx = existsSync(sbxFile) ? (JSON.parse(readFileSync(sbxFile, "utf8")) as Deployments) : undefined;
  const gFile = join(ROOT, "contracts", "weekend-guard", "deployment.testnet.json");
  const g = existsSync(gFile) ? (JSON.parse(readFileSync(gFile, "utf8")) as GuardFile) : undefined;
  const g2File = join(ROOT, "contracts", "weekend-guard", "deployment.v2.testnet.json");
  const g2 = existsSync(g2File) ? (JSON.parse(readFileSync(g2File, "utf8")) as GuardFile & { blend?: { pool?: { contractId: string } } }) : undefined;
  const checks: Check[] = [];
  const add = (c: Check | Check[]) => checks.push(...(Array.isArray(c) ? c : [c]));
  const safe = async (what: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { add({ level: "FAIL", what, detail: (e instanceof Error ? e.message : typeof e === "object" ? JSON.stringify(e) : errMsg(e)).split("\n")[0].slice(0, 200) }); }
  };

  // ---- code
  const bell = distOf("contracts/weekend-bell/dist", "weekend_bell.wasm");
  const contracts: { name: string; id?: string; dist?: ReturnType<typeof distOf>; recorded: [string, string | undefined][] }[] = [
    { name: "weekend_bell v3 (live)", id: t.contractId, dist: bell, recorded: [["deployments/testnet.json wasmHash", t.wasmHash]] },
    { name: "weekend_bell v2 (weekend 1)", id: t.previous?.contractId, recorded: [["deployments/testnet.json previous.wasmHash", t.previous?.wasmHash]] },
    { name: "weekend_bell sandbox (practice)", id: sbx?.contractId, dist: bell, recorded: [["deployments/sandbox.json wasmHash", sbx?.wasmHash]] },
    { name: "weekend_guard", id: g?.guard.contractId, dist: distOf("contracts/weekend-guard/dist", "wb_weekend_guard.wasm"),
      recorded: [["deployment.testnet.json guard.wasmSha256", g?.guard.wasmSha256], ["deployment.testnet.json guard.wasmHash", g?.guard.wasmHash]] },
    { name: "weekend_guard v2 (Blend oracle)", id: g2?.guard.contractId, dist: distOf("contracts/weekend-guard", g2?.guard.wasm ?? "dist/wb_weekend_guard_v2.wasm"),
      recorded: [["deployment.v2.testnet.json guard.wasmSha256", g2?.guard.wasmSha256]] },
    { name: "weekend_lender", id: g?.lender?.contractId, dist: distOf("contracts/weekend-guard/dist", "wb_weekend_lender.wasm"),
      recorded: [["deployment.testnet.json lender.wasmSha256", g?.lender?.wasmSha256]] },
    { name: "faucet", id: t.faucet, dist: distOf("contracts/faucet/dist", "wb_faucet.wasm"), recorded: [] },
    { name: "mock verifier (practice)", id: sbx?.pythVerifier, dist: distOf("contracts/mock-verifier/dist", "wb_mock_verifier.wasm"), recorded: [] },
  ];
  const codeHashes = new Map<string, Buffer>();
  for (const c of contracts.filter((x) => x.id)) {
    await safe(`code ${c.name}`, async () => {
      const h = await wasmHashOf(c.id!);
      if (h) codeHashes.set(c.id!, h);
      add(codeCheck(c.name, h?.toString("hex"), c.dist, c.recorded));
    });
  }

  // ---- TTL (instance + code of every contract above, the Pyth verifier, the SACs)
  await safe("ttl", async () => {
    const latest = (await server.getLatestLedger()).sequence;
    const entries: { name: string; key: ReturnType<typeof instanceKey> }[] = [];
    for (const c of contracts.filter((x) => x.id)) {
      entries.push({ name: `${c.name} instance`, key: instanceKey(c.id!) });
      const h = codeHashes.get(c.id!);
      if (h) entries.push({ name: `${c.name} code`, key: codeKey(h) });
    }
    const sacs: [string, string | undefined][] = [["USDC SAC", t.token.contractId], ["Pyth verifier (real)", t.pythVerifier],
      ...(g?.assets ?? []).map((a): [string, string] => [`${a.code} SAC`, a.token]), ["Blend pool (v2 guard)", g2?.blend?.pool?.contractId]];
    for (const [name, id] of sacs) if (id) entries.push({ name: `${name} instance`, key: instanceKey(id) });
    // one entry per key (v3 and the sandbox share their code); the RPC refuses duplicate keys
    const unique = entries.filter((e, i) => entries.findIndex((x) => x.key.toXDR("base64") === e.key.toXDR("base64")) === i);
    const until = await liveUntil(unique.map((e) => e.key));
    unique.forEach((e, i) => add(ttlCheck(e.name, latest, until[i])));
  });

  // ---- balances (addresses from the deployment files; floors from XLM_POLICY)
  const ids: [string, string | undefined][] = [
    ["wb-admin", t.admin], ["wb-funder", t.funder], ["wb-guard", g?.guard.admin], ["wb-sbx-admin", sbx?.admin],
    ...["alice", "bob", "carol"].map((n): [string, string | undefined] => [`wb-${n}`, t.bots?.find((b) => b.label.includes(`(${n})`))?.address]),
  ];
  for (const [name, addr] of ids) {
    if (!addr) { add({ level: "WARN", what: `xlm ${name}`, detail: "address not recorded in the deployment files" }); continue; }
    await safe(`xlm ${name}`, async () => {
      const bal = await xlmBalance(addr);
      const floor = XLM_POLICY[name]?.min ?? 0;
      add(bal === undefined
        ? { level: "FAIL", what: `xlm ${name}`, detail: `${addr} has no account` }
        : { level: bal >= floor ? "ok" : "FAIL", what: `xlm ${name}`, detail: `${Math.round(bal).toLocaleString("en-US")} XLM (floor ${floor.toLocaleString("en-US")})` });
    });
  }
  const usdc = new Asset(t.token.code, t.token.issuer);
  if (t.funder) await safe("usdc wb-funder", async () => {
    const bal = Number((await classicBalance(t.funder!, usdc)) ?? 0);
    const need = 3 * depositFor(LIVE_B);
    add({ level: bal >= need ? "ok" : "FAIL", what: "usdc wb-funder", detail: `${Math.round(bal).toLocaleString("en-US")} test USDC (next open at b = ${LIVE_B} needs ${need.toFixed(0)} for 3 markets)` });
  });

  // ---- marks: lastprice per feed, live and practice
  const nowS = Math.floor(Date.now() / 1000);
  const marks: [string, string | undefined, string[], number | undefined][] = [
    ["live", t.contractId, Object.keys(FEEDS), undefined],
    ["practice", sbx?.contractId, (sbx?.symbols ?? []).map((s) => s.symbol), 2 * 3600],
  ];
  // a live market that is trading must have a fresh mark (the bots trade every 30 min)
  const tradingLive = new Set<string>();
  await safe("live markets", async () => {
    for (const m of await allMarkets(new WeekendBell(t.contractId))) {
      if (!m.replay && m.status === "Open" && nowS < Number(m.close_ts)) tradingLive.add(m.symbol);
    }
  });
  for (const [label, id, syms, practiceMaxAge] of marks) {
    if (!id) continue;
    const wb = new WeekendBell(id);
    for (const sym of syms) {
      const maxAge = practiceMaxAge ?? (tradingLive.has(sym) ? 90 * 60 : undefined);
      await safe(`lastprice ${label} ${sym}`, async () => {
        const lp = await wb.lastprice(sym);
        if (!lp) { add({ level: maxAge ? "FAIL" : "ok", what: `lastprice ${label} ${sym}`, detail: "none yet" + (maxAge ? "" : " (a live mark exists only while a weekend market trades or after one settled)") }); return; }
        const age = nowS - Number(lp.timestamp);
        add({
          level: maxAge && age > maxAge ? "FAIL" : "ok", what: `lastprice ${label} ${sym}`,
          detail: `${(Number(lp.price) / 1e7).toFixed(2)} at ${new Date(Number(lp.timestamp) * 1000).toISOString()} (${Math.round(age / 60)} min ago)`,
        });
      });
    }
  }

  // ---- guard v2 feeds a Blend pool, which rejects a price older than 24 h (outside the weekend window or a
  //      closure, where it serves weekend-mark snapshots instead)
  if (g2) await safe("guard v2 price age", async () => {
    const gv2 = new WeekendGuard(g2 as unknown as GuardDeployment);
    const win = await gv2.weekendWindow();
    const oldest = await gv2.oldestPythTs();
    const ageH = oldest === undefined ? Infinity : (nowS - Number(oldest)) / 3600;
    const verdicts = (await Promise.all(gv2.tokens.map((a) => gv2.quote(a.token)))).map((q, i) => `${gv2.tokens[i].code} ${q.verdict}`).join(", ");
    add({
      level: win === undefined && ageH > 24 ? "FAIL" : win === undefined && ageH > 20 ? "WARN" : "ok", what: "guard v2 price age",
      detail: `oldest Pyth price ${Number.isFinite(ageH) ? ageH.toFixed(1) + " h" : "none"} old${win !== undefined ? " (inside the weekend window/closure: marks serve)" : " (Blend refuses > 24 h)"}; ${verdicts}`,
    });
  });

  // ---- the site's live status
  const url = values.url ?? process.env.WB_LIVE_STATUS_URL ?? "https://leonardoryuta.github.io/weekend-bell/live-status.json";
  let status: Partial<LiveStatus> | undefined;
  try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) status = (await r.json()) as Partial<LiveStatus>; } catch { /* reported below */ }
  add(statusCheck(status, Date.now()));

  // ---- report
  const w = Math.max(...checks.map((c) => c.what.length));
  for (const c of checks) console.log(`${c.level.padEnd(4)}  ${c.what.padEnd(w)}  ${c.detail}`);
  const fails = checks.filter((c) => c.level === "FAIL").length, warns = checks.filter((c) => c.level === "WARN").length;
  console.log(`\n${checks.length} checks: ${checks.length - fails - warns} ok, ${warns} warning(s), ${fails} failure(s)`);
  if (fails) process.exitCode = 1;
}
