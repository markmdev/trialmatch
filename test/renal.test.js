import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileRecord, screen } from "../criteria-kit/index.js";
import { CASES } from "../vault/cases.js";
import { extractFacts, profileFrom, readPdf } from "../vault/intake.js";
import { allConfirmed, frozen } from "./support.js";

const THIO_RENAL = "○ Creatinine clearance (CrCl) ≥ 60 mL/min calculated by the Cockcroft-Gault formula using actual body weight (see Table 18) or 24-hour urine collection.";
const thio = compileRecord(frozen("NCT06908304"));
const plain = compileRecord(frozen("NCT07087223"));
const TM0412 = CASES["TM-0412"];

const withCrcl = (crcl, over = {}) => ({ ...TM0412, ...over, facts: { ...TM0412.facts, crcl } });
const fresh = (value, extra = {}) => ({ value, unit: "mL/min", method: "cockcroft-gault", weight_basis: "actual", date: "2026-11-24", ...extra });
const renal = (profile, context) => screen(thio, profile, context).judged.find((j) => j.text === THIO_RENAL);
const plainRenal = (profile) => screen(plain, profile).judged.find((j) => j.finding?.analyte === "crcl");
const structured = (f) => ({ value: f.value, operator: f.operator, threshold: f.threshold, unit: f.unit, method: f.method });

test("THIO renal: a Cockcroft-Gault reading on actual body weight inside the 14-day window clears at 72 and conflicts at 54", () => {
  assert.equal(renal(withCrcl(fresh("72"))).outcome, "clear");
  const low = renal(withCrcl(fresh("54")));
  assert.equal(low.outcome, "conflict");
  assert.deepEqual(structured(low.finding), { value: "54", operator: ">=", threshold: "60", unit: "mL/min", method: "cockcroft-gault" });
});

test("THIO renal: a measured 24-hour collection inside the window qualifies without a weight basis", () => {
  assert.equal(renal(withCrcl({ value: "61", unit: "mL/min", method: "measured-24h", date: "2026-11-30" })).outcome, "clear");
});

test("THIO renal: a 2020 reading is a historical concern, not a finding, whichever side of the threshold it falls", () => {
  for (const value of ["72", "54"]) {
    const stale = renal(withCrcl(fresh(value, { date: "2020-01-14" })));
    assert.equal(stale.outcome, "unknown", value);
    assert.equal(stale.finding.concern, "historical", value);
    assert.equal(stale.finding.date, "2020-01-14", value);
    assert.match(stale.why, /2020-01-14/, value);
    assert.deepEqual(structured(stale.finding), { value, operator: ">=", threshold: "60", unit: "mL/min", method: "cockcroft-gault" });
    assert.equal(stale.finding.compared, undefined, value);
  }
});

test("THIO renal: a reading 15 days before the screening date is outside the window, 14 days is inside", () => {
  assert.equal(renal(withCrcl(fresh("72", { date: "2026-11-17" }))).outcome, "unknown");
  assert.equal(renal(withCrcl(fresh("72", { date: "2026-11-18" }))).outcome, "clear");
});

test("THIO renal: an undated reading, or a case without a screening date, stays unresolved", () => {
  const { date, ...undated } = fresh("72");
  const noDate = renal(withCrcl(undated));
  assert.equal(noDate.outcome, "unknown");
  assert.equal(noDate.finding.concern, "unqualified");
  assert.equal(noDate.finding.value, "72");
  const { as_of, ...noScreeningDate } = withCrcl(fresh("72"));
  assert.equal(renal(noScreeningDate).outcome, "unknown");
  assert.equal(renal(withCrcl(fresh("72", { date: "2026-12-05" }))).outcome, "unknown");
});

test("THIO renal: the slot's first visit is not used as the treatment start", () => {
  assert.equal(renal(withCrcl(fresh("72", { date: "2020-01-14" })), { anchor: "2020-01-20" }).outcome, "unknown");
  assert.equal(renal(withCrcl(fresh("72")), { anchor: "2027-03-01" }).outcome, "clear");
});

