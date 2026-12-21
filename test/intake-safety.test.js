import { test } from "node:test";
import assert from "node:assert/strict";
import { dossierIntro, dossierView, intakeStop, pagesNote } from "../vault/dossier-text.js";
import { PAGE_LIMIT, kindOf, manualOption, manualText, extractFacts, extractReportFromText, profileFrom, readPdf, sourceLocation } from "../vault/intake.js";
import { present, rowReason, screenOffers, summarize } from "../vault/screening.js";
import { allConfirmed, demoOffers } from "./support.js";
import { pdfjs, report, twoPages, pdfOf, orders, PATHOLOGY, EGFR_TRIALS, EGFR_NEGATIVE, panel, screenedFrom, confirmedPaste } from "./intake-support.js";

test("common report formats yield the stated evidence without any manual rewrites", () => {
  const cases = [
    ["EGFR L858R detected", "EGFR L858R"],
    ["EGFR: L858R", "EGFR L858R"],
    ["EGFR exon 19 deletion (p.E746_A750del) detected", "EGFR exon 19 deletion"],
    ["EGFR Exon 19 Deletion  Positive", "EGFR exon 19 deletion"],
    ["MET: amplification, copy number 8.2", "MET amplification, copy number 8.2"],
    ["KRAS G12C: detected", "KRAS G12C"],
    ["ALK rearrangement: negative", "ALK fusion not detected"],
    ["Age: 65", "Age 65"],
    ["ECOG 1", "ECOG 1"],
    ["ECOG PS 1", "ECOG 1"],
    ["ANC: 3.4 x10^9/L", "ANC 3.4 ×10⁹/L"],
    ["Platelets: 212 x10^9/L", "Platelets 212 ×10⁹/L"],
    ["CrCl (Cockcroft-Gault) 54 mL/min", "CrCl 54 mL/min (Cockcroft-Gault)"],
    ["Hgb 11.8 g/dL", "Hemoglobin 11.8 g/dL"],
    ["Weight 68 kg", "Weight 68 kg"],
    ["EGFR exon 20 insertion: not detected", "EGFR exon 20 insertion not detected"],
    ["EGFR p.L858R (c.2573T>G), exon 21 - DETECTED, VAF 31%", "EGFR L858R"],
    ["EGFR E746_A750del", "EGFR exon 19 deletion"],
    ["MET amplification - DETECTED (copy number 8.2)", "MET amplification, copy number 8.2"],
    ["KRAS p.G12C (c.34G>T) VAF 22%", "KRAS G12C"],
    ["65 y/o female", "Age 65", "Sex female"],
    ["65-year-old woman with stage IV lung adenocarcinoma", "Age 65", "Sex female", "Diagnosis Lung adenocarcinoma"],
    ["DOB: 03/14/1961", "Age 65"],
    ["Performance status: ECOG 1", "ECOG 1"],
    ["ANC 3.4 K/uL", "ANC 3.4 ×10⁹/L"],
    ["Absolute neutrophils 3.4 x10(9)/L", "ANC 3.4 ×10⁹/L"],
    ["Neutrophils (abs) 3400 /uL", "ANC 3400 /µL"],
    ["Plt 212 K/uL", "Platelets 212 ×10⁹/L"],
    ["PLT 212 10*3/uL", "Platelets 212 ×10⁹/L"],
    ["T. bili 0.6 mg/dL", "Bilirubin 0.6 mg/dL"],
    ["Total bilirubin 0.6 mg/dL", "Bilirubin 0.6 mg/dL"],
    ["Bilirubin, total 0.6 mg/dL (0.2-1.2)", "Bilirubin 0.6 mg/dL (ULN 1.2)"],
    ["Creatinine 0.92 mg/dL (0.6-1.1)", "Serum creatinine 0.92 mg/dL (ULN 1.1)"],
    ["Est. creatinine clearance 54 ml/min", "CrCl 54 mL/min (method not stated)"],
    ["progressed on osimertinib 11/2026", "Prior osimertinib (progression)"],
    ["Prior therapy: osimertinib 02/2025-11/2026, discontinued for progression", "Prior osimertinib (progression)"],
    ["s/p osimertinib with PD", "Prior osimertinib (progression)"],
    ["Stage IV NSCLC, adenocarcinoma", "Diagnosis NSCLC"],
    ["Specimen: Lung, right upper lobe, core biopsy (FFPE)", "Specimen tissue"],
    ["Hemoglobin 118 g/L", "Hemoglobin 118 g/L"],
    ["Estimated creatinine clearance 54 mL/min", "CrCl 54 mL/min (method not stated)"],
    ["EGFR p.E746_A750del", "EGFR exon 19 deletion"],
    ["MET amplification (copy number 8.2) - DETECTED", "MET amplification, copy number 8.2"],
    ["EGFR T790M - NOT DETECTED", "EGFR T790M not detected"],
    ["ALK rearrangement - NOT DETECTED", "ALK fusion not detected"],
    ["Today she is active with ECOG PS 1 and stable symptoms.", "ECOG 1"],
    ["Specimen: plasma", "Specimen plasma"],
    ["Specimen: ctDNA", "Specimen plasma"],
    ["Specimen: liquid biopsy", "Specimen plasma"],
  ];
  for (const [line, ...expected] of cases) {
    for (const found of [extractReportFromText(line, "Note", { asOf: "2027-01-12" }), extractFacts(report(line), "Note", 1, { asOf: "2027-01-12" })]) {
      assert.deepEqual(found.unread, [], line);
      assert.deepEqual(found.ambiguities, [], line);
      assert.equal(found.candidates.length, expected.length, line);
      expected.forEach((value, i) => assert.ok(found.candidates[i].display.startsWith(value), line + " → " + found.candidates[i].display));
    }
  }
});

