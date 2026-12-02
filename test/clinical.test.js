import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileRecord, screen, sitesOf, tumorCheck } from "../criteria-kit/index.js";
import { CASES } from "../vault/cases.js";
import { leadOf, present, screenOffers, summarize } from "../vault/screening.js";
import { prepared } from "../scripts/bundles.js";
import { offerId } from "../publisher/offer.js";
import { createSeam } from "../site/seam.js";
import { frozen, readJson } from "./support.js";

const BANNED = /\bbooked\b|ELIGIBLE|VERIFIED MATCH|HIPAA compliant|Not a Medical Device|appointment confirmed/i;
const TM0412 = CASES["TM-0412"];
const thio = () => compileRecord(frozen("NCT06908304"));

test("THIO + cemiplimab: TM-0412's CrCl 54 and prior osimertinib are documented conflicts, quoted verbatim", () => {
  const run = screen(thio(), TM0412);
  assert.equal(run.verdict, "conflict");
  const texts = run.conflicts.map((c) => c.text);
  assert.ok(texts.includes("○ Creatinine clearance (CrCl) ≥ 60 mL/min calculated by the Cockcroft-Gault formula using actual body weight (see Table 18) or 24-hour urine collection."));
  assert.ok(texts.includes("5. Prior treatment with a targeted therapy for an epidermal growth factor receptor (EGFR) mutation."));
  for (const c of run.conflicts) assert.ok(frozen("NCT06908304").eligibility.includes(c.text));
  const egfr = run.conflicts.find((c) => c.section === "exclusion");
  assert.deepEqual(egfr.finding.agents, ["osimertinib"]);
});

test("THIO + cemiplimab: CrCl 72 clears the renal clause, the EGFR exclusion still conflicts", () => {
  const run = screen(thio(), CASES["TM-0413"]);
  assert.ok(run.clears.some((c) => /Creatinine clearance 72/.test(c.why)));
  assert.equal(run.conflicts.length, 1);
  assert.equal(run.conflicts[0].section, "exclusion");
});

test("THIO + cemiplimab: no EGFR-TKI on a complete history is not a clear, because other EGFR-targeted therapy is not modelled", () => {
  const profile = { ...TM0412, therapies: { history_complete: true, items: [] } };
  const egfr = screen(thio(), profile).judged.find((j) => j.text.startsWith("5. Prior treatment with a targeted therapy"));
  assert.equal(egfr.outcome, "unknown");
});

test("THIO + cemiplimab: a measured 24-hour CrCl is accepted, a CKD-EPI eGFR is not read as CrCl", () => {
  const measured = { ...TM0412, facts: { ...TM0412.facts, crcl: { value: "61", unit: "mL/min", method: "measured-24h", date: "2026-11-24" } } };
  assert.ok(screen(thio(), measured).clears.some((c) => /Creatinine clearance 61/.test(c.why)));
  const { crcl, ...rest } = TM0412.facts;
  const egfrOnly = { ...TM0412, facts: { ...rest, egfr_rate: { value: "80", unit: "mL/min/1.73m2", method: "ckd-epi-2021" } } };
  const renal = screen(thio(), egfrOnly).judged.find((j) => j.text.startsWith("○ Creatinine clearance"));
  assert.equal(renal.outcome, "unknown");
});

test("tumor type: NeoCARD (triple-negative breast) is a documented conflict for an NSCLC report", () => {
  const run = screen(compileRecord(frozen("NCT06845319")), TM0412);
  assert.equal(run.verdict, "conflict");
  const tumor = run.conflicts[0];
  assert.equal(tumor.section, "conditions");
  assert.equal(tumor.text, "Triple Negative Breast Cancer");
  assert.deepEqual(tumor.finding.required.map((r) => r.site), ["breast"]);
  assert.equal(tumor.finding.value, "NSCLC");
});

test("tumor type: every lung condition spelling on ClinicalTrials.gov matches NSCLC, small cell does not", () => {
  for (const nct of ["NCT06908304", "NCT07100080", "NCT06109558", "NCT03191149", "NCT04780568"]) {
    assert.equal(screen(compileRecord(frozen(nct)), TM0412).tumor.outcome, "clear", nct);
  }
  assert.deepEqual(sitesOf("Carcinoma, Non-Small -Cell Lung"), [{ site: "lung", histology: "nsclc" }]);
  const sclc = tumorCheck({ nct: "NCT00000001", conditions: ["Extensive-stage Small Cell Lung Cancer"] }, TM0412);
  assert.equal(sclc.outcome, "conflict");
});

test("tumor type: a site-agnostic or unmapped condition list never conflicts, and a profile without a tumor type is not checked", () => {
  assert.equal(tumorCheck({ nct: "NCT00000001", conditions: ["Advanced Solid Tumor"] }, TM0412).outcome, "unknown");
  assert.equal(tumorCheck({ nct: "NCT00000001", conditions: ["Breast Cancer", "Rare Tumor X"] }, TM0412).outcome, "unknown");
  assert.equal(tumorCheck({ nct: "NCT00000001", conditions: ["Gastrointestinal Neoplasms"] }, { tumor: { site: "colorectal", histology: null, label: "colorectal cancer" } }).outcome, "clear");
  assert.equal(tumorCheck({ nct: "NCT00000001", conditions: ["Breast Cancer"] }, { facts: {} }), null);
});

