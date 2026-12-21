import { test } from "node:test";
import assert from "node:assert/strict";
import { CASES } from "../vault/cases.js";
import * as pdfLib from "pdf-lib";
import { caseTag, dossierFacts, dossierIntro, dossierView, intakeStop } from "../vault/dossier-text.js";
import { buildDossier } from "../vault/dossier.js";
import { extractReportFromText, linesOf, manualOption, profileFrom } from "../vault/intake.js";
import { screenOffers } from "../vault/screening.js";
import { demoOffers } from "./support.js";

const USER_FILE = "Jane Roe pathology 2026-11-24.pdf";
const TM0412 = CASES["TM-0412"];
const imported = { ...CASES["TM-0412"], id: "imported", label: "Imported report", source: USER_FILE, fixture: false };

test("a report that has no usable text points to a text-based export, never to manual fields that do not exist", () => {
  for (const kind of ["no-text", "protected", "damaged"]) {
    const message = intakeStop(kind, "This PDF could not be read (InvalidPDFException).");
    assert.match(message, /text-based PDF/, kind);
    assert.doesNotMatch(message, /by hand|manual/i, kind);
  }
});

test("only fixture cases and bundled samples are labelled synthetic; a file the visitor chose is not", () => {
  assert.equal(caseTag(CASES["TM-0412"]), "Synthetic · not a patient");
  assert.equal(caseTag({ ...imported, fixture: true }), "Synthetic · not a patient");
  assert.doesNotMatch(caseTag(imported), /synthetic/i);
  assert.doesNotMatch(dossierIntro(imported, "2026-12-02T10:00:00Z").join("\n"), /synthetic/i);
  assert.match(dossierIntro(CASES["TM-0412"], "2026-12-02T10:00:00Z").join("\n"), /SYNTHETIC, not a patient/);
});

test("the dossier names the source file once, says so plainly, and keeps it out of every fact line", () => {
  const intro = dossierIntro(imported, "2026-12-02T10:00:00Z").join("\n");
  assert.match(intro, /Rename the file/);
  assert.ok(!intro.includes(USER_FILE));
  for (const profile of [imported, TM0412]) {
    const [source, ...rest] = dossierFacts(profile);
    assert.equal(source, `Source: ${profile.source}`);
    assert.ok(rest.every((fact) => !fact.includes(profile.source)));
  }
});

test("a pasted report credits confirmed text and has no source file or rename instruction", () => {
  const intro = dossierIntro({ ...imported, pasted: true });
  assert.deepEqual(intro, ["Imported report. Values were read from pasted report text in this browser and confirmed by the person who exported this dossier."]);
  assert.doesNotMatch(intro.join("\n"), /Source file name|Rename the file/);
  assert.equal(dossierIntro(imported)[0], "Imported report. Values were read from a PDF in this browser and confirmed by the person who exported this dossier.");
});

test("the dossier's confirmed facts include the diagnosis the tumor check used", () => {
  const facts = dossierFacts(CASES["TM-0412"]);
  assert.ok(facts.some((f) => /^Diagnosis NSCLC/.test(f)), facts.join(" | "));
  assert.ok(facts.some((f) => /^CrCl 54/.test(f)));
});

test("every confirmed fact reaches the dossier with its unit, including sex, weight and specimen", () => {
  const found = extractReportFromText("Sex: female\nWeight: 62 kg\nSpecimen: tissue");
  const confirmed = new Map(found.candidates.map((c) => [c.id, c]));
  assert.equal(confirmed.size, 3);
  const profile = { ...profileFrom(found, confirmed, { asOf: "2027-01-12" }), id: "imported", pasted: true };
  const facts = dossierFacts(profile);
  for (const line of ["Sex female", "Weight 62 kg", "Specimen tissue"]) assert.ok(facts.includes(line), `${line} missing from: ${facts.join(" | ")}`);

  const full = dossierFacts(CASES["TM-0412"]).join(" | ");
  for (const key of Object.keys(CASES["TM-0412"].facts)) assert.match(full, new RegExp(`(^| \\| )${LABEL[key]} `), key);
  const extra = dossierFacts({ ...CASES["TM-0412"], facts: { ...CASES["TM-0412"].facts, wbc: { value: "6.2", unit: "10^9/L" } } });
  assert.ok(extra.some((f) => f.startsWith("WBC 6.2 ×10⁹/L")), extra.join(" | "));
});

