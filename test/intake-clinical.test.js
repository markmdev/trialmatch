import { test } from "node:test";
import assert from "node:assert/strict";
import { extractFacts, extractReportFromText, manualOption, manualText, readPdf } from "../vault/intake.js";
import { factView } from "../vault/dossier-text.js";
import { confirmedPaste, pdfjs, pdfOf, report, screenedFrom } from "./intake-support.js";

const RESULTS = [
  ["EGFR: L858R", "EGFR", "L858R"],
  ["EGFR: exon 19 deletion", "EGFR", "exon19del"],
  ["KRAS: G12C", "KRAS", "G12C"],
];

test("standalone clinical headers leave the next mutation readable across blank lines in paste and PDF", async () => {
  for (const header of ["", "Stage: IV", "Stage IV", "Stage IIIB", "TNM: T2N2M1b", "Date: 24 Nov 2026",
    "PD-L1: 60%", "PD-L1 TPS 60%", "Diagnosis: Non-small cell lung cancer, stage IV",
    "Patient ID: SAMPLE-55", "Report date: 2026-11-24"]) {
    for (const gap of [[], [""]]) {
      for (const [line, gene, alteration] of RESULTS) {
        const rows = ["ECOG performance status: 1", "", header, ...gap, line];
        const text = rows.join("\n");
        const pdf = await readPdf(await pdfOf([rows]), pdfjs);
        assert.ok(pdf.ok);
        for (const f of [extractReportFromText(text), extractFacts(pdf.pages, "Report")]) {
          const hits = f.candidates.filter((c) => c.detected);
          assert.deepEqual(hits.map((c) => c.detected), [{ gene, alteration }], text);
          assert.equal(hits[0].source.text, line);
          assert.deepEqual(f.unreadGenes, []);
          assert.doesNotMatch(JSON.stringify(f), /SAMPLE-55/);
        }
      }
    }
  }
  const { runs } = screenedFrom(["Stage: IV", "EGFR: L858R", "Hgb 8.1 g/dL"], () => true);
  assert.equal(runs.find((r) => r.offer.nct === "NCT06864624").run.verdict, "conflict");
});

const COMMON = ["KRAS G12C mutation detected", "EGFR: positive (L858R)", "EGFR p.Leu858Arg 32% VAF", "ALK: positive"];

test("molecular results keep their individual calls, quotes and manual round trips", () => {
  for (const [i, line] of COMMON.entries()) {
    for (const f of [extractReportFromText(line), extractFacts(report(line), "Report")]) {
      assert.deepEqual(f.unread, [], line);
      assert.equal(f.candidates.length, 1, line);
      const c = f.candidates[0];
      assert.equal(c.display, ["KRAS G12C", "EGFR L858R", "EGFR L858R", "ALK positive"][i]);
      assert.equal(c.source.text, line);
      assert.ok(c.detected);
      assert.deepEqual(manualOption("gene", manualText(c)).detected, c.detected);
    }
  }
  const { profile } = confirmedPaste("Molecular: KRAS G12C mutation detected. EGFR: positive (L858R).");
  assert.deepEqual(profile.genomics.detected, [{ gene: "KRAS", alteration: "G12C" }, { gene: "EGFR", alteration: "L858R" }]);
  const alk = confirmedPaste("ALK: positive").profile;
  assert.ok(factView(alk).some((fact) => fact.display === "ALK positive"));
  assert.doesNotMatch(JSON.stringify(factView(alk)), /ALK result not confirmed/);
  assert.ok(!alk.genomics.detected.some((d) => d.alteration === "fusion"));
});

test("qualifiers survive neutral metadata, explicit calls and new clinical phrasing", () => {
  for (const qualifier of ["Not tested:", "Untested:", "Pending:", "Family history:", "Suspected:", "Rule out:", "Negative:", "Wild-type:", "Prior:", "Hypothesis:", "Family history", "Not tested", "Specimen: pending", "Report: negative for", "Stage IV, ruled out:", "Sample: sister's biopsy"]) {
    for (const line of [...RESULTS.map(([line]) => line), ...COMMON]) {
      for (const between of ["", "Stage: IV\n", "Report date: 2026-11-24\n", "Diagnosis: NSCLC\n"]) {
        const text = qualifier + "\n" + between + line;
        const f = extractReportFromText(text);
        assert.deepEqual([...f.candidates, ...f.ambiguities.flatMap((a) => a.options)].filter((c) => c.detected), [], text);
        assert.ok(f.unreadGenes.length, text);
      }
    }
  }
  for (const text of ["EGFR p.Leu858Arg 0% VAF", "EGFR p.Leu858Arg 120% VAF", "EGFR: positive (L858R) pending",
    "KRAS G12C mutation not detected", "No KRAS G12C mutation detected", "EGFR: positive (L858R), not confirmed",
    "ALK: not positive", "ALK: positive?", "EGFR: L858R\nStage IV\nNone detected", "Family history: KRAS G12C mutation detected. ALK: positive"]) {
    assert.deepEqual(extractReportFromText(text).candidates.filter((c) => c.detected), [], text);
  }
});

