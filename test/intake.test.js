import { test } from "node:test";
import assert from "node:assert/strict";
import { dossierIntro, dossierView, intakeStop, pagesNote } from "../vault/dossier-text.js";
import { PAGE_LIMIT, kindOf, manualOption, manualText, extractFacts, extractReportFromText, profileFrom, readPdf, sourceLocation } from "../vault/intake.js";
import { present, rowReason, screenOffers, summarize } from "../vault/screening.js";
import { allConfirmed, demoOffers } from "./support.js";
import { pdfjs, report, twoPages, pdfOf, orders, PATHOLOGY, EGFR_TRIALS, EGFR_NEGATIVE, panel, screenedFrom, confirmedPaste } from "./intake-support.js";

test("pasting the same report as a PDF preserves four-decimal values, gene lines and confirmation choices", async () => {
  const lines = [
    "Report date: 2027-01-08", "Age: 61", "Hemoglobin: 11.8145 g/dL", "Absolute neutrophil count: 3.4842 x10^9/L",
    "Genes tested: EGFR, MET, KRAS", "EGFR exon 19 deletion (E746_A750del)", "MET: amplification, copy number 2.8",
    "KRAS: not detected", "Age: 62", "Comment: further testing requested",
  ];
  const name = "Lab report";
  const found = extractReportFromText(lines.join("\r\n"), name);
  const pdf = await readPdf(await pdfOf([lines]), pdfjs);
  const fromPdf = extractFacts(pdf.pages, name, pdf.pagesTotal);
  const withoutLocation = (report) => JSON.parse(JSON.stringify(report, (key, value) => ["id", "page"].includes(key) ? undefined : value));
  assert.deepEqual(withoutLocation(found), withoutLocation(fromPdf));
  assert.deepEqual(found.ambiguities[0].options.map((o) => o.facts.age.value), ["61", "62"]);
  assert.deepEqual(found.unread, [lines.at(-1)]);
  assert.deepEqual(found.candidates[0].source, { file: name, page: 0, line: 3, text: lines[2] });
  assert.equal(sourceLocation(found.candidates[0].source), "line 3");
  assert.equal(sourceLocation(fromPdf.candidates[0].source), "p1");
  const confirmed = allConfirmed(found.candidates.filter((c) => c.detected?.gene !== "EGFR"));
  const profile = profileFrom(found, confirmed, { asOf: "2027-01-12" });
  assert.deepEqual(profile.facts.hemoglobin, { value: "11.8145", unit: "g/dL", date: "2027-01-08" });
  assert.equal(profile.facts.anc.value, "3.4842");
  assert.equal(profile.facts.age, undefined);
  assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR"]);
  assert.deepEqual(profile.genomics.detected, [{ gene: "MET", alteration: "amplification", copy_number: "2.8" }]);
});

test("pasted table cells keep competing readings separate and unknown gene results unresolved", () => {
  const found = extractReportFromText("\nSerum creatinine (mg/dL)\t1.9000\t1.2000\rGenes tested: EGFR\nEGFR: see addendum");
  assert.equal(found.ambiguities[0].sources[0].file, "Pasted report");
  assert.deepEqual(found.ambiguities[0].options.map((o) => o.facts.creatinine.value), ["1.9000", "1.2000"]);
  assert.deepEqual(found.unread, ["EGFR: see addendum"]);
  const profile = profileFrom(found, allConfirmed(found.candidates), { asOf: "2027-01-12" });
  assert.equal(profile.facts.creatinine, undefined);
  assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR"]);
});

test("empty and unparseable pastes yield no confirmable values and preserve unread lines", () => {
  for (const text of ["", "  \r\n\t ", "free prose\nHemoglobin: pending"]) {
    const found = extractReportFromText(text);
    assert.deepEqual(found.candidates, []);
    assert.deepEqual(found.ambiguities, []);
    assert.deepEqual(found.unread, text.trim() ? ["free prose", "Hemoglobin: pending"] : []);
  }
});

