#!/usr/bin/env node
// Weekend Guard keeper (pull model). No dependencies: Node 22 + Stellar CLI.
//
//   node guard-keeper.mjs pyth            # one Pyth Pro message for every feed -> refresh(update)
//   node guard-keeper.mjs mark            # refresh_mark(token) for every token (weekend only)
//   node guard-keeper.mjs quote           # quote(Stellar(token)) for every token
//   node guard-keeper.mjs loop [seconds]  # pyth or mark every N seconds (default 60)
//
// Env: STELLAR_CLI (default "stellar"), SOURCE (CLI identity, default wb-guard),
//      PYTH_API_KEY (needed for `pyth`; never printed), GUARD_DEPLOYMENT (default
//      ../deployment.testnet.json).
//
// The signed Pyth message is passed straight to the contract and never written to
// disk or printed (Pyth Pro data terms).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dep = JSON.parse(
  readFileSync(process.env.GUARD_DEPLOYMENT ?? join(here, "..", "deployment.testnet.json"), "utf8"),
);
const CLI = process.env.STELLAR_CLI ?? "stellar";
const SOURCE = process.env.SOURCE ?? "wb-guard";
const PYTH_URL = process.env.PYTH_URL ?? "https://pyth-lazer.dourolabs.app";
const PROPERTIES = ["price", "exponent", "publisherCount", "marketSession"];

function invoke(fn, args, { send = true } = {}) {
  const argv = ["contract", "invoke", "--id", dep.guard.contractId, "--network", "testnet",
    "--source", SOURCE, ...(send ? ["--send", "yes"] : ["--send", "no"]), "--", fn, ...args];
  const r = spawnSync(CLI, argv, { encoding: "utf8" });
  const tx = /tx\/([0-9a-f]{64})/.exec(r.stderr ?? "")?.[1];
  const err = (r.stderr ?? "").split("\n").find((l) => /Error\(Contract, #\d+\)|error:/i.test(l));
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), tx, err };
}

async function fetchPyth(feedIds) {
  const key = process.env.PYTH_API_KEY?.trim();
  if (!key) throw new Error("PYTH_API_KEY is not set");
  const r = await fetch(`${PYTH_URL}/v1/latest_price`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      priceFeedIds: feedIds, properties: PROPERTIES, formats: ["leEcdsa"],
      channel: "fixed_rate@200ms", jsonBinaryEncoding: "hex", parsed: false,
    }),
  });
  if (!r.ok) throw new Error(`Pyth HTTP ${r.status}`);
  const j = await r.json();
  if (!j.leEcdsa?.data) throw new Error("Pyth response has no leEcdsa payload");
  return j.leEcdsa.data;
}

async function pyth() {
  const hex = await fetchPyth(dep.assets.map((a) => a.feedId));
  const r = invoke("refresh", ["--update", hex]);
  console.log(r.ok ? `refresh: stored ${r.out} feed(s) tx ${r.tx}` : `refresh failed: ${r.err}`);
  return r;
}

function mark() {
  for (const a of dep.assets) {
    const r = invoke("refresh_mark", ["--token", a.token]);
    console.log(r.ok ? `refresh_mark ${a.code}: ${r.out} tx ${r.tx}` : `refresh_mark ${a.code} failed: ${r.err}`);
  }
}

function quote() {
  for (const a of dep.assets) {
    const r = invoke("quote", ["--asset", JSON.stringify({ Stellar: a.token })], { send: false });
    console.log(`${a.code}: ${r.ok ? r.out : r.err}`);
  }
}

const [cmd = "quote", arg] = process.argv.slice(2);
if (cmd === "pyth") await pyth();
else if (cmd === "mark") mark();
else if (cmd === "quote") quote();
else if (cmd === "loop") {
  const every = Number(arg ?? 60) * 1000;
  for (;;) {
    const w = invoke("weekend_window", [], { send: false });
    const weekend = w.ok && w.out !== "null";
    try {
      // Weekdays (and the DST overlap hours) want Pyth; inside the window, snapshots.
      const r = await pyth();
      if (!r.ok && weekend) mark();
    } catch (e) {
      console.log(`pyth: ${e.message}`);
      if (weekend) mark();
    }
    await new Promise((res) => setTimeout(res, every));
  }
} else {
  console.log("usage: guard-keeper.mjs pyth|mark|quote|loop [seconds]");
  process.exit(1);
}
