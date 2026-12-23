// Pyth key fallback: PYTH_API_KEY first, PYTH_API_KEY_2 on 401/402/403. Fake fetch, no network, no real keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pythPost, resetPythKeyPreference } from "../src/pyth.ts";
import { pythKeyState } from "../src/guard.ts";
import { hasPythKey, pythKeys } from "../src/config.ts";

/** A fetch that answers by bearer token: `answers[token]` is the HTTP status. Records the tokens it saw. */
function fakeFetch(answers: Record<string, number>) {
  const seen: string[] = [];
  const f = (async (_url: string | URL | Request, init?: RequestInit) => {
    const auth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
    const tok = auth.replace(/^Bearer /, "");
    seen.push(tok);
    const status = answers[tok] ?? 500;
    return new Response(status === 200 ? JSON.stringify({ leEcdsa: { data: "00" } }) : "no", { status });
  }) as typeof fetch;
  return { f, seen };
}

function withKeys(k1: string | undefined, k2: string | undefined, fn: () => Promise<void>) {
  return async () => {
    const old = [process.env.PYTH_API_KEY, process.env.PYTH_API_KEY_2];
    if (k1 === undefined) delete process.env.PYTH_API_KEY; else process.env.PYTH_API_KEY = k1;
    if (k2 === undefined) delete process.env.PYTH_API_KEY_2; else process.env.PYTH_API_KEY_2 = k2;
    resetPythKeyPreference();
    try { await fn(); } finally {
      if (old[0] === undefined) delete process.env.PYTH_API_KEY; else process.env.PYTH_API_KEY = old[0];
      if (old[1] === undefined) delete process.env.PYTH_API_KEY_2; else process.env.PYTH_API_KEY_2 = old[1];
      resetPythKeyPreference();
    }
  };
}

test("pythKeys: key 1, then key 2; blanks and duplicates dropped", withKeys(" one ", "two", async () => {
  assert.deepEqual(pythKeys(), ["one", "two"]);
  process.env.PYTH_API_KEY_2 = "one";
  assert.deepEqual(pythKeys(), ["one"]);
  process.env.PYTH_API_KEY = "";
  process.env.PYTH_API_KEY_2 = "two";
  assert.deepEqual(pythKeys(), ["two"]);
  assert.equal(hasPythKey(), true);
}));

test("a rejected key 1 falls back to key 2, which is then tried first", withKeys("k1", "k2", async () => {
  const { f, seen } = fakeFetch({ k1: 401, k2: 200 });
  assert.equal((await pythPost("/v1/latest_price", {}, f)).status, 200);
  assert.deepEqual(seen, ["k1", "k2"]);
  assert.equal((await pythPost("/v1/latest_price", {}, f)).status, 200);
  assert.deepEqual(seen, ["k1", "k2", "k2"]);
}));

test("402 and 403 also count as rejected; other errors are not retried with key 2", withKeys("k1", "k2", async () => {
  for (const s of [402, 403]) {
    resetPythKeyPreference();
    const { f, seen } = fakeFetch({ k1: s, k2: 200 });
    assert.equal((await pythPost("/x", {}, f)).status, 200);
    assert.deepEqual(seen, ["k1", "k2"]);
  }
  resetPythKeyPreference();
  const { f, seen } = fakeFetch({ k1: 503, k2: 200 });
  assert.equal((await pythPost("/x", {}, f)).status, 503);
  assert.deepEqual(seen, ["k1"]);
}));

test("both keys rejected: the last rejection comes back; no key: a clear error", withKeys("k1", "k2", async () => {
  const { f, seen } = fakeFetch({ k1: 401, k2: 403 });
  assert.equal((await pythPost("/x", {}, f)).status, 403);
  assert.deepEqual(seen, ["k1", "k2"]);
  delete process.env.PYTH_API_KEY;
  delete process.env.PYTH_API_KEY_2;
  await assert.rejects(pythPost("/x", {}, f), /PYTH_API_KEY is not set/);
}));

test("pythKeyState: ok via key 2, false only when every key is rejected, null without keys; never the key", withKeys("secret-1", "secret-2", async () => {
  let s = await pythKeyState(1435, fakeFetch({ "secret-1": 401, "secret-2": 200 }).f);
  assert.equal(s.ok, true);
  assert.match(s.detail, /key 2 of 2/);
  resetPythKeyPreference();
  s = await pythKeyState(1435, fakeFetch({ "secret-1": 401, "secret-2": 401 }).f);
  assert.equal(s.ok, false);
  assert.match(s.detail, /all 2 keys rejected \(HTTP 401\)/);
  assert.doesNotMatch(s.detail, /secret/);
  delete process.env.PYTH_API_KEY;
  delete process.env.PYTH_API_KEY_2;
  assert.equal((await pythKeyState(1435, fakeFetch({}).f)).ok, null);
}));
