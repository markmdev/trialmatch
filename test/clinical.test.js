import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileRecord, screen, sitesOf, tumorCheck } from "../criteria-kit/index.js";
import { CASES } from "../vault/cases.js";
import { leadOf, present, quoted, rowReason, screenOffers, summarize, triage } from "../vault/screening.js";
import { createSeam } from "../site/seam.js";
import { demoOffers, frozen } from "./support.js";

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

test("TM-0412 against the three centers' published records: an open check and a borderline CrCl re-test to discuss, the rest ruled out", () => {
  const { offers, rulesets } = demoOffers();
  const s = summarize(screenOffers(offers, rulesets, TM0412));
  assert.equal(s.lead, "2 cohorts to discuss with the oncologist");
  assert.equal(s.breakdown, "1 open check · 1 borderline lab re-test");
  assert.equal(s.conflicts, 6);
  assert.equal(s.notOpen, 2);
  assert.equal(s.next.offer.nct, "NCT07100080");
  assert.equal(s.next.offer.center.name, "Biomarker Center B");
  assert.match(s.next.offer.cohort.stipend, /\$400/);
  assert.equal(s.total, 10);
  assert.ok(!offers.some((o) => o.nct === "NCT06845319"));
  assert.equal(s.hero.offer.nct, "NCT07087223");
  assert.equal(s.hero.run.verdict, "borderline");
  assert.equal(leadOf(s.hero.run).finding.value, "54");
});

test("TM-0413 against the same records: two open checks, nothing borderline", () => {
  const { offers, rulesets } = demoOffers();
  const s = summarize(screenOffers(offers, rulesets, CASES["TM-0413"]));
  assert.equal(s.lead, "2 cohorts to discuss with the oncologist");
  assert.equal(s.breakdown, "2 open checks");
  assert.ok(!s.ordered.some(({ run }) => run?.verdict === "borderline"));
});

function screened(profile, nct) {
  const { offers, rulesets } = demoOffers();
  return screenOffers(offers, rulesets, profile).find(({ offer }) => offer.nct === nct).run;
}

test("unchecked clauses stay available without presenting an unchecked exclusion as a patient finding", () => {
  const { offers, rulesets } = demoOffers();
  const runs = screenOffers(offers, rulesets, CASES["TM-0413"]);
  for (const [nct, clause] of [
    ["NCT06109558", /relapse after failure of previous treatment/],
    ["NCT07100080", /Inadequate organ function and\/or bone marrow reserve/],
  ]) {
    const { run } = runs.find((r) => r.offer.nct === nct);
    assert.equal(run.verdict, "unknown");
    assert.equal(run.unknowns.length, 0);
    assert.ok(run.clears.length);
    const lead = leadOf(run);
    assert.equal(lead.outcome, "unchecked");
    assert.ok(run.unchecked.some((c) => c.id === run.bearing[0] && clause.test(c.text)));
    assert.equal(lead.finding.kind, "review");
    assert.ok(run.unchecked.every((u) => frozen(nct).eligibility.includes(u.text)));
    const view = present(lead);
    const summary = `No conflict in ${run.clears.length} checks · ${run.unchecked.length} clauses to read`;
    assert.equal(rowReason(run), summary);
    assert.equal(view.protocol.text, summary);
    assert.equal(view.ledger.protocol, summary);
    assert.doesNotMatch(JSON.stringify(lead), clause);
    assert.doesNotMatch(JSON.stringify(view), /58 years|≥ 18|Not in the report/);
    assert.equal(view.ruler, null);
  }
  const evaluated = runs.find((r) => r.offer.nct === "NCT07087223").run;
  const lead = leadOf(evaluated);
  assert.equal(lead.id, evaluated.unknowns[0].id);
  assert.match(lead.why, /growth factors/);
  assert.match(present(lead).protocol.text, /Absolute neutrophil count/);
});

test("an unresolved measurement keeps its structured finding and no missing clause falls back to a pass", () => {
  const { crcl, ...facts } = TM0412.facts;
  const run = screened({ ...TM0412, facts }, "NCT07087223");
  assert.equal(run.verdict, "unknown");
  const renal = run.unknowns.find((c) => c.finding?.analyte === "crcl");
  assert.ok(renal);
  const lead = leadOf({ ...run, unknowns: [renal] });
  assert.equal(lead, renal);
  assert.equal(present(lead).protocol.big, "≥ 60");
  assert.equal(leadOf({ ...run, unknowns: [], bearing: [], unchecked: [] }), null);
  assert.equal(leadOf(null), null);
});

test("the review headline removes list markers without erasing a leading clinical number", () => {
  for (const [prefix, clause] of [["* ", "2 prior regimens permitted."], ["3. ", "1.5 times the upper limit."], ["", "12 weeks since prior treatment."]]) {
    const criterion = { id: "c", section: "inclusion", outcome: "unknown", support: "compiled", text: prefix + clause };
    const run = { verdict: "unknown", conflicts: [], unknowns: [criterion], clears: [], unchecked: [], bearing: ["c"] };
    const lead = leadOf(run);
    assert.equal(present(lead).protocol.text, clause);
    assert.equal(lead.text, prefix + clause);
    assert.equal(criterion.finding, undefined);
  }
});