test("THIO renal: Cockcroft-Gault on ideal or unstated body weight, an estimated clearance, or an eGFR does not qualify", () => {
  for (const crcl of [fresh("72", { weight_basis: "ideal" }), fresh("72", { weight_basis: undefined }), fresh("72", { method: "calculated" })]) {
    const run = renal(withCrcl(crcl));
    assert.equal(run.outcome, "unknown", JSON.stringify(crcl));
    assert.equal(run.finding.value, "72");
  }
  assert.equal(renal(withCrcl(fresh("54", { weight_basis: "ideal" }))).outcome, "unknown");
  const { crcl, ...rest } = TM0412.facts;
  const egfrOnly = { ...TM0412, facts: { ...rest, egfr_rate: { value: "80", unit: "mL/min/1.73m2", method: "ckd-epi-2021", date: "2026-11-24" } } };
  assert.equal(renal(egfrOnly).outcome, "unknown");
});

test("NCT07087223's plain CrCl ≥ 60 has no window or weight basis, so a stale or undated 54 still conflicts", () => {
  const { date, ...undated } = fresh("54");
  for (const crcl of [fresh("54", { date: "2020-01-14" }), undated, fresh("54", { weight_basis: undefined })]) {
    assert.equal(plainRenal(withCrcl(crcl)).outcome, "conflict", JSON.stringify(crcl));
  }
  assert.equal(plainRenal(withCrcl(fresh("72", { date: "2020-01-14" }))).outcome, "clear");
});

test("demo cases: TM-0412 keeps THIO's CrCl 54 as a documented conflict, TM-0413's 72 clears", () => {
  assert.equal(renal(TM0412).outcome, "conflict");
  assert.equal(renal(CASES["TM-0413"]).outcome, "clear");
  assert.equal(plainRenal(TM0412).outcome, "conflict");
});

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
async function imported(name, asOf) {
  const read = await readPdf(new Uint8Array(readFileSync(new URL(`../vault/samples/${name}`, import.meta.url))), pdfjs);
  const found = extractFacts(read.pages, name);
  return profileFrom(found, allConfirmed(found.candidates), { asOf });
}

test("synthetic sample PDFs carry the report date and actual-body-weight basis onto CrCl", async () => {
  for (const name of ["synthetic-pathology-tm0412.pdf", "synthetic-ngs-two-column.pdf"]) {
    const profile = await imported(name, "2026-12-02");
    assert.deepEqual(profile.facts.crcl, { value: "54", unit: "mL/min", method: "cockcroft-gault", weight_basis: "actual", date: "2026-11-24" }, name);
    assert.equal(renal(profile).outcome, "conflict", name);
    assert.equal(plainRenal(profile).outcome, "conflict", name);
    const later = await imported(name, "2027-01-11");
    assert.equal(renal(later).outcome, "unknown", name);
    assert.equal(renal(later).finding.concern, "historical", name);
    assert.equal(plainRenal(later).outcome, "conflict", name);
  }
});

test("PDF intake reads the weight basis from the label or the value, and leaves it unset when the report is silent", () => {
  const page = (rows) => [{ page: 1, items: rows.map((str, i) => ({ str, x: 56, y: 700 - i * 26, w: 300 })) }];
  const crclOf = (rows) => extractFacts(page(rows), "x.pdf").candidates.find((c) => c.facts?.crcl)?.facts.crcl;
  assert.equal(crclOf(["Report date: 2026-11-30", "Creatinine clearance (Cockcroft-Gault, actual body weight): 72 mL/min"]).weight_basis, "actual");
  assert.equal(crclOf(["Report date: 2026-11-30", "Creatinine clearance (Cockcroft-Gault): 72 mL/min (ideal body weight)"]).weight_basis, "ideal");
  const silent = crclOf(["Creatinine clearance (Cockcroft-Gault): 72 mL/min"]);
  assert.equal(silent.weight_basis, undefined);
  assert.equal(silent.date, null);
});
