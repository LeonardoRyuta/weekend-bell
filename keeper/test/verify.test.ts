// npm run verify: the pure verdicts (hashes, TTLs, live status). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TTL_FAIL_DAYS, TTL_WARN_DAYS, codeCheck, statusCheck, ttlCheck } from "../src/commands/verify.ts";
import { LIVE_B, depositFor } from "../src/commands/weekend.ts";

const A = "a".repeat(64), B = "b".repeat(64);

test("code: on chain must equal dist, its .sha256 file and every recorded hash", () => {
  const dist = { file: "x.wasm", sha: A, recorded: A };
  assert.deepEqual(codeCheck("c", A, dist, [["f", A]]).map((c) => c.level), ["ok"]);
  assert.deepEqual(codeCheck("c", B, dist).map((c) => c.level), ["FAIL"]);
  assert.deepEqual(codeCheck("c", A, { ...dist, recorded: B }).map((c) => c.level), ["FAIL", "ok"]);
  const wrongField = codeCheck("guard", A, dist, [["guard.wasmHash", B]]);
  assert.equal(wrongField.at(-1)!.level, "FAIL");
  assert.match(wrongField.at(-1)!.detail, /guard.wasmHash/);
  assert.equal(codeCheck("c", undefined)[0].level, "FAIL");
  assert.equal(codeCheck("v2", A, undefined, [["previous.wasmHash", A.toUpperCase()]])[0].level, "ok");
});

test("ttl: fail under 14 days, warn under 30, missing entry fails", () => {
  const perDay = 17_280;
  assert.equal(ttlCheck("x", 0, (TTL_FAIL_DAYS - 1) * perDay).level, "FAIL");
  assert.equal(ttlCheck("x", 0, (TTL_WARN_DAYS - 1) * perDay).level, "WARN");
  assert.equal(ttlCheck("x", 100, 100 + 59 * perDay).level, "ok");
  assert.equal(ttlCheck("x", 0, undefined).level, "FAIL");
});

test("live status: stale heartbeat or a rejected key fail", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const fresh = { heartbeat: "2026-12-25T11:50:00Z", keyOk: true, phase: "trading" as const };
  assert.deepEqual(statusCheck(fresh, now).map((c) => c.level), ["ok", "ok"]);
  assert.equal(statusCheck({ ...fresh, heartbeat: "2026-12-25T09:00:00Z" }, now)[0].level, "FAIL");
  assert.equal(statusCheck({ ...fresh, keyOk: false }, now)[1].level, "FAIL");
  assert.equal(statusCheck({ ...fresh, keyOk: null }, now)[1].level, "WARN");
  assert.equal(statusCheck(undefined, now)[0].level, "FAIL");
  assert.equal(statusCheck({ ...fresh, lastError: "settle #4: boom" }, now).at(-1)!.level, "WARN");
});

test("weekend 2 depth: b = 300 deposits 3x weekend 1's 460.52 per market", () => {
  assert.equal(depositFor(100).toFixed(2), "460.52");
  assert.equal(depositFor(300).toFixed(2), "1381.55");
  if (!process.env.WB_LIVE_B) assert.equal(LIVE_B, 300);
});
