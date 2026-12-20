import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { dossierIntro, dossierView, intakeStop, pagesNote } from "../vault/dossier-text.js";
import { PAGE_LIMIT, extractFacts, profileFrom, readPdf } from "../vault/intake.js";
import { present, screenOffers, summarize } from "../vault/screening.js";
import { allConfirmed, demoOffers } from "./support.js";

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const report = (...rows) => [{ page: 1, items: rows.map((str, i) => ({ str, x: 56, y: 700 - i * 26, w: 300 })) }];
const twoPages = (first, second) => [...report(...first), { page: 2, items: second.map((str, i) => ({ str, x: 56, y: 700 - i * 26, w: 300 })) }];

async function pdfOf(pages) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = pdf.addPage([612, 792]);
    lines.forEach((text, i) => page.drawText(text, { x: 56, y: 740 - i * 26, size: 11, font }));
  }
  return new Uint8Array(await pdf.save());
}

const orders = (list) => (list.length <= 1 ? [list] : list.flatMap((item, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [item, ...rest])));

test("a PDF longer than the page limit says how many pages were read and that the rest were not parsed", async () => {
  const pages = [["Age: 57"], ...Array.from({ length: PAGE_LIMIT - 1 }, (_, i) => [`Filler page ${i + 2}`]), ["Hemoglobin: 9.1 g/dL"]];
  const read = await readPdf(await pdfOf(pages), pdfjs);
  assert.equal(read.ok, true);
  assert.equal(read.pages.length, PAGE_LIMIT);
  assert.equal(read.pagesTotal, PAGE_LIMIT + 1);
  const note = pagesNote({ read: read.pages.length, total: read.pagesTotal });
  assert.match(note, new RegExp(`first ${PAGE_LIMIT} of ${PAGE_LIMIT + 1} pages`));
  assert.match(note, /not parsed/);
  assert.ok(!extractFacts(read.pages, "long.pdf").candidates.some((c) => c.facts?.hemoglobin));
  const intro = dossierIntro({ id: "imported", label: "Imported report", source: "long.pdf", pages: { read: read.pages.length, total: read.pagesTotal } }, "2026-12-02T10:00:00Z").join("\n");
  assert.ok(intro.includes(note), intro);
});

test("a PDF within the page limit carries no truncation note", async () => {
  const read = await readPdf(await pdfOf(Array.from({ length: PAGE_LIMIT }, (_, i) => [`Page ${i + 1}`, "Age: 57"])), pdfjs);
  assert.equal(read.pagesTotal, PAGE_LIMIT);
  assert.equal(pagesNote({ read: read.pages.length, total: read.pagesTotal }), null);
  assert.doesNotMatch(dossierIntro({ id: "imported", label: "Imported report", source: "short.pdf", pages: { read: PAGE_LIMIT, total: PAGE_LIMIT } }, "2026-12-02T10:00:00Z").join("\n"), /not parsed/);
});

test("two different values for one field become one explicit choice, never two confirmable values", () => {
  const found = extractFacts(twoPages(["Age: 57", "Sex: female", "ECOG performance status: 1"], ["Age: 62", "Platelets: 210 x10^9/L"]), "x.pdf");
  assert.ok(!found.candidates.some((c) => c.facts?.age), "age must not be a plain candidate");
  const ages = found.ambiguities.filter((a) => a.options.some((o) => o.facts?.age));
  assert.equal(ages.length, 1);
  assert.deepEqual(ages[0].options.map((o) => o.facts.age.value), ["57", "62"]);
  assert.deepEqual(ages[0].sources.map((s) => s.page), [1, 2]);
  assert.equal(new Set(found.candidates.map((c) => Object.keys(c.facts ?? {})[0]).filter(Boolean)).size, found.candidates.filter((c) => c.facts).length);
});

