import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRuleset, compileClause, compileRecord, evaluateNode, screen } from "../criteria-kit/index.js";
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

const facts = (extra) => ({ facts: { ...extra } });
const run = (text, section, profile) => evaluateNode(compileClause(text, section), profile).value;

test("an exclusion list joined by commas and a final 'or' excludes on any one value", () => {
  const rule = compileClause("Absolute neutrophil count (ANC) < 1.5 x 10^9/L, hemoglobin < 9 g/dL, or platelet count < 100 x 10^9/L", "exclusion");
  assert.equal(rule.type, "any");
  assert.equal(evaluateNode(rule, facts({ anc: { value: "1.2", unit: "10^9/L" }, hemoglobin: { value: "12", unit: "g/dL" }, platelets: { value: "200", unit: "10^9/L" } })).value, "true");
});

test("a clause mixing 'and' with 'or' at the top level is not promoted", () => {
  assert.equal(compileClause("ANC ≥ 1.5 x 10^9/L and platelets ≥ 100 x 10^9/L or hemoglobin ≥ 9 g/dL"), null);
});

test("a Gilbert's or liver-metastasis exception can never produce a conflict inside its own allowance", () => {
  const text = "Total bilirubin ≤ 1.5 × ULN (≤ 3 × ULN for participants with Gilbert's syndrome)";
  const bili = (value) => facts({ bilirubin: { value, unit: "mg/dL", uln: "1" } });
  assert.equal(run(text, "inclusion", bili("1.2")), "true");
  assert.equal(run(text, "inclusion", bili("2.4")), "unknown");
  assert.equal(run(text, "inclusion", bili("3.1")), "false");
  assert.equal(compileClause("Total bilirubin ≤ 1.5 × ULN (≤ 1.2 × ULN for participants with Gilbert's syndrome)"), null);
});

test("an eGFR rule never accepts a creatinine clearance, and a CKD-EPI rule never accepts Cockcroft-Gault", () => {
  const rule = compileClause("eGFR ≥ 60 mL/min/1.73 m² (CKD-EPI)");
  assert.equal(evaluateNode(rule, facts({ crcl: { value: "90", unit: "mL/min", method: "cockcroft-gault" } })).value, "unknown");
  assert.equal(evaluateNode(rule, facts({ egfr_rate: { value: "59", unit: "mL/min/1.73m2", method: "ckd-epi-2021" } })).value, "false");
  assert.equal(compileClause("eGFR ≥ 60 mL/min/1.73 m² calculated by Cockcroft-Gault"), null);
});

test("a legal-age alternative or a single-sex limit keeps an age rule from clearing", () => {
  const adult = facts({ age: { value: "40", unit: "years" } });
  assert.equal(run("Age ≥ 18 years (or the legal adult age in the country, whichever is older)", "inclusion", adult), "unknown");
  assert.equal(run("Female patients aged 18 to 70 years", "inclusion", adult), "unknown");
  assert.equal(run("Female patients aged 18 to 70 years", "inclusion", facts({ age: { value: "71", unit: "years" } })), "false");
});

test("a line that runs on into the next with 'or' or a dangling operator is not promoted", () => {
  const record = (eligibility) => ({ nct: "NCT00000000", version_date: "2026-12-02", eligibility_sha256: "0".repeat(64), eligibility });
  const compiled = (text) => compileRecord(record(text)).criteria.filter((c) => c.support === "compiled").map((c) => c.text);
  assert.deepEqual(compiled("Inclusion Criteria:\n\n* Serum creatinine ≤ 1.5 x ULN OR\n* creatinine clearance ≥ 40 mL/min"), []);
  assert.deepEqual(compiled("Inclusion Criteria:\n\n* Total bilirubin ≤ 1.5 x ULN with direct bilirubin ≤\n* AST/ALT ≤ 3 × ULN"), []);
});

test("a clean screen is not called clear while an unchecked clause mentions a fact on the profile", () => {
  const record = { nct: "NCT00000000", version_date: "2026-12-02", eligibility_sha256: "0".repeat(64), eligibility: "Inclusion Criteria:\n\n* ECOG performance status of 0 or 1\n* Platelets adequate per investigator" };
  const run1 = screen(compileRecord(record), facts({ ecog: { value: "1" } }));
  assert.equal(run1.verdict, "unknown");
  assert.equal(run1.clears.length, 1);
});

test("a liver-metastasis allowance stated in another clause keeps a transaminase rule from calling a conflict", () => {
  const record = { nct: "NCT00000000", version_date: "2026-12-02", eligibility_sha256: "0".repeat(64), eligibility: "Inclusion Criteria:\n\n* Aspartate Aminotransferase (AST) ≤ 1.5 × ULN\n\nExclusion Criteria:\n\n* AST or ALT > 1.5 × ULN. For patients with liver metastasis AST or ALT > 3 × ULN" };
  const ast = compileRecord(record).criteria.find((c) => c.support === "compiled");
  assert.equal(evaluateNode(ast.rule, facts({ ast: { value: "2", unit: "U/L", uln: "1" } })).value, "unknown");
  assert.equal(evaluateNode(ast.rule, facts({ ast: { value: "1", unit: "U/L", uln: "1" } })).value, "true");
});

test("a gene whose reported result is not confirmed is never a negative: an inclusion stays open and an exclusion is not cleared", () => {
  const rule = { type: "variant", gene: "EGFR", any_of: ["exon19del", "L858R"] };
  const tested = { genomics: { tested_genes: ["EGFR", "KRAS"], detected: [] } };
  const withheld = { genomics: { ...tested.genomics, unconfirmed_genes: ["EGFR"] } };
  assert.equal(evaluateNode(rule, tested).value, "false");
  const open = evaluateNode(rule, withheld);
  assert.equal(open.value, "unknown");
  assert.match(open.why, /The report's EGFR result is not confirmed/);
  assert.doesNotMatch(open.why, /no alteration reported/);
  assert.equal(evaluateNode({ type: "not", child: rule }, withheld).value, "unknown");
  assert.equal(evaluateNode({ type: "variant", gene: "KRAS", any_of: ["G12C"] }, withheld).value, "false");
  const documented = { genomics: { tested_genes: ["EGFR"], detected: [{ gene: "EGFR", alteration: "exon19del" }], unconfirmed_genes: ["EGFR"] } };
  assert.equal(evaluateNode(rule, documented).value, "true");
  assert.equal(evaluateNode({ type: "variant", gene: "EGFR", any_of: ["T790M"] }, documented).value, "unknown");
});