test("a progression date does not invent a treatment end or washout date", () => {
  const text = "Prior therapy: osimertinib, progression 18 Nov 2026";
  const { found, profile } = confirmedPaste(text);
  assert.deepEqual(found.unread, []);
  const [therapy] = profile.therapies.items;
  assert.equal(therapy.agent, "osimertinib");
  assert.equal(therapy.outcome, "progression");
  assert.equal(therapy.progression_date, "2026-11-18");
  assert.equal(therapy.end, undefined);
  assert.deepEqual(manualOption("therapy", manualText(found.candidates[0])).therapy, therapy);
  for (const line of [text.replace("18", "31"), text.replace("progression", "possible progression"), "No " + text, "Family history: " + text]) {
    assert.deepEqual(confirmedPaste(line).profile.therapies.items, [], line);
  }
});

test("lab sentences split at full stops, preserve the original line and leave unknown units unknown", () => {
  const labs = "Hemoglobin 12.1 g/dL. Platelets 230 x10^9/L. ANC 3.4 x10^9/L";
  const { found, profile } = confirmedPaste(labs);
  assert.deepEqual(found.unread, []);
  assert.deepEqual(profile.facts, { hemoglobin: { value: "12.1", unit: "g/dL", date: null },
    platelets: { value: "230", unit: "10^9/L", date: null }, anc: { value: "3.4", unit: "10^9/L", date: null } });
  assert.ok(found.candidates.every((c) => c.source.line === 1 && c.source.text === labs));
  const unitless = screenedFrom(["Hgb 8.1"], () => true);
  assert.deepEqual(unitless.profile.facts.hemoglobin, { value: "8.1", date: null });
  const checks = unitless.runs.flatMap((r) => r.run.judged).filter((j) => j.finding?.analyte === "hemoglobin");
  assert.ok(checks.length && checks.every((j) => j.outcome === "unknown"));
  assert.equal(manualOption("hemoglobin", "8.1"), null);
});

test("unsupported clinical lines stay visible for review even without any supported readings", () => {
  const notes = ["Stage: IV", "PD-L1 TPS 60%", "Brain metastases: untreated, symptomatic", "Interstitial lung disease: yes",
    "WBC", "Brain mets", "CNS metastases", "pneumonitis"];
  const f = extractReportFromText([...notes, "Page 1"].join("\n"));
  assert.deepEqual(f.unreadClinical, notes);
  assert.deepEqual(f.candidates, []);
});

function assertHeld(found, expected, text) {
  const values = [...found.candidates, ...found.ambiguities.flatMap((a) => a.options)];
  assert.deepEqual(values.filter((o) => o.detected), [], text);
  assert.deepEqual(found.unreadGenes.toSorted(), expected, text);
}

test("open-ended report headings never turn a list of variants into patient findings", () => {
  const headers = [
    "Sample: daughter's biopsy", "Specimen: maternal aunt", "Report: panel covers", "Stage IV cohort requires",
    "Sample: failed QC", "PD-L1 awaiting results", "Diagnosis: inconclusive", "Sample: biopsy",
    "Diagnosis: metastatic disease", "Specimen: lung", "Report: pathology", "Date: 31 Nov 2026",
    "Stage: IIIB eligibility", "Date: 24 Nov 2026 repeat required", "TNM: T2N2M1b panel includes",
    "PD-L1: 60% awaiting results", "PD-L1: 101%", "Stage: IV?", "TNM: T2N2M",
    "Specimen: daughter's tissue biopsy", "Diagnosis: NSCLC, panel covers",
  ];
  for (const header of headers) {
    for (const genes of [["EGFR: L858R"], ["KRAS: G12C"], ["EGFR: L858R", "KRAS: G12C"], ...COMMON.map((line) => [line])]) {
      const rows = [header, "", ...genes];
      const text = rows.join("\n");
      for (const f of [extractReportFromText(text), extractFacts(report(...rows), "Report")]) {
        assertHeld(f, genes.map((g) => g.split(/[: ]/)[0]), text);
      }
    }
  }
  const { runs } = screenedFrom(["Specimen: tissue", "Genes tested: EGFR, KRAS", headers[0], "EGFR: L858R"], () => true);
  assert.equal(runs.find((r) => r.offer.nct === "NCT06864624").run.verdict, "unknown");
});

test("negated, uncertain or incomplete sentences keep the entire gene line unresolved", () => {
  for (const text of [
    "EGFR L858R. KRAS G12C. None detected.", "KRAS G12C. EGFR L858R. Both not detected.",
    "EGFR L858R. KRAS negative.", "KRAS negative. EGFR L858R.",
    "EGFR L858R. KRAS G12C. Check original.", "EGFR L858R. KRAS pending.",
    "EGFR L858R. KRAS G12C. ECOG 1. No variants detected.",
    "KRAS G12C mutation detected. EGFR: positive (L858R). Neither confirmed.",
  ]) {
    for (const f of [extractReportFromText(text), extractFacts(report(text), "Report")]) {
      assertHeld(f, ["EGFR", "KRAS"], text);
      assert.deepEqual(f.unreadClinical, [text]);
    }
  }
});

test("explicit molecular calls respect prior qualifiers and trailing summaries", () => {
  for (const gene of COMMON) {
    for (const head of ["Patient: negative for", "Eligible if", "Negative biomarkers", "No evidence of", "Panel not run", "Testing pending", "Assay includes", "Untested", "Patient: family history", "Family history: sister's report"]) {
      const f = extractReportFromText(head + "\nStage: IV\n" + gene);
      assert.deepEqual(f.candidates.filter((c) => c.detected), [], head + " / " + gene);
    }
    for (const tail of ["Not detected.", "Family history only.", "Testing pending."]) {
      const f = extractReportFromText(gene + "\n" + tail);
      assert.deepEqual(f.candidates.filter((c) => c.detected), [], gene + " / " + tail);
    }
  }
});