const pathologyNote = `MOLECULAR PATHOLOGY REPORT
Patient: example DOB: 03/14/1961 MRN: skipped
Collected: 11/18/2026  Reported: 11/27/2026
Specimen: Lung, right upper lobe, CT-guided core biopsy (FFPE block A2)
Tumor content: 40%
DIAGNOSIS: Lung adenocarcinoma, metastatic (stage IVB) with bone and adrenal metastases.
RESULTS - Comprehensive NGS panel (523 genes)
EGFR p.L858R (c.2573T>G), exon 21 - DETECTED, VAF 31%
EGFR p.T790M - not detected
MET amplification - DETECTED (copy number 8.2)
TP53 p.R273H - detected, VAF 28%
KRAS, BRAF, ALK, ROS1, RET, NTRK1/2/3, ERBB2: no reportable alterations
PD-L1 (22C3) TPS: 10%
TMB: 6 mut/Mb; MSI: stable
CLINICAL HISTORY: 65 y/o female, never-smoker. Started osimertinib 80 mg daily 02/2025; progressed on osimertinib per CT 11/02/2026 with new liver lesions. ECOG 1.
LABS 12/14/2026:
WBC 6.1 K/uL
Hgb 11.8 g/dL
ANC 3.4 K/uL
Plt 212 K/uL
Creatinine 0.92 mg/dL
eGFR 68 mL/min/1.73m2
AST 24 U/L, ALT 19 U/L
T. bili 0.6 mg/dL`;

test("molecular pathology and clinic note keeps a targeted negative separate from a positive on the same gene", async () => {
  const rows = pathologyNote.split("\n");
  assert.equal(rows.length, 24);
  const { found, profile } = confirmedPaste(pathologyNote);
  assert.equal(found.omittedIdentifiers, 1);
  assert.equal(found.ambiguities.length, 0);
  assert.equal(profile.tumor.label, "Lung adenocarcinoma");
  assert.deepEqual(profile.genomics.detected, [{ gene: "EGFR", alteration: "L858R" }, { gene: "MET", alteration: "amplification", copy_number: "8.2" }]);
  assert.ok(found.candidates.some((c) => c.negative === "EGFR" && c.excluded === "T790M"));
  for (const gene of ["KRAS", "RET", "ERBB2", "NTRK"]) assert.ok(profile.genomics.unconfirmed_genes.includes(gene));
  const values = { specimen: "tissue", age: "65", sex: "female", ecog: "1", hemoglobin: "11.8", creatinine: "0.92", egfr_rate: "68", anc: "3.4", platelets: "212", bilirubin: "0.6" };
  assert.deepEqual(Object.fromEntries(Object.entries(profile.facts).map(([k, f]) => [k, f.value])), values);
  assert.equal(profile.facts.bilirubin.uln, undefined);
  assert.deepEqual(profile.therapies.items, [{ agent: "osimertinib", class: "EGFR-TKI", generation: 3, outcome: "progression" }]);
  assert.equal(profile.unreadCount, found.unread.length);
  assert.equal(profile.omittedIdentifiers, 1);
  assert.ok(found.unreadClinical.some((line) => line.includes("KRAS")));
  assert.ok(!found.unreadClinical.includes(rows[0]));
  const pdf = await readPdf(await pdfOf([rows]), pdfjs);
  const copy = extractFacts(pdf.pages, "Note");
  assert.deepEqual(profileFrom(copy, allConfirmed(copy.candidates), { asOf: "2027-01-12" }), profile);
});

test("qualified and uncertain results cannot lose a qualifier in a lab annotation", () => {
  for (const status of ["negative", "not detected", "absent", "wild-type", "not found", "(not detected)", "not assessed", "pending", "not positive"]) {
    for (const line of [`EGFR p.L858R (c.2573T>G), exon 21 — ${status}, VAF 31%`, `MET amplification - ${status} (copy number 8.2)`, `EGFR p.E746_A750del (${status})`]) {
      const { found, profile } = confirmedPaste(line);
      assert.deepEqual(profile.genomics.detected, [], line);
      assert.ok(found.candidates[0]?.negative || found.unreadGenes.length, line);
    }
  }
  for (const line of ["EGFR p.L858R (c.2573T>G), exon 20 - detected", "EGFR p.L858R (not detected) - detected", "EGFR p.L858R (c.2573T>G) (pending)", "EGFR p.L858R - detected, VAF 0%"]) {
    const { found, profile } = confirmedPaste(line);
    assert.deepEqual(profile.genomics.detected, [], line);
    assert.deepEqual(found.unreadClinical, [line]);
  }
  for (const lines of orders(["EGFR p.T790M - NOT DETECTED", "EGFR T790M detected"])) {
    const { found, profile } = confirmedPaste(lines.join("\n"));
    assert.equal(found.ambiguities.length, 1);
    assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR"]);
    assert.deepEqual(profile.genomics.detected, []);
  }
  const isolated = confirmedPaste("EGFR T790M - not detected");
  assert.deepEqual(isolated.profile.genomics.tested_genes, ["EGFR"]);
});

test("identifying rows are counted before splitting or quoting and unread clinical lines remain actionable", () => {
  const clinical = ["HER2 pending", "eGFR pending", "ANC pending", "Bilirubin pending", "Prior therapy unknown", "age unclear", "Hb missing", "CrCl pending", "ECOG 1-2", "osimertinib?", "EGFR not assessed"];
  const found = extractReportFromText(["Patient: Marker, 65 y/o, DOB: 03/14/1961", "MRN: Marker\tAge: 77", "Name: Marker", ...clinical, "Other comments", "Age 64"].join("\n"));
  assert.equal(found.omittedIdentifiers, 3);
  assert.doesNotMatch(JSON.stringify(found), /Marker|1961|Age: 77/);
  assert.deepEqual(found.unreadClinical, clinical);
  assert.deepEqual(found.unreadGenes, ["ERBB2", "EGFR"]);
  assert.deepEqual(found.candidates.map((c) => c.display), ["Age 64"]);
});