test("findings carry structure: CrCl value, operator, threshold, unit and method; EGFR found and required exons", () => {
  const crcl = screen(compileRecord(frozen("NCT07087223")), TM0412).conflicts[0].finding;
  assert.deepEqual({ kind: crcl.kind, value: crcl.value, operator: crcl.operator, threshold: crcl.threshold, unit: crcl.unit, method: crcl.method }, { kind: "lab", value: "54", operator: ">=", threshold: "60", unit: "mL/min", method: "cockcroft-gault" });
  assert.deepEqual(crcl.compared, { value: "54", threshold: "60", unit: "mL/min" });
  const exon = screen(compileRecord(frozen("NCT03191149")), TM0412).conflicts.find((c) => c.finding?.kind === "variant").finding;
  assert.equal(exon.exon, 19);
  assert.deepEqual(exon.required_exons, [20]);
  const view = present({ section: "inclusion", support: "compiled", text: "x", finding: crcl });
  assert.equal(view.report.big, "54");
  assert.equal(view.protocol.big, "≥ 60");
  assert.equal(view.ruler.kind, "scale");
  assert.deepEqual([view.ruler.value, view.ruler.threshold, view.ruler.max], [54, 60, 120]);
});

test("a ULN-relative limit is compared and drawn in the report's own unit", () => {
  const run = screen(compileRecord(frozen("NCT06109558")), TM0412, { cohort: "Cohort A" });
  const creat = run.conflicts.map((c) => c.finding).find((f) => f?.analyte === "creatinine");
  assert.deepEqual(creat.compared, { value: "1.9", threshold: "1.8", unit: "mg/dL", uln: "1.2" });
  assert.equal(present({ section: "inclusion", support: "compiled", text: "x", finding: creat }).ledger.protocol, "≤ 1.8 mg/dL");
});

function demoOffers() {
  const data = prepared(readJson("origins.example.json"));
  const rulesets = new Map(data.rulesets.map((r) => [r.nct, r]));
  let n = 0;
  const offers = data.centers.flatMap((c) => c.records.trials.flatMap((trial) => trial.cohorts.map((cohort) => ({
    n: ++n, offer_id: offerId(c.records.center.id, trial.nct, cohort.cohort_id), center: { id: c.records.center.id, name: c.records.center.name },
    nct: trial.nct, short: trial.short, cohort, registry_version: trial.registry_version,
  }))));
  return { offers, rulesets };
}

test("TM-0412 against the three centers' published records: 1 cohort to discuss, and it is izalontamab brengitecan Cohort B", () => {
  const { offers, rulesets } = demoOffers();
  const s = summarize(screenOffers(offers, rulesets, TM0412));
  assert.equal(s.lead, "1 cohort to discuss with the oncologist");
  assert.equal(s.next.offer.nct, "NCT07100080");
  assert.equal(s.next.offer.center.name, "Biomarker Center B");
  assert.equal(s.next.offer.cohort.slots_open, 3);
  assert.match(s.next.offer.cohort.stipend, /\$400/);
  assert.equal(s.total, 10);
  assert.ok(!offers.some((o) => o.nct === "NCT06845319"));
  assert.equal(s.hero.offer.nct, "NCT07087223");
  assert.equal(leadOf(s.hero.run).finding.value, "54");
});

test("the screen's own words carry no banned claim; quoted protocol text is the only place they may appear", () => {
  const { offers, rulesets } = demoOffers();
  for (const id of ["TM-0412", "TM-0413"]) {
    const s = summarize(screenOffers(offers, rulesets, CASES[id]));
    const words = [s.lead, ...s.counts, ...s.ordered.flatMap(({ run }) => { const v = present(leadOf(run)); return [run.label, v.report.text, v.report.sub, v.protocol.sub, v.ledger.report]; })].filter(Boolean).join("\n");
    assert.doesNotMatch(words, BANNED, id);
  }
  for (const page of ["site/index.html", "site/results.html", "site/conformance.html", "vault/index.html"]) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    assert.match(html, /Research and nurse-navigator pre-screening\. (<b>)?Your oncology team confirms eligibility\./, page);
    assert.doesNotMatch(html.replace(/<blockquote data-protocol-quote[\s\S]*?<\/blockquote>/g, ""), BANNED, page);
  }
});

test("the seam counts only what the sandboxed frame sends, and how many offers the page passed in", () => {
  const frame = {};
  const seam = createSeam(() => frame);
  assert.equal(seam.receive({ source: {}, data: "from another window" }), false);
  assert.equal(seam.receive({ source: null, data: "x" }), false);
  assert.deepEqual(seam.counts, { messages: 0, bytes: 0, posts: 0, offers: 0 });
  seam.post({ offers: new Array(10).fill({}) });
  assert.equal(seam.counts.offers, 10);
  assert.equal(seam.counts.bytes, 0);
  assert.equal(seam.receive({ source: frame, data: { crcl: "54" } }), true);
  assert.equal(seam.counts.bytes, JSON.stringify({ crcl: "54" }).length);
  seam.receive({ source: frame, data: undefined });
  assert.equal(seam.counts.messages, 2);
  assert.equal(seam.counts.bytes, JSON.stringify({ crcl: "54" }).length + 1);
});