test("a damaged PDF offers plain recovery with no parser exception name", async () => {
  const read = await readPdf(new TextEncoder().encode("%PDF-1.4\ncut short"), pdfjs);
  assert.equal(read.ok, false);
  assert.equal(read.kind, "unreadable");
  assert.match(read.reason, /could not be read.*paste the report text/i);
  assert.doesNotMatch(intakeStop(read.kind, read.reason), /InvalidPDFException|Exception|Error/);
});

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
  assert.deepEqual(dated.ambiguities[0].options.map((o) => o.display), ["Serum creatinine 1.9 mg/dL (no reference range), 18 Nov 2026", "Serum creatinine 1.9 mg/dL (no reference range), 8 Jan 2027"]);
  assert.deepEqual(dated.ambiguities[0].options.map((o) => o.facts.creatinine.date), ["2026-11-18", "2027-01-08"]);

  const undated = extractFacts(twoPages(["Platelets: 210 x10^9/L"], ["Report date: 2027-01-08", "Platelets: 210 x10^9/L"]), "x.pdf");
  assert.deepEqual(undated.ambiguities[0].options.map((o) => o.display), ["Platelets 210 ×10⁹/L, undated, p1", "Platelets 210 ×10⁹/L, 8 Jan 2027"]);

  const paste = extractReportFromText("Platelets: 210 x10^9/L\nReport date: 2027-01-08\nPlatelets: 210 x10^9/L");
  assert.match(paste.ambiguities[0].options[0].display, /undated, line 1$/);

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

test("four facts on one line have independent confirmation, the exact quote and the physical line number", () => {
  const quote = "NSCLC, EGFR exon 19 deletion, CrCl 54 mL/min, prior osimertinib";
  for (const line of [quote, quote.replaceAll(", ", "; "), "  " + quote + "  "]) {
    const { found, profile } = confirmedPaste("\r\n\n" + line);
    assert.deepEqual(found.unread, []);
    assert.equal(found.candidates.length, 4);
    assert.equal(new Set(found.candidates.map((c) => c.id)).size, 4);
    for (const c of found.candidates) assert.deepEqual(c.source, { file: "Pasted report", page: 0, line: 3, text: line });
    assert.equal(profile.tumor.histology, "nsclc");
    assert.deepEqual(profile.genomics.detected, [{ gene: "EGFR", alteration: "exon19del" }]);
    assert.deepEqual(profile.facts.crcl, { value: "54", unit: "mL/min", date: null });
    assert.deepEqual(profile.therapies.items, [{ agent: "osimertinib", class: "EGFR-TKI", generation: 3 }]);
    assert.equal(profile.therapies.history_complete, false);
  }
});

test("nine findings in a pathology note keep explicit units and leave absent units, dates and outcomes unset", () => {
  const rows = [
    "Final diagnosis: Lung, right lower lobe, core biopsy - adenocarcinoma, consistent with non-small cell lung carcinoma, stage IV.",
    "EGFR Exon 19 deletion (p.E746_A750del) - DETECTED",
    "Labs: Hb 11.6 g/dL, ANC 1.8; Platelets 145, Creatinine 1.2 mg/dL, CrCl 54 mL/min.",
    "ECOG PS 1", "Prior therapy: osimertinib.",
  ];
  const { found, profile } = confirmedPaste(rows.join("\n"));
  assert.equal(found.candidates.length, 9);
  assert.deepEqual(found.candidates.map((c) => c.source.line), [1, 2, 3, 3, 3, 3, 3, 4, 5]);
  assert.deepEqual(found.unread, []);
  assert.equal(profile.tumor.histology, "nsclc");
  assert.deepEqual(profile.genomics.detected, [{ gene: "EGFR", alteration: "exon19del", detail: "p.E746_A750del" }]);
  assert.deepEqual(profile.facts, {
    hemoglobin: { value: "11.6", unit: "g/dL", date: null },
    anc: { value: "1.8", date: null }, platelets: { value: "145", date: null },
    creatinine: { value: "1.2", unit: "mg/dL", date: null },
    crcl: { value: "54", unit: "mL/min", date: null }, ecog: { value: "1", date: null },
  });
  assert.equal(profile.therapies.items[0].agent, "osimertinib");
  assert.equal(profile.therapies.items[0].outcome, undefined);
  const { offers, rulesets } = demoOffers();
  const runs = screenOffers(offers, rulesets, profile);
  const counts = runs.flatMap((r) => r.run.judged).filter((j) => ["platelets", "anc"].includes(j.finding?.analyte));
  assert.ok(counts.length > 0);
  for (const check of counts) assert.equal(check.outcome, "unknown");
});