test("a DOB uses a valid reference day, never a guess about day order or an identifier line", () => {
  for (const [day, expected] of [["2026-03-13", "64"], ["2026-03-14", "65"]]) {
    const found = extractReportFromText("DOB: 03/14/1961", "Note", { asOf: day });
    assert.equal(found.candidates[0].facts.age.value, expected);
    assert.doesNotMatch(JSON.stringify(found), /1961/);
  }
  for (const day of ["03/04/1961", "1961-02-29", "2080-11-23"]) {
    const found = extractReportFromText("DOB: " + day, "Note", { asOf: "2026-11-24" });
    assert.equal(found.candidates.length, 0);
    assert.equal(found.unreadClinical.length, 1);
    assert.ok(!JSON.stringify(found).includes(day));
  }
  const dated = confirmedPaste("Report date: 2026-11-24\nDOB: 03/14/1961\nCrCl 54 mL/min\nPrior therapy: osimertinib 2025-02-12 to 2026-11-17, ended for progression");
  const shown = dated.found.candidates.map((c) => c.display).join(" ");
  assert.match(shown, /Age 65/);
  assert.match(shown, /24 Nov 2026/);
  assert.match(shown, /12 Feb 2025/);
  assert.doesNotMatch(shown, /\d{4}-\d{2}-\d{2}/);
});

test("manual corrections use the same validated clinical values and mark every source", () => {
  const inputs = {
    age: "65", ecog: 0, crcl: "54 mL/min", creatinine: "0.92 mg/dL (0.6-1.1)", hemoglobin: { value: 118, unit: "g/L" },
    anc: "3400 /uL", platelets: "212 K/uL", bilirubin: "0.6 mg/dL", gene: { gene: "EGFR", alteration: "p.L858R" },
    therapy: "osimertinib", specimen: "plasma", diagnosis: "NSCLC",
  };
  const choices = Object.entries(inputs).map(([kind, input]) => {
    const entry = manualOption(kind, input);
    assert.ok(entry?.manual && entry.id && entry.display && entry.label, kind);
    assert.deepEqual(entry.source, { file: "Entered by hand", page: 0, line: 0, text: "Entered by hand" });
    return entry;
  });
  const found = extractReportFromText("");
  const profile = profileFrom(found, allConfirmed(choices), { asOf: "2027-01-12" });
  assert.equal(profile.facts.ecog.value, "0");
  assert.equal(profile.facts.creatinine.uln, "1.1");
  assert.equal(profile.facts.anc.unit, "/mcL");
  assert.equal(profile.genomics.detected[0].alteration, "L858R");
  assert.equal(profile.therapies.items[0].agent, "osimertinib");
  assert.equal(profile.tumor.histology, "nsclc");
  assert.equal(manualOption("gene", "KRAS not detected").negative, "KRAS");
  for (const [kind, input] of [["age", "-1"], ["ecog", "9"], ["anc", "3.4"], ["bilirubin", "1.2"], ["gene", "eGFR L858R"], ["gene", "EGFR unclear"], ["therapy", "none"], ["specimen", "plasma and tissue"], ["creatinine", "1.2 mg/L"], ["age", "65\nECOG 2"]]) assert.equal(manualOption(kind, input), null, kind);
});

test("scope and qualifiers survive a gene list, conflicting protein detail and split lab columns", () => {
  for (const text of ["EGFR exon 19 deletion (p.L858R) detected", "EGFR: exon 19 deletion (p.N123notdetected)", "Negative for ALK, EGFR L858R", "Not detected: EGFR L858R, KRAS G12C", "EGFR\tL858R\tNOT DETECTED", "EGFR p.L858R (c.34G>T) detected"]) {
    const { found, profile } = confirmedPaste(text);
    assert.deepEqual(profile.genomics.detected, [], text);
    assert.equal(found.ambiguities.length, 0, text);
    assert.ok(found.unreadGenes.length || found.candidates[0]?.negative, text);
  }
  assert.deepEqual(confirmedPaste("Genes tested: eGFR").profile.genomics.tested_genes, []);
  const clinic = confirmedPaste("Diagnosis: Lung adenocarcinoma. ECOG PS 1.\nEGFR pending. ECOG 1.");
  assert.equal(clinic.profile.facts.ecog.value, "1");
  assert.deepEqual(clinic.found.unreadGenes, ["EGFR"]);
  assert.deepEqual(clinic.found.unreadClinical, ["EGFR pending"]);
});

test("opening a value to edit it and saving it unchanged keeps the method, upper limit, dates and outcome it was read with", () => {
  const { candidates, ambiguities } = extractReportFromText(`Report date: 2027-01-08
Diagnosis: Stage IV non-small cell lung cancer, adenocarcinoma
Age: 65
Sex: female
Weight: 68 kg
ECOG performance status: 1
Creatinine clearance (Cockcroft-Gault): 54 mL/min (actual body weight)
eGFR (CKD-EPI 2021): 61 mL/min/1.73 m2
Serum creatinine: 1.9 mg/dL (reference 0.7-1.2)
Total bilirubin: 0.6 mg/dL
Absolute neutrophil count: 3400 /uL
Platelets: 212 K/uL
Hemoglobin: 118 g/L
Specimen: tissue
EGFR: exon 19 deletion (E746_A750del)
EGFR T790M not detected
MET: amplification, copy number 2.8
ALK: not detected
Treatment: osimertinib 2025-02-11 to 2026-12-19, ended for progression
progressed on gefitinib`);
  assert.deepEqual([candidates.length, ambiguities.length], [19, 0]);
  const payload = ({ facts, detected, negative, excluded, therapy, tumor }) => ({ facts, detected, negative, excluded, therapy, tumor });
  for (const read of [...candidates, ...extractReportFromText("Creatinine clearance (measured 24-hour): 70 mL/min").candidates]) {
    const kind = kindOf(read);
    const kept = manualOption(kind, { value: manualText(read), date: read.facts?.[kind]?.date });
    assert.deepEqual(payload(kept ?? {}), payload(read), `${read.display}: ${manualText(read)}`);
    assert.doesNotMatch(manualText(read), /\d{4}-\d{2}-\d{2}/);
  }
  assert.equal(manualOption("crcl", "54 mL/min (CKD-EPI)"), null);
});

test("manual gene calls settle only the unread genes they address", () => {
  const found = extractReportFromText("ALK by immunohistochemistry: equivocal, repeat advised\nEGFR: see addendum");
  assert.deepEqual(found.unreadGenes, ["ALK", "EGFR"]);
  const open = (...values) => profileFrom(found, allConfirmed(values.map((v) => manualOption("gene", v))), { asOf: "2027-01-12" }).genomics.unconfirmed_genes;
  assert.deepEqual(open("ALK not detected"), ["EGFR"]);
  assert.deepEqual(open("EGFR L858R"), ["ALK"]);
  assert.deepEqual(open("EGFR L858R", "ALK rearrangement not detected"), []);
});

