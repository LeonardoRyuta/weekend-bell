// The contracts' errors.rs files are the one source of truth for error codes. These tests fail when a
// Rust variant is added, renumbered or renamed and the keeper or web tables were not updated with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../src/config.ts";
import { CONTRACT_ERRORS } from "../src/soroban.ts";
import { GUARD_ERRORS } from "../src/commands/live.ts";

/** `pub enum Error { Name = n, ... }` in a contract's errors.rs, as { n: "Name" }. */
function rustErrors(rel: string): Record<number, string> {
  const src = readFileSync(join(ROOT, rel), "utf8");
  const body = /pub enum Error \{([\s\S]*?)\n\}/.exec(src)?.[1];
  assert.ok(body, `no Error enum in ${rel}`);
  const out: Record<number, string> = {};
  for (const [, name, n] of body.matchAll(/^\s*([A-Z]\w*)\s*=\s*(\d+),/gm)) out[Number(n)] = name;
  return out;
}

const BELL = rustErrors("contracts/weekend-bell/src/errors.rs");
const GUARD = rustErrors("contracts/weekend-guard/src/errors.rs");

test("errors.rs parses: codes are 1..n with no gaps", () => {
  for (const t of [BELL, GUARD]) {
    const codes = Object.keys(t).map(Number);
    assert.ok(codes.length > 10);
    assert.deepEqual(codes, codes.map((_, i) => i + 1));
  }
});

test("keeper weekend_bell table (soroban.ts) equals contracts/weekend-bell/src/errors.rs", () => {
  assert.deepEqual(CONTRACT_ERRORS, BELL);
});

test("keeper weekend_guard table (commands/live.ts) equals contracts/weekend-guard/src/errors.rs", () => {
  assert.deepEqual(GUARD_ERRORS, GUARD);
});

test("every code the web app explains (web/src/status/errors.ts) is a real weekend_bell error", () => {
  const src = readFileSync(join(ROOT, "web", "src", "status", "errors.ts"), "utf8");
  const table = /const BY_CODE[^{]*\{([\s\S]*?)\n\};/.exec(src)?.[1];
  assert.ok(table, "no BY_CODE table in web/src/status/errors.ts");
  const codes = [...table.matchAll(/^\s*(\d+):/gm)].map((m) => Number(m[1]));
  assert.ok(codes.length > 5);
  for (const c of codes) assert.ok(BELL[c], `web explains code ${c}, which weekend_bell does not have`);
  // the codes a trader can hit on buy/sell/claim/refund must all have a plain sentence
  for (const name of ["NotFound", "TradingClosed", "Slippage", "NothingToClaim", "InsufficientPosition", "Insolvent", "NotVoided"]) {
    const code = Number(Object.entries(BELL).find(([, n]) => n === name)?.[0]);
    assert.ok(codes.includes(code), `web has no sentence for ${name} (#${code})`);
  }
});