test("each trial leads with its hardest conflict: THIO + cemiplimab on TM-0412 leads with prior EGFR therapy, not the re-testable CrCl", () => {
  const run = screened(TM0412, "NCT06908304");
  assert.equal(leadOf(run).finding.kind, "therapy");
  assert.deepEqual(run.conflicts.map((c) => c.finding.kind), ["therapy", "lab"]);
});

test("a trial whose only conflicts are lab values within 15% of the limit is a borderline re-test, not a ruled-out trial", () => {
  assert.equal(screened(TM0412, "NCT07087223").verdict, "borderline");
  const far = { ...TM0412, facts: { ...TM0412.facts, crcl: { ...TM0412.facts.crcl, value: "40" } } };
  assert.equal(screened(far, "NCT07087223").verdict, "conflict");
  assert.equal(screened(TM0412, "NCT06908304").verdict, "conflict");
});

test("a lab conflict read from a historical or unqualified reading is never offered as a re-test", () => {
  const run = screen(compileRecord(frozen("NCT07087223")), TM0412);
  assert.equal(triage(run).verdict, "borderline");
  for (const concern of ["historical", "unqualified"]) {
    const stale = { ...run, conflicts: run.conflicts.map((c) => ({ ...c, finding: { ...c.finding, concern } })) };
    assert.equal(triage(stale).verdict, "conflict", concern);
  }
});

test("the screen's own words carry no banned claim; quoted protocol text is the only place they may appear", () => {
  const { offers, rulesets } = demoOffers();
  for (const id of ["TM-0412", "TM-0413"]) {
    const s = summarize(screenOffers(offers, rulesets, CASES[id]));
    const words = [s.lead, ...s.counts, ...s.ordered.flatMap(({ run }) => { const v = present(leadOf(run)); return [run.label, v.report.text, v.report.sub, v.protocol.sub, v.ledger.report]; })].filter(Boolean).join("\n");
    assert.doesNotMatch(words, BANNED, id);
  }
  // WHY: the workspace is framed inside index.html, so a disclaimer in both files shows twice on one screen.
  for (const [page, disclaimers] of [["site/index.html", 1], ["site/results.html", 1], ["site/conformance.html", 1], ["vault/index.html", 0]]) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    assert.equal(html.match(/Research and nurse-navigator pre-screening\. (<b>)?Your oncology team confirms eligibility\./g)?.length ?? 0, disclaimers, page);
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

test("the first unknown names the missing biomarker across cohorts and distinguishes specimen evidence from conflict", () => {
  const { offers, rulesets } = demoOffers();
  const bare = screenOffers(offers, rulesets, {});
  const genes = bare.filter(({ run }) => run.unknowns.some((c) => c.finding?.kind === "variant")).map(({ run }) => {
    const { finding } = leadOf(run);
    assert.equal(finding.kind, "variant");
    assert.ok(rowReason(run).includes(finding.gene));
    return finding.gene;
  });
  for (const gene of ["EGFR", "KRAS", "MET", "RET"]) assert.ok(genes.includes(gene));
  const { specimen, ...facts } = CASES["TM-0413"].facts;
  const tissue = "NCT03191149";
  assert.equal(rowReason(screened({ ...TM0412, facts }, tissue)), "Specimen type needed for EGFR");
  assert.equal(rowReason(screened(TM0412, tissue)), "EGFR exon 19, needs exon 20");
  const incomplete = { ...CASES["TM-0413"], genomics: { ...TM0412.genomics, unconfirmed_genes: ["EGFR"] } };
  assert.match(rowReason(screened(incomplete, tissue)), /EGFR exon 20 insertion not confirmed/);
  const drug = { outcome: "unknown", finding: { kind: "progression", agent: "osimertinib", class: "EGFR-TKI" } };
  assert.equal(rowReason({ verdict: "unknown", conflicts: [], unknowns: [drug] }), "Prior osimertinib");
  assert.equal(rowReason(screened(TM0412, "NCT06908304")), "Prior osimertinib");
});

test("checked values, thresholds, prose, and plot share units even when the report and protocol differ", () => {
  const { offers, rulesets } = demoOffers();
  const profile = { ...TM0412, facts: { ...TM0412.facts, anc: { value: "3100", unit: "/mcL" }, hemoglobin: { value: "118", unit: "g/L" } } };
  const checks = screenOffers(offers, rulesets, profile).flatMap(({ run }) => run.clears);
  for (const [lab, expected, threshold, unit] of [["anc", "3.1", "1.5", "×10⁹/L"], ["platelets", "182", "100", "×10⁹/L"], ["hemoglobin", "11.8", "9", "g/dL"]]) {
    const entry = checks.find((c) => c.finding?.analyte === lab && c.finding.unit !== c.finding.compared?.unit);
    assert.ok(entry, lab);
    const view = present(entry);
    assert.deepEqual([view.report.big, view.report.unit, view.protocol.big, view.protocol.unit], [expected, unit, "≥ " + threshold, unit]);
    assert.ok(view.ruler.caption.endsWith(unit));
    assert.ok(entry.why.includes(`${expected} ${unit} meets ≥ ${threshold} ${unit}`), entry.why);
  }
  const missing = screened({}, "NCT06908304").unknowns;
  assert.ok(missing.some((c) => c.why.includes("No confirmed ECOG performance status")));
  for (const prefix of ["* ", "** ", "- ", "• ", "\\* "]) assert.equal(quoted(prefix + "1.5 × ULN"), "1.5 × ULN");
});