test("hand-entered values cannot override a contradictory confirmed fact without replacing the choice", () => {
  for (const [text, kind, value] of [["EGFR p.L858R", "gene", "EGFR not detected"], ["EGFR p.L858R", "gene", "EGFR L858R negative"], ["Age 65", "age", "78"], ["NSCLC", "diagnosis", "SCLC"]]) {
    const found = extractReportFromText(text);
    const option = manualOption(kind, value);
    const confirmed = allConfirmed([...found.candidates, option]);
    assert.throws(() => profileFrom(found, confirmed, { asOf: "2027-01-12" }), /Choose/, text);
    const replaced = new Map([[found.candidates[0].id, option]]);
    assert.doesNotThrow(() => profileFrom(found, replaced, { asOf: "2027-01-12" }));
  }
});

test("replacing a gene with a different manual result keeps the original unconfirmed on the tested panel", () => {
  const found = extractReportFromText("Genes tested: EGFR, KRAS\nEGFR L858R");
  const confirmed = allConfirmed(found.candidates);
  confirmed.set(found.candidates[1].id, manualOption("gene", "KRAS G12C"));
  const profile = profileFrom(found, confirmed, { asOf: "2027-01-12" });
  assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR"]);
  assert.deepEqual(profile.genomics.detected.map((d) => d.gene), ["KRAS"]);
});

const labNote = `Patient: Jane Q. Testcase   MRN: 00481516
Report date: 01/06/2027
65 y/o female with stage IV lung adenocarcinoma
Former smoker, 20 pack-years.
ECOG PS 1
Progressed on osimertinib 12/2026
Specimen: core biopsy, liver
EGFR p.E746_A750del, VAF 34%
EGFR T790M: not detected
MET amplification, copy number 9
ALK: negative
ROS1: negative
RET: negative
KRAS: wild type
TP53 p.R273H, VAF 41%
PD-L1 TPS 40%
WBC 6.8 K/uL
ANC 3.1 K/uL
Hgb 11.2 g/dL
Plt 212 K/uL
Cr 1.12 mg/dL (0.60-1.10)
CrCl (Cockcroft-Gault) 54 mL/min
T. bili 0.7 mg/dL
AST 31 U/L, ALT 28 U/L
No history of interstitial lung disease.
Discuss clinical trial options at tumor board Thursday.`;

const clinicNote = `Patient: Jane Q. Testcase   MRN: 00481516   DOB: 03/02/1961
Mercy Regional Cancer Center - Medical Oncology Clinic Note
Date of service: 01/06/2027

HPI: 65 y/o female, former smoker (20 pack-years), with stage IV lung adenocarcinoma, originally diagnosed 02/2025.
Started osimertinib 80 mg daily on 02/11/2025. Progressed on osimertinib 12/2026 with new hepatic lesions.
No prior chemotherapy or immunotherapy.
ECOG PS 1. Ambulatory, works part time.

Pathology: Right lower lobe core biopsy, adenocarcinoma, TTF-1 positive.
Molecular (FoundationOne CDx, tissue):
EGFR p.E746_A750del (exon 19), VAF 34%
EGFR c.2369C>T p.T790M not detected
MET amplification, copy number 9
TP53 p.R273H, VAF 41%
ALK, ROS1, RET, BRAF V600E: negative
KRAS wild type
PD-L1 TPS 40% (22C3)
TMB 4 mut/Mb, MSS

Labs 01/04/2027:
WBC 6.8 K/uL
ANC 3.1 K/uL
Hgb 11.2 g/dL
Plt 212 K/uL
Cr 1.12 mg/dL (0.60-1.10)
eGFR 58 mL/min/1.73m2
CrCl (Cockcroft-Gault) 54 mL/min
T. bili 0.7 mg/dL
AST 31 U/L, ALT 28 U/L
Alb 3.9 g/dL

MRI brain 12/28/2026: two treated, stable subcentimeter metastases. No leptomeningeal disease.
QTcF 448 ms.
No history of interstitial lung disease.
Plan: discuss clinical trial options at tumor board Thursday.`;

const consultNote = `PATIENT NAME: TESTCASE, JOHN
ONCOLOGY CONSULT 1/6/2027
58M w/ metastatic NSCLC (adenocarcinoma), dx 3/2025, EGFR ex19del.
Oncologic history:
- 3/2025: osimertinib 80 mg PO daily, best response PR
- 12/2026: PD in liver
ECOG 1
Guardant360 (plasma) 12/20/2026:
EGFR Exon 19 deletion (E746_A750del) 12.4%
MET amplification
EGFR C797S not detected
Labs:
Creatinine 1.3 mg/dL
Estimated CrCl 54 mL/min (Cockcroft-Gault)
Hemoglobin 11.2 g/dL
Platelets 212 x10E3/uL
ANC 3.1 x10E3/uL
Total Bilirubin 0.7 mg/dL`;

