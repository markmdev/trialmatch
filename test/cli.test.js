import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../trial-node/cli.mjs", import.meta.url));
const RECORD = fileURLToPath(new URL("../data/frozen/NCT06908304.json", import.meta.url));

const BASE = [CLI, "NCT06908304", "--record", RECORD, "--today", "2026-12-02"];
const trialNode = (out, ...extra) => spawnSync(process.execPath, [...BASE, "--out", out, "--caller", "http://127.0.0.1:8090", ...extra], { encoding: "utf8" });
const withoutCaller = (out) => spawnSync(process.execPath, [...BASE, "--out", out], { encoding: "utf8" });

function published(out) {
  const json = (path) => JSON.parse(readFileSync(join(out, path), "utf8"));
  const manifest = json("public/agent-manifest.json");
  const records = json("public/offers/records.json");
  return { action: manifest.request_contract.action, bridge: Boolean(manifest.actions), records: records.trials[0].requests, memo: records.memo[0].text, home: /requests (enabled|disabled)/.exec(readFileSync(join(out, "public/index.html"), "utf8"))[1], lookup: readFileSync(join(out, "public/index.html"), "utf8").includes("Receipt lookup") };
}

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "trial-node-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function withSentinel(t) {
  const out = workspace(t);
  const sentinel = join(out, "notes.txt");
  writeFileSync(sentinel, "keep me");
  return { out, sentinel };
}

test("trial-node writes a center bundle from a frozen record into a new folder", (t) => {
  const out = join(workspace(t), "thio");
  const run = trialNode(out);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).nct, "NCT06908304");
  assert.ok(existsSync(join(out, "public/agent-manifest.json")));
  assert.ok(existsSync(join(out, "public/rules/NCT06908304.json")));
});

test("trial-node refuses a nonempty output folder and leaves unrelated files alone", (t) => {
  const { out, sentinel } = withSentinel(t);
  const run = trialNode(out);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /not empty/);
  assert.match(run.stderr, /--force/);
  assert.equal(readFileSync(sentinel, "utf8"), "keep me");
  assert.equal(existsSync(join(out, "public")), false);
});

test("trial-node --force writes its own files and keeps unrelated files in the folder", (t) => {
  const { out, sentinel } = withSentinel(t);
  const run = trialNode(out, "--force");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(sentinel, "utf8"), "keep me");
  assert.ok(existsSync(join(out, "public/agent-manifest.json")));
});

test("a recruiting study generated without --caller says requests are disabled everywhere it says anything", (t) => {
  const out = join(workspace(t), "no-caller");
  const run = withoutCaller(out);
  assert.equal(run.status, 0, run.stderr);
  const printed = JSON.parse(run.stdout);
  assert.equal(printed.registry_status, "RECRUITING");
  const said = published(out);
  assert.deepEqual({ action: said.action, bridge: said.bridge, lookup: said.lookup }, { action: null, bridge: false, lookup: false });
  assert.deepEqual({ stdout: printed.requests, records: said.records, home: said.home }, { stdout: "disabled", records: "disabled", home: "disabled" });
  assert.doesNotMatch(said.memo, /takes pre-screen requests here/);
  assert.match(said.memo, /no pre-screen requests/);
});

test("the same study generated with --caller says requests are enabled everywhere, and publishes the request action", (t) => {
  const out = join(workspace(t), "with-caller");
  const run = trialNode(out);
  assert.equal(run.status, 0, run.stderr);
  const said = published(out);
  assert.deepEqual({ action: said.action, bridge: said.bridge, lookup: said.lookup }, { action: "request_prescreen_slot", bridge: true, lookup: true });
  assert.deepEqual({ stdout: JSON.parse(run.stdout).requests, records: said.records, home: said.home }, { stdout: "enabled", records: "enabled", home: "enabled" });
  assert.match(said.memo, /takes pre-screen requests here/);
});
