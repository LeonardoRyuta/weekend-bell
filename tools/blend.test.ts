// tools/blend.ts: the guard error names match contracts/weekend-guard/src/errors.rs; reserve configs and the
// precomputed backstop address are well formed. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { ROOT } from "../keeper/src/config.ts";
import { GUARD_ERRORS, contractAddress, reserveConfig } from "./blend.ts";

test("GUARD_ERRORS matches the guard's error enum", () => {
  const src = readFileSync(join(ROOT, "contracts", "weekend-guard", "src", "errors.rs"), "utf8");
  const want = Object.fromEntries([...src.matchAll(/^\s*(\w+) = (\d+),/gm)].map((m) => [Number(m[2]), m[1]]));
  assert.ok(Object.keys(want).length >= 16);
  assert.deepEqual(GUARD_ERRORS, want);
});

test("contractAddress is deterministic per deployer and salt", () => {
  const g = Keypair.random().publicKey(), s1 = Buffer.alloc(32, 1), s2 = Buffer.alloc(32, 2);
  const a = contractAddress(g, s1);
  assert.ok(StrKey.isValidContract(a));
  assert.equal(contractAddress(g, s1), a);
  assert.notEqual(contractAddress(g, s2), a);
});

test("reserveConfig carries the given factors and cap, keys sorted", () => {
  const m = scValToNative(reserveConfig(0, 5_000_000, 7_000_000, 100n)) as Record<string, unknown>;
  assert.deepEqual(Object.keys(m), Object.keys(m).sort());
  assert.equal(m.c_factor, 5_000_000);
  assert.equal(m.l_factor, 7_000_000);
  assert.equal(m.supply_cap, 100n);
  assert.equal(m.enabled, true);
});