test("lab, clinic and consult notes retain the stated diagnosis, gene calls, treatment evidence and measurements", () => {
  for (const note of [labNote, clinicNote, consultNote]) {
    const consult = note === consultNote;
    for (const found of [extractReportFromText(note), extractFacts(report(...note.split("\n")), "Note")]) {
      const { facts, genomics, therapies, tumor } = profileFrom(found, allConfirmed(found.candidates), { asOf: "2027-01-12" });
      assert.deepEqual(found.ambiguities, []);
      assert.equal(found.omittedIdentifiers, 1);
      assert.equal(tumor?.label, consult ? "NSCLC" : "Lung adenocarcinoma");
      assert.equal(facts.age.value, consult ? "58" : "65");
      assert.equal(facts.sex.value, consult ? "male" : "female");
      assert.equal(facts.specimen.value, consult ? "plasma" : "tissue");
      assert.equal(facts.ecog.value, "1");
      assert.equal(facts.hemoglobin.value, "11.2");
      assert.equal(facts.creatinine.value, consult ? "1.3" : "1.12");
      assert.equal(facts.bilirubin.value, "0.7");
      assert.deepEqual(facts.crcl, { value: "54", unit: "mL/min", method: "cockcroft-gault", date: null });
      assert.deepEqual(facts.anc, { value: "3.1", unit: "10^9/L", date: null });
      assert.deepEqual(facts.platelets, { value: "212", unit: "10^9/L", date: null });
      assert.deepEqual(genomics.detected.map((d) => [d.gene, d.alteration]), [["EGFR", "exon19del"], ["MET", "amplification"]]);
      assert.match(genomics.detected[0].detail, /E746_A750del/);
      assert.deepEqual(genomics.unconfirmed_genes, []);
      assert.deepEqual(genomics.negative.map((n) => n.alteration ?? n.gene), consult ? ["C797S"] : ["T790M", "ALK", "ROS1", "RET", ...(note === clinicNote ? ["V600E"] : []), "KRAS"]);
      assert.deepEqual(therapies.items, [{ agent: "osimertinib", class: "EGFR-TKI", generation: 3, ...(!consult && { outcome: "progression" }) }]);
      assert.equal(therapies.history_complete, false);
      if (consult) assert.ok(found.unreadClinical.some((line) => /PD in liver/.test(line)));
    }
  }
});

test("shared negatives apply to all listed alterations and tested-only panels supply no result", () => {
  const cases = [
    ["Pertinent negatives: EGFR L858R, KRAS G12C, BRAF V600E", ["EGFR L858R", "KRAS G12C", "BRAF V600E"]],
    ["BRAF V600E, KRAS G12C, MET amplification: negative", ["BRAF V600E", "KRAS G12C", "MET amplification"]],
    ["EGFR L858R, EGFR T790M: not detected", ["EGFR L858R", "EGFR T790M"]],
  ];
  for (const header of ["Negative for:", "No alterations detected:", "Not detected:", "Absent", "No", "Molecular: Pertinent negatives:"]) {
    cases.push([header + " EGFR L858R; KRAS G12C", ["EGFR L858R", "KRAS G12C"]]);
  }
  for (const suffix of [": negative", ": not detected", " - negative", " - not detected", " (not detected)"]) {
    cases.push(["BRAF V600E; KRAS G12C, MET amplification" + suffix, cases[1][1]]);
  }
  for (const [line, targets] of cases) {
    for (const found of [extractReportFromText(line), extractFacts(report(line), "List")]) {
      assert.deepEqual(found.candidates.map((c) => c.display), targets.map((t) => t + " not detected"), line);
      assert.ok(found.candidates.every((c) => c.negative && c.excluded && c.source.text === line), line);
      assert.deepEqual(found.ambiguities, [], line);
      assert.deepEqual(found.unread, [], line);
      assert.deepEqual(profileFrom(found, allConfirmed(found.candidates), { asOf: "2027-01-12" }).genomics.detected, [], line);
    }
  }
  for (const header of ["Tested for", "Assay includes", "Panel:", "Genomics: Panel:", "Genes tested:", "- Genes tested:"]) {
    const line = header + " EGFR L858R, KRAS G12C, BRAF V600E";
    const { found, profile } = confirmedPaste(line);
    assert.deepEqual(found.candidates, [], line);
    assert.deepEqual(found.unreadClinical, [line]);
    assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR", "KRAS", "BRAF"]);
  }
});

test("a split line with a gene and an unread part is one unresolved quote, whatever the wording or order", () => {
  for (const separator of [", ", "; ", ", and "]) {
    for (const genes of orders(["EGFR L858R", "KRAS G12C", "BRAF V600E"])) {
      const list = genes.join(separator);
      const unknown = "XYZFOO" + genes[1].length;
      for (const line of [
        unknown + ": " + list, list + ": " + unknown, list + separator + unknown,
        "Molecular (" + unknown + "): " + list, "Molecular (negative): " + list,
        "NSCLC; Genomics (" + unknown + "): " + list, "Molecular (" + unknown + "): NSCLC, " + list,
        genes[0] + separator + unknown + " " + genes.slice(1).join(separator),
        "Patient is negative for " + list, "Father had " + list, "ECOG 1, " + unknown + ", " + list,
        "Specimen: tissue, " + unknown + ": " + list, "Age 65; " + list + "; ANC pending",
        "Specimen: tissue, " + unknown + ", " + list, "Diagnosis: NSCLC, " + unknown + ", " + list,
        "65 y/o female, " + unknown + ", " + list, unknown + " Report date: 2027-01-08; " + list,
        "Progressed on osimertinib 10/2025 with " + unknown + ", " + list,
        "Report date: 2027-01-08; " + list + "; CrCl not available",
      ]) {
        for (const f of [extractReportFromText(line), extractFacts(report(line), "List")]) {
          assert.deepEqual(f.candidates, [], line);
          assert.deepEqual(f.ambiguities, [], line);
          assert.deepEqual(f.unreadClinical, [line], line);
          assert.deepEqual(f.unreadGenes, genes.map((g) => g.split(" ")[0]), line);
          assert.equal(f.reportDate, null, line);
        }
      }
    }
  }
  const partial = "ECOG PS 1; egfr see addendum, CrCl 54 mL/min";
  assert.equal(confirmedPaste("Molecular (tissue): EGFR L858R, KRAS G12C").profile.genomics.detected.length, 2);
  assert.deepEqual(confirmedPaste("Progressed on osimertinib, EGFR L858R").profile.genomics.detected, [{ gene: "EGFR", alteration: "L858R" }]);
  for (const prefix of ["- Genes tested: ", "Age 65; Genes tested: "]) {
    const mixed = extractReportFromText(prefix + "EGFR, KRAS G12C");
    assert.deepEqual(mixed.candidates, []);
    assert.deepEqual(mixed.unreadGenes, ["EGFR", "KRAS"]);
  }
  const { found, profile } = confirmedPaste("Genes tested: EGFR, KRAS\n" + partial + "\nKRAS G12C detected");
  assert.deepEqual(found.unreadClinical, [partial]);
  assert.deepEqual(profile.facts, {});
  assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR"]);
  assert.deepEqual(profile.genomics.detected, [{ gene: "KRAS", alteration: "G12C" }]);
});

