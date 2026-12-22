// RPC retry classification and the fee-bump threshold. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ContractCallError, FEE_BUMP_ABOVE, isTransient, withRetry } from "../src/soroban.ts";

test("transient RPC failures are retried, contract errors are not", () => {
  assert.equal(isTransient(new ContractCallError("sendTransaction TRY_AGAIN_LATER")), true);
  assert.equal(isTransient(new Error("fetch failed")), true);
  assert.equal(isTransient(new Error("Request failed with status code 503")), true);
  assert.equal(isTransient(new Error("connect ETIMEDOUT 1.2.3.4:443")), true);
  assert.equal(isTransient(new ContractCallError("contract error #11 TooEarly", 11)), false);
  assert.equal(isTransient(new ContractCallError("sendTransaction ERROR: AAAA")), false);
});

test("withRetry retries transient failures, then gives up; non-transient errors throw at once", async () => {
  let n = 0;
  const v = await withRetry(async () => { if (++n < 3) throw new Error("fetch failed"); return 7; }, "t", 3);
  assert.equal(v, 7);
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(withRetry(async () => { m++; throw new ContractCallError("contract error #2", 2); }, "t", 5));
  assert.equal(m, 1);
});

test("fee bump kicks in below the uint32 fee cap (429.5 XLM)", () => {
  assert.ok(FEE_BUMP_ABOVE < 4_294_967_295n);
});