test("the profile built from confirmed values does not depend on the order they were confirmed in", () => {
  const found = extractFacts(twoPages(
    ["Report date: 2027-01-08", "Age: 57", "Serum creatinine: 1.9 mg/dL (reference 0.7-1.2)", "Treatment history complete: yes", "ECOG performance status: 1"],
    ["Age: 62", "Serum creatinine: 1.4 mg/dL (reference 0.7-1.2)", "Treatment history complete: no", "ECOG performance status: 1"]), "x.pdf");
  assert.deepEqual(found.ambiguities.map((a) => a.options.length), [2, 2, 2]);
  assert.equal(found.candidates.filter((c) => c.facts?.ecog).length, 1);
  const unset = profileFrom(found, allConfirmed(found.candidates), { asOf: "2027-01-12" });
  assert.equal(unset.facts.age, undefined);
  assert.equal(unset.facts.creatinine, undefined);
  for (const pick of [0, 1]) {
    const confirmed = [...found.candidates.map((c) => [c.id, c]), ...found.ambiguities.map((a) => [a.id, a.options[pick]])];
    const profiles = orders(confirmed).map((order) => profileFrom(found, new Map(order), { asOf: "2027-01-12" }));
    for (const profile of profiles) assert.deepEqual(profile, profiles[0]);
    assert.equal(profiles[0].facts.age.value, ["57", "62"][pick]);
    assert.equal(profiles[0].therapies.history_complete, [true, false][pick]);
  }
});

test("a two-column row and a later line for the same field fold into a single choice", () => {
  const pages = [{ page: 1, items: [
    { str: "Serum creatinine (mg/dL)", x: 56, y: 700, w: 140 }, { str: "1.9", x: 330, y: 700, w: 20 }, { str: "1.2", x: 460, y: 700, w: 20 },
    { str: "Serum creatinine: 2.1 mg/dL", x: 56, y: 660, w: 200 },
    { str: "Platelets: 210 x10^9/L", x: 56, y: 620, w: 200 },
  ] }];
  const found = extractFacts(pages, "x.pdf");
  assert.equal(found.ambiguities.length, 1);
  assert.deepEqual(found.ambiguities[0].options.map((o) => o.facts.creatinine.value), ["1.9", "1.2", "2.1"]);
  assert.equal(found.ambiguities[0].sources.length, 2);
  assert.deepEqual(found.candidates.map((c) => Object.keys(c.facts)[0]), ["platelets"]);
});

test("a value repeated identically is offered once, and list-valued fields stay separate lines", () => {
  const found = extractFacts(twoPages(
    ["Age: 57", "EGFR: exon 19 deletion (E746_A750del)", "Treatment: osimertinib 2025-02-11 to 2026-12-19, ended for progression"],
    ["Age: 57", "MET: amplification, copy number 2.8", "Treatment: carboplatin 2024-01-10 to 2024-05-20, ended for completion"]), "x.pdf");
  assert.equal(found.ambiguities.length, 0);
  assert.equal(found.candidates.filter((c) => c.facts?.age).length, 1);
  assert.equal(found.candidates.filter((c) => c.detected).length, 2);
  assert.equal(found.candidates.filter((c) => c.therapy).length, 2);
});

test("two readings that differ only by date are told apart on the choice itself, and an undated one names its page", () => {
  const dated = extractFacts(twoPages(["Report date: 2026-11-18", "Serum creatinine: 1.9 mg/dL"], ["Report date: 2027-01-08", "Serum creatinine: 1.9 mg/dL"]), "x.pdf");
  assert.equal(dated.ambiguities.length, 1);
  assert.deepEqual(dated.ambiguities[0].options.map((o) => o.display), ["Serum creatinine 1.9 mg/dL (no reference range), 2026-11-18", "Serum creatinine 1.9 mg/dL (no reference range), 2027-01-08"]);
  assert.deepEqual(dated.ambiguities[0].options.map((o) => o.facts.creatinine.date), ["2026-11-18", "2027-01-08"]);

  const undated = extractFacts(twoPages(["Platelets: 210 x10^9/L"], ["Report date: 2027-01-08", "Platelets: 210 x10^9/L"]), "x.pdf");
  assert.deepEqual(undated.ambiguities[0].options.map((o) => o.display), ["Platelets 210 ×10⁹/L, undated, p1", "Platelets 210 ×10⁹/L, 2027-01-08"]);

  const different = extractFacts(twoPages(["Report date: 2026-11-18", "Serum creatinine: 1.9 mg/dL"], ["Report date: 2027-01-08", "Serum creatinine: 1.4 mg/dL"]), "x.pdf");
  assert.deepEqual(different.ambiguities[0].options.map((o) => o.display), ["Serum creatinine 1.9 mg/dL (no reference range)", "Serum creatinine 1.4 mg/dL (no reference range)"]);
});