test("clinical labels work with or without a colon and avoid inventing a method or a tumor", () => {
  const { profile } = confirmedPaste("Stage IV NSCLC; ECOG: 1; Hgb 11.6 g/dL; CrCl: 54 mL/min; Cr 1.2 mg/dL; Plt 145 x10^9/L; Prior treatment: osimertinib");
  assert.equal(profile.tumor.histology, "nsclc");
  assert.equal(profile.facts.ecog.value, "1");
  assert.equal(profile.facts.hemoglobin.value, "11.6");
  assert.equal(profile.facts.crcl.method, undefined);
  assert.equal(profile.facts.creatinine.value, "1.2");
  assert.equal(profile.facts.platelets.unit, "10^9/L");
  assert.equal(profile.therapies.items[0].agent, "osimertinib");
  assert.equal(confirmedPaste("Lung adenocarcinoma").profile.tumor.site, "lung");
  for (const text of ["No prior osimertinib", "Prior therapy: none", "Diagnosis: no evidence of NSCLC", "Rule out NSCLC", "Possible lung adenocarcinoma", "No EGFR exon 19 deletion", "Prior therapy: constructor", "EGFR: exon 19 deletion, not detected"]) {
    const { profile } = confirmedPaste(text);
    assert.equal(profile.tumor, undefined, text);
    assert.deepEqual(profile.therapies.items, [], text);
    assert.deepEqual(profile.genomics.detected, [], text);
  }
});

test("named months and unambiguous numeric dates become exact calendar days for screening", () => {
  const { offers, rulesets } = demoOffers();
  for (const [value, iso] of [
    ["2027-01-08", "2027-01-08"], ["Jan 8, 2027", "2027-01-08"], ["8 Jan 2027", "2027-01-08"],
    ["January 8, 2027", "2027-01-08"], ["01/18/2027", "2027-01-18"], ["18/01/2027", "2027-01-18"],
    ["01/08/2027 (MM/DD/YYYY)", "2027-01-08"], ["29 Feb 2028", "2028-02-29"],
  ]) {
    const line = "Report date: " + value + ", Creatinine clearance (Cockcroft-Gault): 72 mL/min (actual body weight)";
    const { found, profile } = confirmedPaste(line);
    assert.equal(found.reportDate, iso, value);
    assert.equal(profile.facts.crcl.date, iso, value);
    assert.deepEqual(found.unread, []);
    assert.doesNotThrow(() => screenOffers(offers, rulesets, profile));
  }
});

test("an ambiguous or impossible report date clears an earlier date and stays visible for review", () => {
  for (const value of ["01/08/2027", "unknown", "Feb 29, 2027", "2027-02-30", "2027-13-01", "Jan 8, 2027?", ""]) {
    const line = "Report date: " + value;
    const { found, profile } = confirmedPaste("Report date: 2027-01-02\n" + line + "\nCrCl 54 mL/min");
    assert.equal(found.reportDate, null, value);
    assert.equal(profile.facts.crcl.date, null, value);
    assert.deepEqual(found.unread, [line]);
  }
});

test("negative and unresolved gene qualifiers never become a detected alteration", () => {
  for (const qualifier of ["not detected", "negative", "absent", "wild-type", "not found"]) {
    for (const line of ["EGFR: exon 19 deletion (" + qualifier + ")", "EGFR exon 19 deletion (p.E746_A750del) - " + qualifier.toUpperCase()]) {
      const read = screenedFrom([...panel, line], () => true);
      assert.deepEqual(read.profile.genomics.detected, [], line);
      assert.ok(read.found.candidates.some((c) => c.negative === "EGFR"), line);
      assert.deepEqual(read.profile.genomics.unconfirmed_genes, [], line);
      assert.match(read.said, EGFR_NEGATIVE);
    }
  }
  for (const qualifier of ["indeterminate", "equivocal", "pending", "not assessed", "cannot exclude"]) {
    const line = "EGFR: exon 19 deletion (" + qualifier + ")";
    const read = screenedFrom([...panel, line], () => true);
    assert.deepEqual(read.profile.genomics.detected, [], line);
    assert.deepEqual(read.found.unreadGenes, ["EGFR"], line);
    assert.doesNotMatch(read.said, EGFR_NEGATIVE);
  }
});