test("bare gene calls respect negative headings and trailing summaries on paste and PDF", async () => {
  const bare = ["EGFR L858R", "KRAS G12C; BRAF V600E", "MET amplification"];
  const blocks = [
    ...["Negative results", "Pertinent negatives:", "Not detected", "NEGATIVE FINDINGS", "Molecular: Negative results", "Molecular (negative):", "Negative for:"].map((h) => [h, ...bare]),
    ...["All of the above: not detected", "All negative", "None detected."].map((s) => [...bare, s]),
  ];
  for (const rows of blocks) {
    const lines = ["ALK fusion detected", ...rows, "Positive findings:", "RET fusion"];
    const pdf = await readPdf(await pdfOf([lines]), pdfjs);
    for (const f of [extractReportFromText(lines.join("\n")), extractFacts(pdf.pages, "List")]) {
      assert.deepEqual(f.candidates.map((c) => c.display), ["ALK fusion", "RET fusion"], lines.join("\n"));
      assert.deepEqual(f.ambiguities, []);
      assert.deepEqual(f.unreadGenes, ["EGFR", "KRAS", "BRAF", "MET"]);
      assert.deepEqual(f.unreadClinical, bare);
    }
  }
  for (const gap of ["Positive results", "Detected variants", "Detected alterations", "Molecular findings", "Age 65"]) {
    const { profile } = confirmedPaste(["Negative results", "EGFR L858R", gap, "KRAS G12C"].join("\n"));
    assert.deepEqual(profile.genomics.detected, [{ gene: "KRAS", alteration: "G12C" }]);
  }
  for (const gap of ["Age 65", "Other findings:"]) {
    const { profile } = confirmedPaste(["KRAS G12C", gap, "EGFR L858R", "All negative"].join("\n"));
    assert.deepEqual(profile.genomics.detected, [{ gene: "KRAS", alteration: "G12C" }]);
  }
  const mixed = confirmedPaste("Negative findings\nEGFR not detected, KRAS G12C\nBRAF\tV600E");
  assert.deepEqual(mixed.profile.genomics.detected, []);
  assert.deepEqual(mixed.found.unreadGenes, ["EGFR", "KRAS", "BRAF"]);
});

test("unread neighbours qualify the entire bare run through spacing, wrapped lists and table rows", async () => {
  const bare = ["EGFR L858R", "", "KRAS G12C", "BRAF V600E"];
  const cases = [
    ["Negative Biomarkers", "", ...bare],
    ["Negative Biomarkers", bare[0], "Specimen: tissue", ...bare.slice(1)],
    ["Negative Biomarkers", "Hotspot results:", ...bare],
    ["Negative Biomarkers", "Findings:", ...bare],
    ["ECOG 1, the list below was excluded", ...bare],
    ["Not", "Detected", ...bare],
    ["Family history (tissue):", ...bare],
    ["Negative", "Tumor (tissue):", ...bare],
    ["Specimen: tissue, screened out", ...bare],
    ["Family history", "  ", ...bare],
    ["Fictional group QX7:", "", "Panel B:", ...bare],
    ["A synthetic sample omitted from this analysis was", ...bare],
    ["Negative for MET amplification,", ...bare],
    ["MET amplification not detected", ...bare],
    ["MET amplification and", "", ...bare],
    ["ECOG unknown", ...bare],
    ["Negative", "Allele", ...bare],
    [...bare, "", "were not detected."],
    [...bare, "appeared only on the synthetic checklist."],
    [...bare, "all absent"],
    [...bare, "ND"],
  ];
  for (const lines of cases) {
    const text = lines.join("\n");
    const pdf = await readPdf(await pdfOf([lines]), pdfjs);
    for (const f of [extractReportFromText(text), extractFacts(pdf.pages, "List")]) {
      assert.deepEqual([...f.candidates, ...f.ambiguities.flatMap((a) => a.options)].filter((c) => c.detected), [], text);
      for (const gene of ["EGFR", "KRAS", "BRAF"]) assert.ok(f.unreadGenes.includes(gene), text);
      for (const quote of bare.filter(Boolean)) assert.ok(f.unreadClinical.includes(quote), text);
    }
  }
  for (const text of ["Context X\nEGFR\tL858R\nKRAS\tG12C", "EGFR\tL858R\nKRAS\tG12C\nND", "Negative\tVAF\nEGFR L858R\nKRAS G12C"]) {
    assert.deepEqual(confirmedPaste(text).profile.genomics.detected, [], text);
  }
  for (const line of ["MET amplification CN 9", "EGFR L858R, VAF 34%", "EGFR: exon 19 deletion (E746_A750del)", "EGFR L858R; ECOG 1"]) {
    for (const lines of [["Negative results", "", line], [line, "were ruled out."], ["Family history", "KRAS: not detected", line]]) {
      const pdf = await readPdf(await pdfOf([lines]), pdfjs);
      for (const f of [extractReportFromText(lines.join("\n")), extractFacts(pdf.pages, "List")]) {
        assert.ok(!f.candidates.some((c) => c.detected), lines.join("\n"));
        assert.ok(f.unreadClinical.includes(line));
      }
    }
  }
  for (const text of ["EGFR L858R", "EGFR L858R, MET amplification", "Negative results\nEGFR L858R detected", "Unclear annotation\nPositive results:\nEGFR L858R"]) {
    assert.equal(confirmedPaste(text).profile.genomics.detected[0]?.alteration, "L858R", text);
  }
});

