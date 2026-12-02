import { test } from "node:test";
import assert from "node:assert/strict";
import { CASES } from "../vault/cases.js";
import * as pdfLib from "pdf-lib";
import { caseTag, dossierFacts, dossierIntro, dossierView, intakeStop } from "../vault/dossier-text.js";
import { buildDossier } from "../vault/dossier.js";
import { linesOf } from "../vault/intake.js";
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
  assert.equal(intro.split(USER_FILE).length - 1, 1);
  assert.match(intro, /Source file name/);
  for (const fact of dossierFacts(imported)) assert.ok(!fact.includes(USER_FILE), fact);
});

test("the dossier's confirmed facts include the diagnosis the tumor check used", () => {
  const facts = dossierFacts(CASES["TM-0412"]);
  assert.ok(facts.some((f) => /^Diagnosis NSCLC/.test(f)), facts.join(" | "));
  assert.ok(facts.some((f) => /^CrCl 54/.test(f)));
});

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const RECEIPT = "Prepared receipt · center records published 2 Dec · no agent called";

async function dossierPages(profile) {
  const { offers, rulesets } = demoOffers();
  const view = dossierView({ profile, runs: screenOffers(offers, rulesets, profile), generatedAt: "2026-12-02T10:00:00Z", receipt: RECEIPT });
  const task = pdfjs.getDocument({ data: await buildDossier(view, pdfLib), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    pages.push(linesOf([{ page: n, items: items.map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width })) }]).map((l) => l.text));
  }
  await task.destroy();
  return pages;
}

test("the dossier opens on a one-page executive summary: simulated-availability banner, cohorts to discuss first, then each ruled-out trial by its hardest conflict", async () => {
  const pages = await dossierPages(TM0412);
  const cover = pages[0].join("\n");
  assert.match(cover, /Nurse-Navigator Executive Summary/);
  assert.match(cover, /Simulated center availability\. Not a real referral or appointment\./);
  assert.match(cover, /SYNTHETIC, not a patient/);
  assert.match(cover, /2026-12-02/);
  assert.match(cover, /2026-11-24/);
  assert.ok(cover.includes(RECEIPT), cover);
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

test("dossier text writes units and counts the way a clinician reads them, and says which section every unchecked clause is from", async () => {
  for (const id of ["TM-0412", "TM-0413"]) {
    const pages = await dossierPages(CASES[id]);
    const text = pages.flat().join("\n");
    assert.doesNotMatch(text, /x10\s*9|x109/, id);
    assert.match(text, /×10\^9\/L/, id);
    assert.doesNotMatch(text, /\b1 slots\b/, id);
    assert.match(text, /\b1 slot\b/, id);
    const { offers, rulesets } = demoOffers();
    const unchecked = screenOffers(offers, rulesets, CASES[id]).reduce((n, { run }) => n + (run?.unchecked.length ?? 0), 0);
    assert.equal(pages.flat().filter((l) => /^(Inclusion|Exclusion): "/.test(l)).length, unchecked, id);
  }
});
