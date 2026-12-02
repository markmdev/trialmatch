import { test } from "node:test";
import assert from "node:assert/strict";
import { compileRecord, screenSpan } from "../criteria-kit/index.js";
import { frozen, merge, readJson } from "./support.js";

const { cases } = readJson("test/fixtures/a2-cases.json");
const base = readJson("test/fixtures/profile-base.json");

export function runCase(c) {
  const record = frozen(c.nct);
  const ruleset = compileRecord(record);
  const start = record.eligibility.indexOf(c.quote);
  const profile = merge(base, c.patch);
  return screenSpan(ruleset, profile, { start, end: start + c.quote.length }, { anchor: c.anchor, cohort: c.cohort, current_version: c.current_version });
}

for (const c of cases) {
  test(`${c.id} ${c.nct}: ${c.expect}`, () => {
    const { verdict, picked } = runCase(c);
    assert.ok(picked.length, "the quote must land on a criterion");
    assert.equal(verdict, c.expect, `${c.why}\n${picked.map((p) => `${p.outcome} [${p.support}] ${p.why}`).join("\n")}`);
  });
}

test("no false clears and no false conflicts across all 30", () => {
  const rows = cases.map((c) => ({ ...c, got: runCase(c).verdict }));
  const falseClears = rows.filter((r) => r.got === "clear" && r.expect !== "clear");
  const falseConflicts = rows.filter((r) => r.got === "conflict" && r.expect !== "conflict");
  assert.deepEqual(falseClears.map((r) => r.id), []);
  assert.deepEqual(falseConflicts.map((r) => r.id), []);
  assert.equal(rows.filter((r) => r.expect === "unknown" && r.got === "unknown").length, 10);
});