test("headings, metadata and unfinished clauses cannot detach a genomic finding from its context", async () => {
  const genes = ["EGFR L858R", "KRAS G12C"];
  for (const lines of [
    ["Not detected in this patient:", ...genes],
    [...genes, "Result for this patient: none detected"],
    ["Specimen (FFPE tissue) was negative for", ...genes],
    ["Specimen: tissue; negative:", ...genes],
    ["Negative", "Biomarkers:", "Report date: 2027-01-08", ...genes],
    ["Negative", "Biomarkers:", "Report date: 2027-01-08", "KRAS G12C detected"],
    ["Not detected", "Specimen: tissue", ...genes],
    [...genes, "Specimen: tissue", "Report date: 2027-01-08", "None of the above detected"],
    ["Specimen: tissue, EGFR L858R, KRAS G12C", "were not detected."],
    ["ECOG 1, EGFR L858R, KRAS G12C", "not identified."],
    ["No mutation in EGFR L858R, BRAF V600E or", "KRAS G12C detected."],
    ["Neither EGFR L858R nor", "KRAS G12C detected."],
    ["No mutation in EGFR L858R,", "KRAS G12C detected."],
    ["No pathogenic change seen in:", "ECOG 1", ...genes],
    ["Sister's report:", "EGFR L858R detected"],
  ]) {
    const pdf = await readPdf(await pdfOf([[lines[0]], lines.slice(1)]), pdfjs);
    for (const f of [extractReportFromText(lines.join("\n")), extractFacts(pdf.pages, "List")]) {
      assert.equal(f.omittedIdentifiers, 0, lines.join("\n"));
      assert.deepEqual([...f.candidates, ...f.ambiguities.flatMap((a) => a.options)].filter((o) => o.detected), [], lines.join("\n"));
      assert.ok(f.unreadClinical.length, lines.join("\n"));
    }
  }
});

test("independent result rows retain their own calls and only the nearest non-identifying context", async () => {
  const lines = ["KRAS: not detected", "ALK: not detected", "Patient ID: OMIT-A", "", "DOB: 03/14/1961",
    "EGFR: exon 19 deletion", "Name: OMIT-B", "Patient MRN: OMIT-C", "Patient DOB: OMIT-D", "DOB: unknown", "", "TMB 4 mut/Mb"];
  const pdf = await readPdf(await pdfOf([lines.slice(0, 5), lines.slice(5)]), pdfjs);
  for (const f of [extractReportFromText(lines.join("\n")), extractFacts(pdf.pages, "List")]) {
    assert.doesNotMatch(JSON.stringify(f), /OMIT-|1961|DOB: unknown/);
    assert.equal(f.omittedIdentifiers, 4);
    assert.deepEqual(f.candidates.filter((o) => o.negative).map((o) => o.negative), ["KRAS", "ALK"]);
    const hits = f.candidates.filter((o) => o.detected);
    assert.deepEqual(hits.map((o) => o.detected), [{ gene: "EGFR", alteration: "exon19del" }]);
    assert.equal(hits[0].context.before.text, lines[1]);
    assert.equal(hits[0].context.after.text, lines.at(-1));
  }
  for (const input of ["Molecular Pathology Report\nEGFR L858R", "KRAS: not detected\nEGFR: L858R", "EGFR L858R\nTMB 4 mut/Mb", "Biomarkers\nEGFR L858R"]) {
    assert.deepEqual(confirmedPaste(input).profile.genomics.detected, [{ gene: "EGFR", alteration: "L858R" }]);
  }
  const conflict = extractReportFromText("Age 65\nEGFR: not detected\nEGFR: exon 19 deletion\nECOG 1");
  const hit = conflict.ambiguities[0].options.find((o) => o.detected);
  assert.equal(hit.context.before.text, "EGFR: not detected");
  assert.equal(hit.context.after.text, "ECOG 1");
  const grouped = extractReportFromText("Earlier specimen.\nEGFR L858R detected\nKRAS G12C detected\nReport date: 2027-01-08\nNone of the above detected.");
  assert.equal(grouped.candidates[1].context.lead.text, "Earlier specimen.");
  for (const c of grouped.candidates) assert.equal(c.context.tail.text, "None of the above detected.");
});

test("copy number shorthand keeps both calls together and preserves the exact count", async () => {
  for (const cn of ["CN 9", "CN=9", "CN: 9", "CN 9.25", "(CN 9)"]) {
    const text = "EGFR exon 19 deletion detected; MET amplification " + cn;
    const pdf = await readPdf(await pdfOf([[text]]), pdfjs);
    for (const f of [extractReportFromText(text), extractFacts(pdf.pages, "Lab")]) {
      assert.deepEqual(f.unread, []);
      assert.deepEqual(f.candidates.map((c) => c.detected), [
        { gene: "EGFR", alteration: "exon19del" },
        { gene: "MET", alteration: "amplification", copy_number: cn.match(/[\d.]+/)[0] },
      ]);
    }
  }
  for (const suffix of ["CN pending", "CN: 9?", "CN=9 not detected", "CN 9 - not detected", "CN=9 - pending"]) {
    assert.deepEqual(confirmedPaste("MET amplification " + suffix).profile.genomics.detected, [], suffix);
  }
  const separate = confirmedPaste("MET amplification CN 9\nEGFR: see addendum");
  assert.deepEqual(separate.profile.genomics.detected, [{ gene: "MET", alteration: "amplification", copy_number: "9" }]);
  assert.deepEqual(separate.found.unreadGenes, ["EGFR"]);
});

