import { PDFDocument, StandardFonts, rgb } from "../vendor/pdf-lib.esm.min.js";
import { quoted } from "./screening.js";

const INK = rgb(0.07, 0.08, 0.1);
const MUTED = rgb(0.38, 0.41, 0.46);
const COLORS = { conflict: rgb(0.71, 0.14, 0.09), clear: rgb(0.02, 0.38, 0.23), unknown: rgb(0.58, 0.22, 0.05) };
const ascii = (s) => String(s).replace(/[≥]/g, ">=").replace(/[≤]/g, "<=").replace(/[×]/g, "x").replace(/[—–]/g, "-").replace(/[·]/g, "|").replace(/[⁹]/g, "9").replace(/[µ]/g, "u").replace(/[³]/g, "3").replace(/[²]/g, "2").replace(/[→]/g, "->").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[○●•◦▪]/g, "-").replace(/α/g, "alpha").replace(/β/g, "beta").replace(/γ/g, "gamma").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "?");

export async function buildDossier({ caseView, screenings, generatedAt }) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Physician Pre-Screen Referral Dossier - ${caseView.label}`);
  pdf.setProducer("TrialMatch (generated in the browser)");
  pdf.setCreationDate(new Date(generatedAt));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([612, 792]);
  let y = 748;
  const line = (text, { f = font, size = 10, color = INK, indent = 0, gap = 4 } = {}) => {
    const words = ascii(text).split(" ");
    let current = "";
    const width = 612 - 56 * 2 - indent;
    const flush = () => {
      if (y < 56) { page = pdf.addPage([612, 792]); y = 748; }
      page.drawText(current, { x: 56 + indent, y, size, font: f, color });
      y -= size + gap;
      current = "";
    };
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (f.widthOfTextAtSize(next, size) > width && current) { flush(); current = word; } else current = next;
    }
    if (current) flush();
  };
  line("Physician Pre-Screen Referral Dossier", { f: bold, size: 16, gap: 8 });
  line(`${caseView.label} - SYNTHETIC, not a patient. Generated ${generatedAt} in the browser; nothing was uploaded.`, { color: MUTED });
  line("Research and nurse-navigator pre-screening. Your oncology team confirms eligibility.", { color: MUTED, gap: 12 });
  line("Confirmed facts used", { f: bold, size: 12, gap: 6 });
  for (const fact of caseView.facts) line(`${fact.display}  (source: ${fact.source})`, { indent: 8 });
  if (!caseView.facts.length) line("None confirmed.", { indent: 8 });
  y -= 6;
  for (const s of screenings) {
    line(`${s.nct} - ${s.title}`, { f: bold, size: 12, gap: 4 });
    line(`${s.center} | ${s.cohort} | site status ${s.status}${s.slots !== undefined ? ` | ${s.slots} slots` : ""} | registry record ${s.version}`, { color: MUTED });
    line(s.label, { f: bold, color: COLORS[s.verdict] ?? INK });
    for (const c of s.conflicts) {
      line(`Conflict: ${c.why}`, { indent: 8 });
      line(`Source (${c.section}): "${quoted(c.text)}"`, { indent: 16, color: MUTED });
    }
    for (const c of s.clears) line(`Checked, no conflict: ${c.why}`, { indent: 8 });
    for (const c of s.unknowns) {
      line(`Needs oncologist check: ${c.why}`, { indent: 8 });
      line(`Source (${c.section}): "${quoted(c.text)}"`, { indent: 16, color: MUTED });
    }
    line(`Not checked by TrialMatch (${s.unchecked.length} clauses):`, { indent: 8 });
    for (const u of s.unchecked) line(`- ${quoted(u.text)}`, { indent: 16, color: MUTED, size: 8, gap: 2 });
    y -= 10;
  }
  line("Source: ClinicalTrials.gov public records and the test centers' published site memos. Site memos do not change protocol eligibility.", { color: MUTED, size: 8 });
  return pdf.save();
}
