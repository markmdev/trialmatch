import { test } from "node:test";
import assert from "node:assert/strict";
import { compileRecord, screen, tumorCheck } from "../criteria-kit/index.js";
import { CASES } from "../vault/cases.js";
import { extractFacts, profileFrom } from "../vault/intake.js";
import { allConfirmed, frozen, readJson } from "./support.js";

const slice = readJson("test/fixtures/tumor-slice.json");
const NSCLC = { tumor: slice.against };
const check = (conditions) => tumorCheck({ nct: "NCT00000001", conditions }, NSCLC);

test("tumor slice: every pre-labelled condition list gets its expected outcome against NSCLC", () => {
  assert.ok(slice.cases.length >= 15);
  const wrong = slice.cases.filter((c) => check(c.conditions).outcome !== c.expect).map((c) => `${c.name}: got ${check(c.conditions).outcome}, expected ${c.expect}`);
  assert.deepEqual(wrong, []);
});

test("tumor type: a modified general disease group keeps the list site-agnostic", () => {
  assert.equal(check(["Breast Cancer", "Metastatic Solid Tumors"]).outcome, "unknown");
  assert.equal(check(["Small Cell Lung Cancer", "EGFR-Mutated Solid Tumors"]).outcome, "unknown");
});

test("tumor type: NeoCARD's breast-only record still conflicts with TM-0412, and pleural mesothelioma conflicts", () => {
  assert.equal(screen(compileRecord(frozen("NCT06845319")), CASES["TM-0412"]).tumor.outcome, "conflict");
  assert.equal(tumorCheck({ nct: "NCT07885319", conditions: ["Malignant Pleural Mesothelioma, Advanced"] }, CASES["TM-0412"]).outcome, "conflict");
});

const report = (...rows) => [{ page: 1, items: rows.map((str, i) => ({ str, x: 56, y: 700 - i * 26, w: 300 })) }];
const profileOf = (found) => profileFrom(found, allConfirmed(found.candidates), { asOf: "2026-12-02" });
const tumorFrom = (...rows) => profileOf(extractFacts(report(...rows), "x.pdf")).tumor;

test("PDF intake: a single clear diagnosis sets the tumor type", () => {
  assert.deepEqual(tumorFrom("Diagnosis: Stage IV non-small cell lung cancer, adenocarcinoma"), { site: "lung", histology: "nsclc", label: "NSCLC" });
  assert.deepEqual(tumorFrom("Diagnosis: NSCLC", "Final diagnosis: Non-small cell lung carcinoma"), { site: "lung", histology: "nsclc", label: "NSCLC" });
});

test("PDF intake: ambiguous or multiple diagnoses set no tumor type, so no tumor check runs", () => {
  const cases = [
    ["Diagnosis: NSCLC vs SCLC"],
    ["Diagnosis: Non-small cell lung cancer and invasive ductal breast cancer"],
    ["Diagnosis: Adenocarcinoma, lung versus metastatic breast primary"],
    ["Diagnosis: Possible small cell lung cancer"],
    ["Diagnosis: Non-small cell lung cancer", "Secondary diagnosis: Breast cancer"],
    ["Diagnosis: Small cell lung cancer", "Final diagnosis: Non-small cell lung cancer"],
  ];
  for (const rows of cases) {
    const extracted = extractFacts(report(...rows), "x.pdf");
    assert.ok(!extracted.candidates.some((c) => c.tumor), rows.join(" / "));
    assert.ok(!extracted.ambiguities.some((a) => a.options.some((o) => o.tumor)), rows.join(" / "));
    assert.equal(extracted.unread.length, rows.length, rows.join(" / "));
    const profile = profileOf(extracted);
    assert.equal(tumorCheck({ nct: "NCT00000001", conditions: ["Breast Cancer"] }, profile), null, rows.join(" / "));
  }
});

test("PDF intake: a two-column diagnosis row with two different tumor types sets no tumor type", () => {
  const pages = [{ page: 1, items: [{ str: "Diagnosis", x: 56, y: 700, w: 60 }, { str: "NSCLC", x: 330, y: 700, w: 40 }, { str: "Breast cancer", x: 460, y: 700, w: 70 }] }];
  const extracted = extractFacts(pages, "x.pdf");
  assert.ok(!extracted.candidates.some((c) => c.tumor));
  assert.ok(!extracted.ambiguities.some((a) => a.options.some((o) => o.tumor)));
});
