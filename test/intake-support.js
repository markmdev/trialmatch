import { PDFDocument, StandardFonts } from "pdf-lib";
import { dossierView } from "../vault/dossier-text.js";
import { extractFacts, extractReportFromText, profileFrom } from "../vault/intake.js";
import { screenOffers } from "../vault/screening.js";
import { allConfirmed, demoOffers } from "./support.js";

export const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
export const report = (...rows) => [{ page: 1, items: rows.map((str, i) => ({ str, x: 56, y: 700 - i * 26, w: 300 })) }];
export const twoPages = (first, second) => [...report(...first), { page: 2, items: second.map((str, i) => ({ str, x: 56, y: 700 - i * 26, w: 300 })) }];

export async function pdfOf(pages) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = pdf.addPage([Math.max(612, ...lines.map((l) => font.widthOfTextAtSize(l, 11) + 112)), 792]);
    lines.forEach((text, i) => page.drawText(text, { x: 56, y: 740 - i * 26, size: 11, font }));
  }
  return new Uint8Array(await pdf.save());
}

export const orders = (list) => (list.length <= 1 ? [list] : list.flatMap((item, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [item, ...rest])));

export const PATHOLOGY = [
  "Report date: 2027-01-08", "Age: 62", "Diagnosis: Stage IV non-small cell lung cancer, adenocarcinoma", "ECOG performance status: 1",
  "Creatinine clearance (Cockcroft-Gault): 72 mL/min (actual body weight)", "Specimen: tissue (FFPE, right lower lobe)",
  "Genes tested: EGFR, KRAS, ALK, ROS1, MET, RET, BRAF, ERBB2", "EGFR: exon 19 deletion (E746_A750del)", "MET: amplification, copy number 2.8",
  "Treatment: osimertinib 2025-02-11 to 2026-12-19, ended for progression", "Treatment history complete: yes",
];
export const EGFR_TRIALS = ["NCT07087223", "NCT07100080"];
export const EGFR_NEGATIVE = /EGFR(?: was tested)?: no alteration reported/;
export const panel = ["Specimen: tissue", "Genes tested: EGFR, KRAS"];

export function screenedFrom(lines, keep, { pages = report(...lines), total } = {}) {
  const found = extractFacts(pages, "x.pdf", total);
  const profile = profileFrom(found, allConfirmed(found.candidates.filter(keep)), { asOf: "2027-01-12" });
  const { offers, rulesets } = demoOffers();
  const runs = screenOffers(offers, rulesets, profile);
  const view = dossierView({ profile, runs, generatedAt: "2027-01-12T10:00:00Z" });
  return { found, profile, runs, view, said: JSON.stringify(view), verdictOf: (nct) => runs.filter((r) => r.offer.nct === nct).map((r) => r.run.verdict) };
}

export function confirmedPaste(text) {
  const found = extractReportFromText(text);
  return { found, profile: profileFrom(found, allConfirmed(found.candidates), { asOf: "2027-01-12" }) };
}