const LABEL = { age: "Age", sex: "Sex", weight: "Weight", ecog: "ECOG", creatinine: "Creatinine", crcl: "CrCl", anc: "ANC", platelets: "Platelets", hemoglobin: "Hb", bilirubin: "Bilirubin", specimen: "Specimen" };

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const AVAILABILITY = "As published by the centers on 2 Dec 2026. Not re-checked before this export.";

async function dossierPages(profile, generatedAt = "2026-12-02T10:00:00Z", { includeUnchecked, inspect } = {}) {
  const { offers, rulesets } = demoOffers();
  const view = dossierView({ profile, runs: screenOffers(offers, rulesets, profile), generatedAt, receipt: AVAILABILITY, includeUnchecked });
  const task = pdfjs.getDocument({ data: await buildDossier(view, pdfLib), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    inspect?.(items);
    pages.push(linesOf([{ page: n, items: items.map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width })) }]).map((l) => l.text));
  }
  await task.destroy();
  return pages;
}

test("the dossier opens on a one-page summary: plain title, simulated-availability banner, cohorts to discuss first, then each ruled-out trial by its hardest conflict", async () => {
  const pages = await dossierPages(TM0412, "2027-01-12T10:00:00Z");
  const cover = pages[0].join("\n");
  assert.match(cover, /Clinical Trial Pre-Screen Dossier/);
  assert.doesNotMatch(cover, /Executive Summary|Prepared receipt|no agent called/);
  assert.match(cover, /Simulated center availability\. Not a real referral or appointment\./);
  assert.match(cover, /SYNTHETIC, not a patient/);
  assert.ok(cover.includes(`Center availability  ${AVAILABILITY}`), cover);
  const at = (nct) => cover.indexOf(nct);
  const discuss = ["NCT07100080", "NCT07087223"];
  const ruledOut = ["NCT06908304", "NCT06864624", "NCT03191149", "NCT06248606", "NCT06106802", "NCT04780568"];
  for (const nct of [...discuss, ...ruledOut]) assert.ok(at(nct) >= 0, nct);
  assert.ok(Math.max(...discuss.map(at)) < Math.min(...ruledOut.map(at)), cover);
  const thio = pages[0].find((l) => l.includes("NCT06908304"));
  assert.match(thio, /osimertinib/i);
  assert.doesNotMatch(thio, /CrCl/);
  assert.match(pages[1][0], /Appendix/);
});

test("every date on the cover is written one way, day month year, and the page never mixes in an ISO date", async () => {
  const cover = (await dossierPages(TM0412, "2027-01-12T10:00:00Z"))[0];
  assert.ok(cover.includes("Screened  12 Jan 2027 (case as of 2 Dec 2026)"), cover.join("\n"));
  assert.ok(cover.includes("Report values dated  24 Nov 2026"), cover.join("\n"));
  assert.doesNotMatch(cover.join("\n"), /\d{4}-\d{2}-\d{2}/);
  const sameDay = (await dossierPages(TM0412))[0].join("\n");
  assert.match(sameDay, /Screened  2 Dec 2026\n/);
  assert.doesNotMatch(sameDay, /case as of/);
});

