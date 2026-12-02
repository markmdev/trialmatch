import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRuleset, compileClause, compileRecord, screen } from "../criteria-kit/index.js";
import { holds, multiply } from "../criteria-kit/decimal.js";
import { frozen, readJson } from "./support.js";

test("a threshold is never rounded across: 1.8 is within 1.5 × ULN 1.2, 1.81 is not", () => {
  assert.equal(multiply("1.5", "1.2"), "1.8");
  assert.equal(holds("1.8", "<=", multiply("1.5", "1.2")), true);
  assert.equal(holds("1.81", "<=", multiply("1.5", "1.2")), false);
  assert.equal(holds("59.9", ">=", "60"), false);
});

test("implausible thresholds are not promoted", () => {
  assert.equal(compileClause("* Hemoglobin \\>= 9.0 g/L"), null);
  assert.ok(compileClause("* Hemoglobin \\>= 9.0 g/dL"));
  assert.equal(compileClause("1. ANC ≥1500/mL"), null);
  assert.equal(compileClause("Absolute neutrophil count ≥ 1.5 × 109/L"), null);
});

test("an eGFR threshold in mL/min/1.73 m² is never read as creatinine clearance", () => {
  assert.equal(compileClause("* Creatinine Clearance (CrCl) \\>=30 mL/min/1.73 m\\^2 (calculated using the Cockcroft-Gault formula)."), null);
});

test("exceptions, cohort headings and qualifying parent lines stop promotion", () => {
  const record = (eligibility) => ({ nct: "NCT00000000", version_date: "2026-12-02", eligibility_sha256: "0".repeat(64), eligibility });
  const compiled = (text) => compileRecord(record(text)).criteria.filter((c) => c.support === "compiled").map((c) => c.text);
  assert.deepEqual(compiled("Inclusion Criteria:\n\n* Total bilirubin ≤ 1.5 x ULN\n* Note: patients with Gilbert's syndrome may have bilirubin ≤ 3 x ULN"), []);
  assert.deepEqual(compiled("Inclusion Criteria for Cohort 1 (Stage 1):\n\n* ECOG performance status of 0 or 1"), []);
  assert.deepEqual(compiled("Inclusion Criteria:\n\n* Bone marrow function as evidenced by the following (unless directly attributable to disease):\n* Platelet count ≥ 50,000 cells/mm3"), []);
  assert.deepEqual(compiled("Inclusion Criteria:\n\n* Platelet count ≥ 50,000 cells/mm3"), ["* Platelet count ≥ 50,000 cells/mm3"]);
});

test("every line of all 50 frozen slice records is accounted for, and every promoted rule is valid", () => {
  const { records } = readJson("data/slice-50.json");
  for (const r of records) {
    const ruleset = checkRuleset(compileRecord({ ...r, version_date: r.last_update }));
    const covered = new Set();
    for (const c of ruleset.criteria) for (let i = c.start; i < c.end; i++) covered.add(i);
    const missing = [...r.eligibility].map((ch, i) => (/\s/.test(ch) || covered.has(i) ? null : i)).filter((i) => i !== null);
    assert.deepEqual(missing, [], r.nct);
    for (const c of ruleset.criteria) assert.equal(r.eligibility.slice(c.start, c.end), c.text);
  }
});

test("screening always lists the clauses it did not check beside a no-conflict result", () => {
  const record = frozen("NCT07100080");
  const run = screen(compileRecord(record), readJson("test/fixtures/profile-base.json"));
  assert.notEqual(run.verdict, "conflict");
  assert.ok(run.unchecked.length > 0);
  assert.ok(run.unchecked.some((u) => /Inadequate organ function/.test(u.text)));
});
