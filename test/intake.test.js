import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { dossierIntro, intakeStop, pagesNote } from "../vault/dossier-text.js";
import { PAGE_LIMIT, extractFacts, profileFrom, readPdf } from "../vault/intake.js";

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
  const unset = profileFrom(found.candidates, { asOf: "2027-01-12" });
  assert.equal(unset.facts.age, undefined);
  assert.equal(unset.facts.creatinine, undefined);
  for (const pick of [0, 1]) {
    const confirmed = [...found.candidates, ...found.ambiguities.map((a) => a.options[pick])];
    const profiles = orders(confirmed).map((order) => profileFrom(order, { asOf: "2027-01-12" }));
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