test("the ruled-out trials are one aligned row each: study, trial, center and cohort, then the report value against the protocol", async () => {
  const { offers, rulesets } = demoOffers();
  const view = dossierView({ profile: TM0412, runs: screenOffers(offers, rulesets, TM0412), generatedAt: "2027-01-12T10:00:00Z", receipt: AVAILABILITY });
  const task = pdfjs.getDocument({ data: await buildDossier(view, pdfLib), isEvalSupported: false, verbosity: 0 });
  const { items } = await (await (await task.promise).getPage(1)).getTextContent();
  await task.destroy();
  const x = (text) => items.filter((i) => i.str === text).map((i) => Math.round(i.transform[4]));
  assert.equal(view.cover.ruledOut.length, 6);
  const studies = view.cover.ruledOut.map((e) => x(e.nct).at(-1));
  assert.equal(new Set(studies).size, 1, `study column starts at ${studies}`);
  const reports = view.cover.ruledOut.map((e) => items.find((i) => i.str === e.conflict.report.split(" ")[0] || i.str.startsWith(e.conflict.report.slice(0, 12))));
  assert.ok(reports.every(Boolean));
  assert.equal(new Set(reports.map((i) => Math.round(i.transform[4]))).size, 1);
  assert.ok(Math.round(reports[0].transform[4]) > studies[0] + 300);
});