test("a gene is case-insensitive while renal eGFR readings never become genetic evidence", () => {
  for (const gene of ["egfr", "EgFr", "EGFR"]) {
    for (const separator of [": ", " "]) {
      const read = screenedFrom([...panel, gene + separator + "exon 19 deletion DETECTED"], () => true);
      assert.deepEqual(read.profile.genomics.detected, [{ gene: "EGFR", alteration: "exon19del" }]);
      assert.match(read.said, /EGFR exon 19 deletion documented/);
      const pending = screenedFrom([...panel, gene + separator + "see addendum"], () => true);
      assert.deepEqual(pending.found.unreadGenes, ["EGFR"]);
      assert.doesNotMatch(pending.said, EGFR_NEGATIVE);
    }
  }
  for (const line of ["eGFR 62 mL/min/1.73m2", "egfr: 62 mL/min/1.73 m²", "EGFR (CKD-EPI): 62 mL/min/1.73 m2"]) {
    const { found, profile } = confirmedPaste(line);
    assert.equal(profile.facts.egfr_rate.value, "62");
    assert.deepEqual(profile.genomics.tested_genes, []);
    assert.deepEqual(found.unreadGenes, []);
    if (!line.includes("CKD-EPI")) assert.equal(profile.facts.egfr_rate.method, "unspecified");
  }
  assert.deepEqual(confirmedPaste("eGFR: pending").found.unreadGenes, []);
  assert.deepEqual(confirmedPaste("Comment: egfr pending").found.unreadGenes, ["EGFR"]);
  assert.deepEqual(confirmedPaste("egfr: see addendum, KRAS G12C").found.unreadGenes, ["EGFR", "KRAS"]);
});

test("a panel with competing gene results requires a choice in either order, including on one line", () => {
  for (const pair of orders(["egfr: not detected", "EGFR exon 19 deletion"])) {
    for (const separator of ["\n", ", ", "; "]) {
      const { found, profile } = confirmedPaste([...panel, pair.join(separator)].join("\n"));
      assert.deepEqual(profile.genomics.detected, []);
      assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR"]);
      assert.equal(found.ambiguities.length, 1);
      const [choice] = found.ambiguities;
      assert.equal(choice.options.length, 2);
      assert.deepEqual(choice.sources.map((s) => s.line), [3, separator === "\n" ? 4 : 3]);
      for (const option of choice.options) {
        const picks = allConfirmed(found.candidates);
        picks.set(choice.id, option);
        const picked = profileFrom(found, picks, { asOf: "2027-01-12" });
        assert.deepEqual(picked.genomics.unconfirmed_genes, []);
        assert.deepEqual(picked.genomics.detected.map((d) => d.alteration), option.negative ? [] : ["exon19del"]);
        assert.ok(picked.genomics.tested_genes.includes("EGFR"));
      }
    }
  }
});

test("a qualifier or unread column cannot be detached from a gene to create a result", () => {
  for (const result of ["EGFR exon 19 deletion; not detected", "EGFR: exon 19 deletion (not negative)", "egfr\tpending\tnot detected", "EGFR\texon 19 deletion\tindeterminate"]) {
    const { profile } = confirmedPaste([...panel, result].join("\n"));
    assert.deepEqual(profile.genomics.detected, [], result);
    if (!result.includes(";")) assert.deepEqual(profile.genomics.unconfirmed_genes, ["EGFR"], result);
  }
  assert.equal(confirmedPaste("egfr\t62 mL/min/1.73m2").profile.facts.egfr_rate.value, "62");
});

test("incomplete or excessive-precision measurements never acquire a fabricated unit or break screening", () => {
  const { found, profile } = confirmedPaste("Cr 1.2\nCrCl 54.1234567890 mL/min\neGFR 62 mL/min/1.73m2");
  assert.deepEqual(found.unread, ["Cr 1.2", "CrCl 54.1234567890 mL/min"]);
  assert.deepEqual(Object.keys(profile.facts), ["egfr_rate"]);
  const { offers, rulesets } = demoOffers();
  const checks = screenOffers(offers, rulesets, profile).flatMap((r) => r.run.judged);
  assert.doesNotMatch(checks.map((j) => j.why).join("\n"), /undefined/);
});

test("prior treatment in a history sentence does not imply a date, line of therapy or progression", () => {
  for (const text of ["Prior therapy with osimertinib.", "Clinical history: prior osimertinib.", "Previously treated with osimertinib."]) {
    assert.deepEqual(confirmedPaste(text).profile.therapies.items, [{ agent: "osimertinib", class: "EGFR-TKI", generation: 3 }], text);
  }
});

test("a partly read lab note reports just the unresolved text and keeps full quotes on its readings", () => {
  const text = "ECOG PS 1; ANC see addendum, CrCl 54 mL/min";
  const { found } = confirmedPaste(text);
  assert.deepEqual(found.unread, ["ANC see addendum"]);
  assert.deepEqual(found.unreadGenes, []);
  assert.deepEqual(found.candidates.map((c) => c.source.text), [text, text]);
});

