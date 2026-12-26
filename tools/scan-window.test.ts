// tools/scan-window.ts: the Christmas-weekend closure window, ages and the stock-symbol match. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ageHours, insideClosure, looksLikeStock, toSeconds } from "./scan-window.ts";

const s = (iso: string) => Date.parse(iso) / 1000;

test("insideClosure covers Thu 24 Dec 18:00 UTC up to Mon 28 Dec 14:30 UTC", () => {
  assert.equal(insideClosure(s("2026-12-24T17:59:59Z")), false);
  assert.equal(insideClosure(s("2026-12-24T18:00:00Z")), true);
  assert.equal(insideClosure(s("2026-12-25T12:00:00Z")), true);
  assert.equal(insideClosure(s("2026-12-28T14:29:59Z")), true);
  assert.equal(insideClosure(s("2026-12-28T14:30:00Z")), false);
});

test("ageHours and toSeconds", () => {
  assert.equal(ageHours(s("2026-12-26T00:00:00Z"), Date.parse("2026-12-26T12:30:00Z")), 12.5);
  assert.equal(toSeconds(1_767_000_000_000), 1_767_000_000);
  assert.equal(toSeconds(1_767_000_000), 1_767_000_000);
});

test("looksLikeStock matches tickers and tokenized forms, not crypto", () => {
  for (const y of ["TSLA", "SPXU", "QQQ/USD", "TSLAx", "NVDAon", "bTSLA", "JQQQ"]) assert.ok(looksLikeStock(y), y);
  for (const n of ["BTC", "XLM", "EUR", "DIA", "USDC", "SPYDER"]) assert.ok(!looksLikeStock(n), n);
});
