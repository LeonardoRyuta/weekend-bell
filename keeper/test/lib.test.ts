import { test } from "node:test";
import assert from "node:assert/strict";
import { currentWeekend, referenceUs, openUs, scheduleFromRefDate, fmtUs, liveTimeProblems } from "../src/time.ts";
import { decodeSigned, loadFixture, fixtureIndex } from "../src/pyth.ts";
import { priorFromGaps } from "../src/prior.ts";

test("reference / open timestamps", () => {
  // Fri 18 Dec 2026 15:59:59.800 ET = 20:59:59.800 UTC
  assert.equal(referenceUs("2026-12-18"), BigInt(Date.parse("2026-12-18T20:59:59.800Z")) * 1000n);
  // early close Thu 24 Dec 2026 12:59:59.800 ET
  assert.equal(referenceUs("2026-12-24"), BigInt(Date.parse("2026-12-24T17:59:59.800Z")) * 1000n);
  // Mon 14 Dec 2026 09:30 ET = 1797258600000000 µs (SPEC example)
  assert.equal(openUs("2026-12-14"), 1797258600000000n);
  // summer (EDT)
  assert.equal(openUs("2026-07-13"), BigInt(Date.parse("2026-07-13T13:30:00Z")) * 1000n);
});

test("weekend schedules", () => {
  const s = scheduleFromRefDate("2026-12-18");
  assert.equal(s.openDate, "2026-12-21");
  assert.equal(s.closeTs, BigInt(Date.parse("2026-12-20T23:00:00Z") / 1000));
  const x = scheduleFromRefDate("2026-12-24"); // Christmas gap
  assert.equal(x.openDate, "2026-12-28");
  assert.equal(x.refTsUs, referenceUs("2026-12-24"));
  // Fri 18 Dec after the close -> that weekend
  const c = currentWeekend(Date.parse("2026-12-18T21:00:05Z"));
  assert.equal(c.refDate, "2026-12-18");
  // Fri 18 Dec before the close -> previous day's close
  assert.equal(currentWeekend(Date.parse("2026-12-18T20:00:00Z")).refDate, "2026-12-17");
  // Saturday
  assert.equal(currentWeekend(Date.parse("2026-12-19T12:00:00Z")).refDate, "2026-12-18");
  console.log(fmtUs(s.refTsUs), "->", fmtUs(s.openTsUs));
});

test("decode fixture payload", () => {
  const f = loadFixture("TSLA_2026-01-05");
  const { payload } = decodeSigned(Buffer.from(f.open.payload_hex, "hex"));
  assert.equal(payload.timestampUs, BigInt(f.meta.open_ts_us));
  assert.equal(payload.channel, 3);
  assert.equal(payload.feeds[0].feedId, 1435);
  assert.equal(payload.feeds[0].price, BigInt(f.meta.open_price));
  assert.equal(payload.feeds[0].marketSession, 0);
  const pre = decodeSigned(Buffer.from(f.premarket!.payload_hex, "hex")).payload;
  assert.equal(pre.feeds[0].marketSession, 1);
});

test("prior sums to 10000 with floor", () => {
  for (const sym of ["TSLA", "QQQ", "VOO"]) {
    const gaps = fixtureIndex().filter((m) => m.symbol === sym).map((m) => m.gap_bps);
    const { bps, mu, sd } = priorFromGaps(gaps);
    assert.equal(bps.length, 11);
    assert.equal(bps.reduce((a, b) => a + b, 0), 10000);
    assert.ok(bps.every((b) => b >= 95), `${sym} ${bps}`);
    console.log(sym, gaps.length, "gaps, mu", mu.toFixed(1), "sd", sd.toFixed(1), bps.join(","));
  }
});

test("v2 live time rules", () => {
  const now = BigInt(Date.parse("2026-12-18T21:00:05Z") / 1000);
  for (const d of ["2026-12-18", "2026-12-24"]) {
    const s = scheduleFromRefDate(d);
    assert.deepEqual(liveTimeProblems(s.refTsUs, s.openTsUs, s.closeTs, now), [], d);
  }
  // 3-day weekend (MLK 2027): Fri 15 Jan 16:00 -> Tue 19 Jan 09:30 is 3d17.5h, still within 4 days
  const m = scheduleFromRefDate("2027-01-15");
  assert.deepEqual(liveTimeProblems(m.refTsUs, m.openTsUs, m.closeTs, BigInt(Date.parse("2027-01-15T21:01:00Z") / 1000)), []);
  // violations
  const s = scheduleFromRefDate("2026-12-18");
  assert.ok(liveTimeProblems(s.refTsUs, s.openTsUs, s.closeTs + 86_400n, now).includes("close after open"));
  assert.ok(liveTimeProblems(s.refTsUs + 1n, s.openTsUs, s.closeTs, now).includes("timestamps not on the 200 ms grid"));
});
