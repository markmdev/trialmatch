import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../trial-node/cli.mjs", import.meta.url));
const RECORD = fileURLToPath(new URL("../data/frozen/NCT06908304.json", import.meta.url));

function trialNode(out, ...extra) {
  return spawnSync(process.execPath, [CLI, "NCT06908304", "--record", RECORD, "--out", out, "--caller", "http://127.0.0.1:8090", "--today", "2026-12-02", ...extra], { encoding: "utf8" });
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
