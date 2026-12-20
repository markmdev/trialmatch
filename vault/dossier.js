import { quoted } from "./screening.js";

const SPELLED = { "≥": ">=", "≤": "<=", "→": "->", "α": "alpha", "β": "beta", "γ": "gamma", "○": "-", "◦": "-", "▪": "-", "●": "•" };
const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function encoderFor(font) {
  const known = new Set(font.getCharacterSet());
  const ok = (ch) => known.has(ch.codePointAt(0));
  const one = (ch) => (ok(ch) ? ch : SPELLED[ch] ?? ([...ch.normalize("NFKD")].filter(ok).join("") || "?"));
  return (text) => String(text)
    .replace(/\s+/g, " ")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (run) => ([...run].every(ok) ? run : `^${[...run].map((c) => SUPERSCRIPT.indexOf(c)).join("")}`))
    .replace(/[^\x20-\x7e]/gu, one);
}

export async function buildDossier({ label, intro, facts, cover, screenings, generatedAt }, { PDFDocument, StandardFonts, rgb }) {
  const INK = rgb(0.07, 0.08, 0.1);
  const MUTED = rgb(0.38, 0.41, 0.46);
  const COLORS = { conflict: rgb(0.71, 0.14, 0.09), clear: rgb(0.02, 0.38, 0.23), unknown: rgb(0.58, 0.22, 0.05), borderline: rgb(0.52, 0.34, 0.04) };
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Physician Pre-Screen Referral Dossier - ${label}`);
  pdf.setProducer("TrialMatch (generated in the browser)");
  pdf.setCreationDate(new Date(generatedAt));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const encode = encoderFor(font);
  let page;
  let y;
  const newPage = () => { page = pdf.addPage([612, 792]); y = 748; };
  const line = (text, { f = font, size = 10, color = INK, indent = 0, gap = 4 } = {}) => {
    const words = encode(text).split(" ");
    let current = "";
    const width = 612 - 56 * 2 - indent;
    const flush = () => {
      if (y < 56) newPage();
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
  const banner = (text) => {
    const size = 11;
    page.drawRectangle({ x: 56, y: y - 7, width: 500, height: size + 12, borderColor: COLORS.unknown, borderWidth: 1.2, color: rgb(0.96, 0.93, 0.84) });
    page.drawText(encode(text), { x: 64, y, size, font: bold, color: COLORS.unknown });
    y -= size + 18;
  };
  const stale = (e, indent) => { if (e.superseded) line(e.superseded, { f: bold, size: 9, gap: 5, indent, color: COLORS.unknown }); };
  const entry = (e, size = 9) => {
    line(e.where, { f: bold, size, gap: 2, indent: 8 });
    if (e.label) line(e.label, { size, gap: 2, indent: 16, color: COLORS[e.verdict] ?? INK });
    line(e.reason, { size, gap: e.superseded ? 2 : 5, indent: 16, color: MUTED });
    stale(e, 16);
  };

  newPage();
  line("Nurse-Navigator Executive Summary", { f: bold, size: 16, gap: 8 });
  banner(cover.banner);
  for (const text of intro) line(text, { color: MUTED, size: 9 });
  line(cover.dates, { color: MUTED, size: 9 });
  if (cover.records) line(cover.records, { color: MUTED, size: 9 });
  line("Research and nurse-navigator pre-screening. Your oncology team confirms eligibility.", { color: MUTED, size: 9, gap: 10 });
  line(cover.headline, { f: bold, size: 12, gap: 3 });
  line(cover.counts.join(" · "), { color: MUTED, size: 9, gap: cover.superseded ? 3 : 6 });
  if (cover.superseded) line(cover.superseded, { f: bold, size: 9, gap: 6, color: COLORS.unknown });
  for (const e of cover.discuss) entry(e);
  if (cover.ruledOut.length) {
    y -= 4;
    line("Ruled out by a documented conflict (hardest conflict shown)", { f: bold, size: 11, gap: 5 });
    for (const e of cover.ruledOut) { line(`${e.where}: ${e.reason}`, { size: 9, gap: 4, indent: 8 }); stale(e, 16); }
  }
  if (cover.notOpen.length) {
    y -= 4;
    line("Not open at the site", { f: bold, size: 11, gap: 5 });
    for (const e of cover.notOpen) { line(`${e.where}: ${e.label}. ${e.reason}`, { size: 9, gap: 4, indent: 8 }); stale(e, 16); }
  }
  if (cover.notScreened.length) {
    y -= 4;
    line("Not screened: rules missing", { f: bold, size: 11, gap: 5 });
    for (const e of cover.notScreened) line(`${e.where}: ${e.reason}`, { size: 9, gap: 4, indent: 8 });
  }

  newPage();
  line("Appendix: Physician Pre-Screen Referral Dossier, full clause audit trail", { f: bold, size: 14, gap: 8 });
  line("Confirmed facts used", { f: bold, size: 12, gap: 6 });
  for (const fact of facts) line(fact, { indent: 8 });
  if (!facts.length) line("None confirmed.", { indent: 8 });
  y -= 6;
  for (const s of screenings) {
    line(`${s.nct} - ${s.title}`, { f: bold, size: 12, gap: 4 });
    line(`${s.center} · ${s.cohort} · site status ${s.status} · ${plural(s.slots, "slot")} · registry record ${s.version}`, { color: MUTED });
    stale(s, 0);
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
    line(`Not checked by TrialMatch (${plural(s.unchecked.length, "clause")}):`, { indent: 8 });
    for (const u of s.unchecked) line(`${u.section}: "${quoted(u.text)}"`, { indent: 16, color: MUTED, size: 8, gap: 2 });
    y -= 10;
  }
  line("Source: ClinicalTrials.gov public records and the test centers' published site memos. Site memos do not change protocol eligibility.", { color: MUTED, size: 8 });
  return pdf.save();
}