test("a truncated PDF with no text on the pages read claims only those pages, never the whole file", async () => {
  const read = await readPdf(await pdfOf([...Array.from({ length: PAGE_LIMIT }, () => []), ["Age: 57"]]), pdfjs);
  assert.equal(read.textItems, 0);
  const pages = { read: read.pages.length, total: read.pagesTotal };
  const message = intakeStop("no-text", undefined, pages);
  assert.match(message, new RegExp(`^No text layer found in the first ${PAGE_LIMIT} pages`));
  assert.doesNotMatch(message, /This PDF has no text layer/);
  assert.match(intakeStop("no-text", undefined, { read: 3, total: 3 }), /^This PDF has no text layer \(a scan or photo\)/);
});

const PATHOLOGY = [
  "Report date: 2027-01-08", "Age: 62", "Diagnosis: Stage IV non-small cell lung cancer, adenocarcinoma", "ECOG performance status: 1",
  "Creatinine clearance (Cockcroft-Gault): 72 mL/min (actual body weight)", "Specimen: tissue (FFPE, right lower lobe)",
  "Genes tested: EGFR, KRAS, ALK, ROS1, MET, RET, BRAF, ERBB2", "EGFR: exon 19 deletion (E746_A750del)", "MET: amplification, copy number 2.8",
  "Treatment: osimertinib 2025-02-11 to 2026-12-19, ended for progression", "Treatment history complete: yes",
];
const EGFR_TRIALS = ["NCT07087223", "NCT07100080"];
const EGFR_NEGATIVE = /EGFR(?: was tested)?: no alteration reported/;

function screenedFrom(lines, keep, { pages = report(...lines), total } = {}) {
  const found = extractFacts(pages, "x.pdf", total);
  const profile = profileFrom(found, allConfirmed(found.candidates.filter(keep)), { asOf: "2027-01-12" });
  const { offers, rulesets } = demoOffers();
  const runs = screenOffers(offers, rulesets, profile);
  const view = dossierView({ profile, runs, generatedAt: "2027-01-12T10:00:00Z" });
  return { found, profile, runs, view, said: JSON.stringify(view), verdictOf: (nct) => runs.filter((r) => r.offer.nct === nct).map((r) => r.run.verdict) };
}