test("targeted negatives rule out covered variants only, across chart, trial lists and dossier", () => {
  const kras = screenedFrom(["KRAS G12C: not detected"], () => true);
  assert.deepEqual(kras.profile.genomics.tested_genes, ["KRAS"]);
  const { run } = kras.runs.find(({ offer }) => offer.nct === "NCT06248606");
  assert.equal(run.verdict, "conflict");
  assert.ok(kras.view.cover.ruledOut.some((r) => r.nct === "NCT06248606"));
  assert.match(rowReason(run), /G12C/);
  const card = present(run.conflicts[0]);
  assert.match(card.ledger.report, /G12C not detected/);
  assert.doesNotMatch(kras.said + JSON.stringify(card) + rowReason(run), /KRAS (?:is )?not (?:tested|on the tested panel)|KRAS · not on the panel/);
  for (const list of [["EGFR T790M: not detected"], ["Genes tested: EGFR", "EGFR T790M: not detected"], ["EGFR L858R, EGFR T790M: not detected"]]) {
    const egfr = screenedFrom(["Specimen: tissue", ...list], () => true);
    for (const nct of [...EGFR_TRIALS, "NCT06864624", "NCT03191149"]) {
      const { run } = egfr.runs.find(({ offer }) => offer.nct === nct);
      const variant = run.judged.find((j) => j.finding?.kind === "variant");
      assert.equal(variant.outcome, "unknown", nct);
      assert.doesNotMatch(JSON.stringify(present(variant)) + rowReason(run), /not tested|not on the panel|no alteration reported/);
    }
  }
  const found = extractReportFromText("KRAS: see addendum\nEGFR: see addendum");
  const typed = ["KRAS G12C not detected", "EGFR T790M not detected"].map((text) => manualOption("gene", text));
  const profile = profileFrom(found, allConfirmed(typed), { asOf: "2027-01-12" });
  assert.deepEqual(profile.genomics.unconfirmed_genes, []);
  const { offers, rulesets } = demoOffers();
  const screened = screenOffers(offers, rulesets, profile);
  assert.equal(screened.find(({ offer }) => offer.nct === "NCT06248606").run.verdict, "conflict");
  assert.equal(screened.find(({ offer }) => offer.nct === "NCT06864624").run.verdict, "unknown");
  const both = screenedFrom(["EGFR L858R; EGFR exon 19 deletion: negative"], () => true);
  assert.deepEqual(EGFR_TRIALS.flatMap(both.verdictOf), ["conflict", "conflict"]);
  assert.deepEqual(both.verdictOf("NCT06864624"), ["unknown"]);
});

test("common section labels retain clinical prose and unresolved drugs stay visible", () => {
  for (const prefix of ["HPI", "Assessment", "History", "Molecular", "Genomics", "Labs", "Oncology note"]) {
    const { profile } = confirmedPaste(prefix + ": 62 y/o female with stage IV lung adenocarcinoma");
    assert.equal(profile.facts.age?.value, "62", prefix);
    assert.equal(profile.tumor?.site, "lung", prefix);
  }
  const lines = ["Progressed on amivantamab 08/2026", "Prior docetaxel, 4 cycles", "4 cycles of docetaxel", "s/p docetaxel", "Docetaxel discontinued", "Second line of therapy unknown"];
  const { found, profile } = confirmedPaste(lines.join("\n"));
  assert.deepEqual(found.unreadClinical, lines);
  assert.deepEqual(profile.therapies.items, []);
  const partial = "HPI: 65 y/o female, progressed on amivantamab 08/2026";
  assert.deepEqual(extractReportFromText(partial).unreadClinical, [partial]);
  assert.equal(confirmedPaste("No available sample (tissue):").profile.facts.specimen, undefined);
});

test("hand entry accepts lab and history wording and resolves unread genes without bypassing open choices or missing pages", () => {
  for (const age of ["65 y/o", "65-year-old", "65"]) assert.equal(manualOption("age", age)?.facts.age.value, "65");
  for (const text of ["Progressed on osimertinib", "osimertinib (progression)", "osimertinib"]) {
    const entered = manualOption("therapy", text);
    assert.equal(entered?.therapy.agent, "osimertinib");
    assert.equal(entered.therapy.outcome, text === "osimertinib" ? undefined : "progression");
  }
  for (const text of ["EGFR p.E746_A750del (exon 19)", "EGFR p.E746_A750del, exon 19, VAF 34%"]) {
    assert.equal(manualOption("gene", text)?.detected.alteration, "exon19del");
  }
  for (const text of ["EGFR p.E746_A750del (exon 20)", "EGFR c.2369C>T p.L858R", "EGFR p.E746_A750del (exon 19), VAF 101%"]) assert.equal(manualOption("gene", text), null);
  const found = extractReportFromText("EGFR: see addendum");
  for (const text of ["EGFR exon 19 deletion", "EGFR not detected"]) {
    const entered = manualOption("gene", text);
    const confirmed = allConfirmed([entered]);
    const profile = profileFrom(found, confirmed, { asOf: "2027-01-12" });
    assert.deepEqual(profile.genomics.unconfirmed_genes, []);
    const { offers, rulesets } = demoOffers();
    const runs = screenOffers(offers, rulesets, profile);
    assert.doesNotMatch(JSON.stringify(runs), /EGFR result (?:is )?not confirmed/);
    const ambiguous = extractReportFromText("EGFR: see addendum\nEGFR L858R\nEGFR negative");
    const truncated = extractFacts(report("EGFR: see addendum"), "long.pdf", 14);
    for (const other of [ambiguous, truncated]) assert.deepEqual(profileFrom(other, confirmed, { asOf: "2027-01-12" }).genomics.unconfirmed_genes, ["EGFR"]);
    confirmed.clear();
    assert.deepEqual(profileFrom(found, confirmed, { asOf: "2027-01-12" }).genomics.unconfirmed_genes, ["EGFR"]);
  }
});

test("a shared qualifier that cannot be interpreted leaves the entire gene list for review", () => {
  for (const tail of [": pending", ": not assessed", ": NEGATIVE (0%)", " (not detected) by PCR", " (not detected). Other genes pending."]) {
    const line = "EGFR L858R, KRAS G12C" + tail;
    const { found, profile } = confirmedPaste(line);
    assert.deepEqual(profile.genomics.detected, [], line);
    assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR", "KRAS"], line);
    assert.deepEqual(found.unreadClinical, [line]);
  }
  const mixed = confirmedPaste("EGFR L858R detected, KRAS G12C: negative");
  assert.deepEqual(mixed.profile.genomics.detected, [{ gene: "EGFR", alteration: "L858R" }]);
  assert.deepEqual(mixed.profile.genomics.negative, [{ gene: "KRAS", alteration: "G12C" }]);
});

test("eGFR presents a missing method consistently on confirmation, chart and screening", () => {
  const { found, said, runs } = screenedFrom(["eGFR 58 mL/min/1.73m2"], () => true);
  assert.match(found.candidates[0].display, /method not stated/);
  assert.match(said, /eGFR 58 mL\/min\/1\.73 m² · method not stated/);
  const label = runs.flatMap(({ run }) => run.judged).map((j) => j.why).join(" ");
  assert.match(label, /method not stated/);
  assert.doesNotMatch(label, /unspecified/);
});
