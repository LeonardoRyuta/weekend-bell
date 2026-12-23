// demo:attack helpers: the expected capped staircase and the demo's market closure. Synthetic numbers only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_CLOSURE_S, cappedSteps, demoClosure } from "../src/commands/attack.ts";

const usd = (x: number) => BigInt(Math.round(x * 1e7));

test("a +20% push moves the guard 3% per step and is refused past the 10% band", () => {
  const s = cappedSteps(usd(100), usd(120));
  assert.deepEqual(s.map((x) => Number(x.price) / 1e7), [103, 106.09, 109.2727, 112.550881]);
  assert.deepEqual(s.map((x) => x.diverged), [false, false, false, true]);
});

test("a push inside one step is served as is; a push down is capped the same way", () => {
  assert.deepEqual(cappedSteps(usd(100), usd(102)), [{ price: usd(102), diverged: false }]);
  const down = cappedSteps(usd(100), usd(80));
  assert.equal(down[0].price, usd(97));
  assert.equal(down.at(-1)!.diverged, true);
  assert.equal(down.length, 4);
});

test("the demo closure covers now, starts before it and fits the guard's 7-day limit", () => {
  const now = 1_798_000_000;
  const c = demoClosure(now);
  assert.ok(c.start < now && now < c.end);
  assert.equal(c.end - now, 7_200);
  assert.ok(c.end - c.start <= MAX_CLOSURE_S);
  assert.throws(() => demoClosure(now, 24 * 7));
});