test("a compact clinical packet contains every checked outcome, with a full protocol appendix on request", async () => {
  for (const id of ["TM-0412", "TM-0413"]) {
    const pages = await dossierPages(CASES[id]);
    const text = pages.flat().join("\n");
    assert.ok(pages.length <= 5, `${id} has ${pages.length} pages`);
    for (const page of pages.slice(2)) assert.match(page[0], /^NCT\d{8} (?:-|· .* · continued)/);
    assert.doesNotMatch(text, /\^|\d{4}-\d{2}-\d{2}|\becog\b|\*+ |\(source:|Prepared locally|offers screened/);
    assert.match(text, /10 cohorts screened here/);
    assert.match(text, /from 24 Nov 2026/);
    assert.doesNotMatch(text, /\b1 slots\b|(?:Inclusion|Exclusion): "/);
    assert.match(text, /\b1 slot\b/);
    assert.equal(text.split(CASES[id].source).length - 1, 1);
    const { offers, rulesets } = demoOffers();
    const runs = screenOffers(offers, rulesets, CASES[id]);
    const unchecked = runs.reduce((n, { run }) => n + run.unchecked.length, 0);
    const checked = runs.reduce((n, { run }) => n + run.clears.length + run.unknowns.length + run.conflicts.length, 0);
    assert.equal(pages.flat().filter((l) => /^(Conflict|Checked, no conflict|Borderline lab|Needs oncologist check):/.test(l)).length, checked);
    const counts = [...text.matchAll(/Not checked by TrialMatch: (\d+) protocol clause/g)].map((m) => Number(m[1]));
    assert.doesNotMatch(text, /full appendix/i);
    const pointers = [...text.matchAll(/ClinicalTrials\.gov\s+\((NCT\d{8})\)/g)].map((m) => m[1]);
    assert.deepEqual(pointers.sort(), runs.map(({ offer }) => offer.nct).sort());
    assert.equal(counts.length, runs.length);
    assert.equal(counts.reduce((sum, n) => sum + n, 0), unchecked);
    const full = await dossierPages(CASES[id], undefined, { includeUnchecked: true });
    assert.ok(full.length > pages.length);
    assert.equal(full.flat().filter((l) => /^(Inclusion|Exclusion): "/.test(l)).length, unchecked, id);
    assert.doesNotMatch(full.flat().join("\n"), /\^|\d{4}-\d{2}-\d{2}|\becog\b|"\*+ /);
  }
});

test("dossier exponents are smaller raised digits on the same measurement, never baseline digits or carets", async () => {
  const profile = { ...TM0412, facts: { ...TM0412.facts, platelets: { value: "182000", unit: "/mm3" }, egfr_rate: { value: "72", unit: "mL/min/1.73m2" } } };
  const raised = new Set();
  await dossierPages(profile, undefined, { inspect(items) {
    for (const [i, item] of items.entries()) {
      if (!/^(?:ANC .*×10|Platelets .*\/mm|eGFR .* m)$/.test(item.str)) continue;
      const digit = items[i + 1];
      assert.ok(digit.transform[5] > item.transform[5] + item.height * 0.25);
      assert.ok(digit.height < item.height * 0.75);
      raised.add(digit.str);
    }
  } });
  assert.deepEqual([...raised].sort(), ["2", "3", "9"]);
});

test("the pasted packet accounts for skipped lines and hand-entered facts without exposing skipped text", async () => {
  const found = extractReportFromText("Name: Marker\nMRN: Marker\nEGFR pending\nUnrelated Marker\nANC 3.4 K/uL");
  const manual = [["age", 65], ["diagnosis", "NSCLC"], ["therapy", "osimertinib"], ["gene", "KRAS G12C"], ["gene", "ALK not detected"], ["hemoglobin", "118 g/L"]].map((pair) => manualOption(...pair));
  const confirmed = new Map([...found.candidates, ...manual].map((c) => [c.id, c]));
  const profile = { ...profileFrom(found, confirmed, { asOf: "2027-01-12" }), id: "imported", pasted: true, source: "Pasted report" };
  const pages = await dossierPages(profile);
  const cover = pages[0].join("\n");
  assert.match(cover, /2 lines in the report text were not read/);
  assert.match(cover, /2 patient-identifier lines were skipped/);
  assert.match(cover, /Not open at the site/);
  assert.match(pages[1][0], /Appendix/);
  const text = pages.flat().join("\n");
  assert.equal(text.split("Entered by hand").length - 1, manual.length);
  assert.match(text, /Hb 118 g\/L · Entered by hand/);
  assert.match(text, /No confirmed ECOG performance status/);
  assert.doesNotMatch(text, /Marker|ecog|\*+ |\d{4}-\d{2}-\d{2}/);
});

test("a damaged document offers one recovery path", () => {
  const message = intakeStop("unreadable", "This PDF could not be read. Paste the report text instead.");
  assert.match(message, /Paste the report text/);
  assert.doesNotMatch(message, /Ask the lab/);
});

test("comparison signs in TrialMatch's own sentences print as real glyphs, never spelled >= or <=, and no character is dropped", async () => {
  const pages = await dossierPages(TM0412);
  const own = [...pages[0], ...pages.flat().filter((l) => /^(Conflict|Borderline lab|Checked, no conflict|Needs oncologist check):/.test(l))].join("\n");
  assert.match(own, /below the ≥ 60 mL\/min limit/);
  assert.match(own, /meets ≤ 1\.5 × ULN/);
  assert.doesNotMatch(own, />=|<=|->/);
  assert.doesNotMatch(pages.flat().join("\n"), /\?{2,}|\uFFFD/);
});

test("the exported packet preserves the scope of negative lists in both facts and eligibility checks", async () => {
  const found = extractReportFromText("Specimen: tissue\nPertinent negatives: EGFR L858R, KRAS G12C, BRAF V600E");
  const confirmed = new Map(found.candidates.map((c) => [c.id, c]));
  const profile = { ...profileFrom(found, confirmed, { asOf: "2027-01-12" }), id: "imported", pasted: true };
  const pages = await dossierPages(profile);
  const text = pages.flat().join(" ").replace(/\s+/g, " ");
  assert.match(pages[0].join(" "), /Adagrasib.*KRAS G12C not detected/);
  assert.match(text, /Conflict: KRAS G12C not detected/);
  assert.match(text, /EGFR exon 19 deletion not confirmed/);
  assert.match(text, /EGFR exon 20 insertion not confirmed/);
  assert.doesNotMatch(text, /KRAS (?:is )?not (?:tested|on the tested panel)|(?:L858R|G12C|V600E) documented|full appendix/i);
});
