import { test } from "node:test";
import assert from "node:assert/strict";
import { CASES } from "../vault/cases.js";
import { caseTag, dossierFacts, dossierIntro, intakeStop } from "../vault/dossier-text.js";

const USER_FILE = "Jane Roe pathology 2026-11-24.pdf";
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