test("a positive EGFR finding left unconfirmed beside a confirmed panel is never screened as a documented negative", () => {
  const every = screenedFrom(PATHOLOGY, () => true);
  assert.deepEqual(EGFR_TRIALS.flatMap(every.verdictOf), ["unknown", "unknown"]);

  const withheld = screenedFrom(PATHOLOGY, (c) => c.detected?.gene !== "EGFR");
  assert.ok(withheld.profile.genomics.tested_genes.includes("EGFR"), "the panel the navigator confirmed still lists EGFR");
  assert.deepEqual(withheld.profile.genomics.detected.map((d) => d.gene), ["MET"]);
  assert.deepEqual(EGFR_TRIALS.flatMap(withheld.verdictOf), ["unknown", "unknown"]);
  const egfrChecks = withheld.runs.flatMap((r) => r.run.judged).filter((j) => j.finding?.kind === "variant" && j.finding.gene === "EGFR");
  assert.ok(egfrChecks.length >= 4);
  assert.deepEqual([...new Set(egfrChecks.map((j) => j.outcome))], ["unknown"]);
  assert.doesNotMatch(withheld.said, EGFR_NEGATIVE);
  assert.match(withheld.said, /The report's EGFR result is not confirmed/);
  assert.deepEqual(withheld.view.cover.ruledOut.filter((e) => EGFR_TRIALS.some((nct) => e.where.startsWith(nct))), []);
  assert.equal(summarize(withheld.runs).groups.discuss.filter((r) => EGFR_TRIALS.includes(r.offer.nct)).length, 2);
});

test("a gene on the confirmed panel with no result line in the report, or with a confirmed not-detected line, is still a documented negative", () => {
  const kras = screenedFrom(PATHOLOGY, (c) => c.detected?.gene !== "EGFR").runs.find((r) => r.offer.nct === "NCT06248606").run;
  assert.equal(kras.verdict, "conflict");
  assert.match(kras.conflicts.map((c) => c.why).join(" "), /KRAS was tested: no alteration reported; not KRAS G12C/);

  const negative = screenedFrom(PATHOLOGY.map((line) => (line.startsWith("EGFR:") ? "EGFR: not detected" : line)), () => true);
  assert.deepEqual(negative.profile.genomics.unconfirmed_genes, []);
  assert.deepEqual(EGFR_TRIALS.flatMap(negative.verdictOf), ["conflict", "conflict"]);
  assert.match(negative.said, EGFR_NEGATIVE);
});

test("an unconfirmed not-detected line, an unchosen two-column gene row and a gene line that could not be read all keep that gene unresolved", () => {
  const unticked = screenedFrom(PATHOLOGY.map((line) => (line.startsWith("EGFR:") ? "EGFR: not detected" : line)), (c) => c.negative !== "EGFR");
  assert.deepEqual(unticked.profile.genomics.unconfirmed_genes, ["EGFR"]);
  assert.deepEqual(EGFR_TRIALS.flatMap(unticked.verdictOf), ["unknown", "unknown"]);

  const unreadable = screenedFrom(PATHOLOGY.map((line) => (line.startsWith("EGFR:") ? "EGFR: p.L861Q (c.2582T>A)" : line)), () => true);
  assert.ok(unreadable.found.unread.some((line) => line.startsWith("EGFR:")));
  assert.deepEqual(unreadable.profile.genomics.unconfirmed_genes, ["EGFR"]);
  assert.doesNotMatch(unreadable.said, EGFR_NEGATIVE);

  const pages = [{ page: 1, items: [
    { str: "Genes tested: EGFR, KRAS", x: 56, y: 700, w: 200 },
    { str: "EGFR", x: 56, y: 660, w: 40 }, { str: "exon 19 deletion", x: 330, y: 660, w: 90 }, { str: "L858R", x: 460, y: 660, w: 40 },
  ] }];
  const found = extractFacts(pages, "x.pdf");
  assert.equal(found.ambiguities.length, 1);
  assert.deepEqual(profileFrom(found, allConfirmed(found.candidates), { asOf: "2027-01-12" }).genomics.unconfirmed_genes, ["EGFR"]);
  const chosen = new Map([...allConfirmed(found.candidates), [found.ambiguities[0].id, found.ambiguities[0].options[0]]]);
  assert.deepEqual(profileFrom(found, chosen, { asOf: "2027-01-12" }).genomics.unconfirmed_genes, []);
});

test("one confirmed EGFR finding beside a second, unconfirmed one documents the confirmed finding and nothing about the other", () => {
  const lines = [...PATHOLOGY, "EGFR: T790M"];
  const one = screenedFrom(lines, (c) => c.detected?.alteration !== "T790M");
  assert.deepEqual(one.profile.genomics.unconfirmed_genes, ["EGFR"]);
  assert.deepEqual(EGFR_TRIALS.flatMap(one.verdictOf), ["unknown", "unknown"]);
  const exon20 = one.runs.find((r) => r.offer.nct === "NCT03191149").run.judged.find((j) => j.finding?.kind === "variant");
  assert.equal(exon20.outcome, "unknown");
  assert.match(exon20.why, /The report's EGFR result is not confirmed/);
});

const WITHOUT_EGFR = PATHOLOGY.filter((line) => !line.startsWith("EGFR:"));
const withRow = (...cells) => [{ page: 1, items: [...report(...WITHOUT_EGFR)[0].items, ...cells.map(([str, x]) => ({ str, x, y: 300, w: str.length * 5 }))] }];

test("an EGFR result whose colon sits in its own cell, or that has no delimiter at all, is read as the EGFR finding and never as a negative", () => {
  for (const [name, pages] of [["colon cell", withRow(["EGFR:", 56], ["exon 19 deletion (E746_A750del)", 216])], ["no delimiter", withRow(["EGFR exon 19 deletion (E746_A750del)", 56])]]) {
    const read = screenedFrom([], () => true, { pages });
    assert.deepEqual(read.found.candidates.filter((c) => c.detected).map((c) => `${c.detected.gene} ${c.detected.alteration}`).sort(), ["EGFR exon19del", "MET amplification"], name);
    assert.deepEqual(read.profile.genomics.unconfirmed_genes, [], name);
    assert.deepEqual(EGFR_TRIALS.flatMap(read.verdictOf), ["unknown", "unknown"], name);
    const withheld = screenedFrom([], (c) => c.detected?.gene !== "EGFR", { pages });
    assert.deepEqual(EGFR_TRIALS.flatMap(withheld.verdictOf), ["unknown", "unknown"], name);
    assert.doesNotMatch(withheld.said, EGFR_NEGATIVE, name);
  }
});

test("a line that names a gene and is not read as that gene's result leaves the gene unresolved, whatever shape the line has", () => {
  const lines = (extra) => [...WITHOUT_EGFR, extra];
  for (const extra of ["Comment: an EGFR exon 19 deletion was identified by PCR", "EGFR exon 19 deletion reported by the referring laboratory", "Addendum EGFR see page 2", "Hemoglobin: 11.8 g/dL (EGFR pending)"]) {
    const read = screenedFrom(lines(extra), () => true);
    assert.deepEqual(read.profile.genomics.unconfirmed_genes, ["EGFR"], extra);
    assert.deepEqual(EGFR_TRIALS.flatMap(read.verdictOf), ["unknown", "unknown"], extra);
    assert.doesNotMatch(read.said, EGFR_NEGATIVE, extra);
  }
  for (const extra of ["Comment: met with the patient and discussed the result", "EGFR (CKD-EPI): 54 mL/min/1.73 m2"]) assert.deepEqual(screenedFrom(lines(extra), () => true).profile.genomics.unconfirmed_genes, [], extra);
  assert.deepEqual(screenedFrom(PATHOLOGY, () => true).profile.genomics.unconfirmed_genes, []);
});

test("when pages of the PDF were not read, no gene is negative without its own confirmed not-detected line; confirmed findings stand", () => {
  const whole = screenedFrom(WITHOUT_EGFR, () => true);
  assert.deepEqual(EGFR_TRIALS.flatMap(whole.verdictOf), ["conflict", "conflict"]);

  const cut = screenedFrom(WITHOUT_EGFR, () => true, { total: 13 });
  assert.deepEqual(cut.found.pages, { read: 1, total: 13 });
  assert.deepEqual(cut.profile.genomics.unconfirmed_genes, ["EGFR", "KRAS", "ALK", "ROS1", "MET", "RET", "BRAF", "ERBB2"]);
  assert.deepEqual(cut.profile.genomics.detected.map((d) => d.gene), ["MET"]);
  assert.deepEqual(EGFR_TRIALS.flatMap(cut.verdictOf), ["unknown", "unknown"]);
  assert.doesNotMatch(cut.said, /no alteration reported/);
  assert.notEqual(cut.verdictOf("NCT06248606")[0], "conflict");

  const stated = screenedFrom([...WITHOUT_EGFR, "KRAS: not detected", "EGFR: exon 19 deletion (E746_A750del)"], () => true, { total: 13 });
  assert.deepEqual(stated.profile.genomics.unconfirmed_genes, ["EGFR", "ALK", "ROS1", "MET", "RET", "BRAF", "ERBB2"]);
  assert.deepEqual(stated.verdictOf("NCT06248606"), ["conflict"]);
  assert.match(stated.said, /KRAS was tested: no alteration reported; not KRAS G12C/);
  assert.match(stated.said, /EGFR exon 19 deletion documented/);
});

test("with the specimen also unconfirmed, the tissue-only EGFR check still shows the unconfirmed result, never no alteration reported", () => {
  const read = screenedFrom(PATHOLOGY, (c) => c.detected?.gene !== "EGFR" && !c.facts?.specimen);
  const check = read.runs.find((r) => r.offer.nct === "NCT03191149").run.judged.find((j) => j.finding?.kind === "variant");
  assert.equal(check.outcome, "unknown");
  assert.match(check.why, /specimen type is not on file/);
  assert.equal(check.finding.unconfirmed, true);
  const view = present(check);
  assert.deepEqual([view.report.text, view.ledger.report], ["not confirmed", "EGFR: not confirmed"]);
  assert.doesNotMatch(JSON.stringify(view), /no alteration reported/);
});
