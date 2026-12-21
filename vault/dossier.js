import { humanDates, quoted } from "./screening.js";

const SPELLED = { "○": "-", "◦": "-", "▪": "-", "●": "•" };
const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const raisedDigits = (digits) => [...digits].map((n) => SUPERSCRIPT[n]).join("");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const PAGE = { width: 612, height: 792, margin: 48, top: 744, bottom: 58, footer: 30 };
const WIDTH = PAGE.width - PAGE.margin * 2;
const RIGHT = PAGE.width - PAGE.margin;
const MARK = [
  ["M6 0h12a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6V6a6 6 0 0 1 6-6z", "accent"],
  ["M6.75 6.5h10.5a1.25 1.25 0 0 1 0 2.5H6.75a1.25 1.25 0 0 1 0-2.5z", "surface"],
  ["M13.25 6.5a1.25 1.25 0 0 1 1.25 1.25v9a1.25 1.25 0 0 1-2.5 0v-9a1.25 1.25 0 0 1 1.25-1.25z", "surface"],
  ["M8.25 12.1a1.9 1.9 0 1 0 0 3.8a1.9 1.9 0 1 0 0-3.8z", "surface"],
];

// WHY: the standard PDF text fonts have no ≥, ≤ or →. The standard Symbol font does, so those glyphs are set in it and nothing is spelled out or dropped.
function shaperFor(font, symbol) {
  const known = new Set(font.getCharacterSet());
  const drawn = new Set(symbol.getCharacterSet());
  const ok = (ch) => known.has(ch.codePointAt(0));
  const special = (ch) => !ok(ch) && drawn.has(ch.codePointAt(0));
  const one = (ch) => (SUPERSCRIPT.includes(ch) || ok(ch) || special(ch) ? ch : SPELLED[ch] ?? ([...ch.normalize("NFKD")].filter(ok).join("") || "?"));
  const encode = (text) => humanDates(String(text))
    .replace(/\becog\b/gi, "ECOG")
    .replace(/\s+/g, " ")
    .replace(/\^(\d+)/g, (_, digits) => raisedDigits(digits))
    .replace(/[^\x20-\x7e]/gu, one);
  const pieces = (text, f, size) => {
    const out = [];
    for (const ch of text) {
      const digit = SUPERSCRIPT.indexOf(ch);
      const raised = digit >= 0;
      const face = !raised && special(ch) ? symbol : f;
      const token = raised ? String(digit) : ch;
      const last = out.at(-1);
      if (last?.f === face && last.raised === raised) last.text += token;
      else out.push({ text: token, f: face, raised, size: raised ? size * 0.65 : size, rise: raised ? size * 0.34 : 0 });
    }
    return out;
  };
  const width = (text, f, size) => pieces(text, f, size).reduce((sum, piece) => sum + piece.f.widthOfTextAtSize(piece.text, piece.size), 0);
  return { encode, pieces, width };
}

export async function buildDossier(view, pdfLib, { includeUnchecked = view.includeUnchecked ?? false } = {}) {
  const { PDFDocument, StandardFonts, rgb, PDFOperator, PDFOperatorNames, PDFName, PDFHexString, endMarkedContent } = pdfLib;
  const { label, intro, facts, cover, screenings, generatedAt, prepared } = view;
  const hex = (h) => rgb(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
  const C = { ink: hex("#0E1726"), ink2: hex("#46536A"), ink3: hex("#5F6E84"), hairline: hex("#E3E8EE"), rule: hex("#CBD3DD"), accent: hex("#1257D6"), surface: hex("#FFFFFF"), conflict: hex("#C9342B"), review: hex("#9C5C09"), reviewBg: hex("#FFF4DE"), clear: hex("#11795A") };
  const VERDICT = { conflict: C.conflict, clear: C.clear, unknown: C.review, borderline: C.review };
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Clinical Trial Pre-Screen Dossier - ${label}`);
  pdf.setProducer("TrialMatch (generated in the browser)");
  pdf.setCreationDate(new Date(generatedAt));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { encode, pieces, width } = shaperFor(font, await pdf.embedFont(StandardFonts.Symbol));
  const lead = (size) => size * 1.3;
  let page;
  let y;
  let continued;
  const newPage = () => {
    page = pdf.addPage([PAGE.width, PAGE.height]);
    y = PAGE.top;
    if (continued) {
      put(continued, PAGE.margin, y + 12, { f: bold, color: C.ink2 });
      hairline(y + 5);
    }
  };
  const need = (height) => { if (y - height < PAGE.bottom) newPage(); };
  const hairline = (at, color = C.hairline) => page.drawLine({ start: { x: PAGE.margin, y: at }, end: { x: RIGHT, y: at }, thickness: 0.75, color });
  const draw = (text, x, at, f, size, color) => {
    let cursor = x;
    const parts = pieces(text, f, size);
    const raised = parts.some((p) => p.raised);
    // WHY: copy and paste must preserve ×10⁹ rather than flatten a raised digit into ×109.
    if (raised) {
      const props = pdf.context.obj({ ActualText: PDFHexString.fromText(text) });
      page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of("Span"), props]));
    }
    for (const piece of parts) {
      page.drawText(piece.text, { x: cursor, y: at + piece.rise, size: piece.size, font: piece.f, color });
      cursor += piece.f.widthOfTextAtSize(piece.text, piece.size);
    }
    if (raised) page.pushOperators(endMarkedContent());
  };
  const put = (text, x, at, { f = font, size = 9, color = C.ink } = {}) => draw(encode(text), x, at, f, size, color);
  const putRight = (text, at, { f = font, size = 9, color = C.ink } = {}) => put(text, RIGHT - width(encode(text), f, size), at, { f, size, color });

  const wrap = (runs, size, room) => {
    const lines = [[]];
    let cursor = 0;
    for (const { text, f = font, color = C.ink } of runs) {
      for (const word of encode(text).split(" ").filter(Boolean)) {
        const space = cursor ? f.widthOfTextAtSize(" ", size) : 0;
        const wide = width(word, f, size);
        const fits = cursor + space + wide <= room || !cursor;
        if (!fits) { lines.push([]); cursor = 0; }
        const line = lines.at(-1);
        const last = line.at(-1);
        if (fits && last && last.f === f && last.color === color) last.text += ` ${word}`;
        else line.push({ text: word, f, color, x: fits ? cursor + space : 0 });
        cursor = (fits ? cursor + space : 0) + wide;
      }
    }
    return lines.filter((line) => line.length);
  };
  const drawLine = (segments, x, at, size) => { for (const seg of segments) draw(seg.text, x + seg.x, at, seg.f, size, seg.color); };

  const para = (runs, { size = 9, indent = 0, gap = 3, rule = false } = {}) => {
    for (const line of wrap(runs, size, WIDTH - indent)) {
      need(lead(size));
      if (rule) page.drawRectangle({ x: PAGE.margin + indent - 8, y: y - lead(size), width: 1.5, height: lead(size), color: C.rule });
      drawLine(line, PAGE.margin + indent, y - size, size);
      y -= lead(size);
    }
    y -= gap;
  };
  const line = (text, { f = font, color = C.ink, ...layout } = {}) => para([{ text, f, color }], layout);
  const section = (text, { size = 11, room = 40 } = {}) => {
    need(room + lead(size) + 12);
    y -= 5;
    hairline(y);
    y -= 7;
    line(text, { f: bold, size, gap: 3 });
  };
  const stale = (e, indent) => {
    if (!e.superseded) return;
    const [head, ...rest] = e.superseded.split(": ");
    para([{ text: `${head}:`, f: bold, color: C.review }, { text: rest.join(": "), color: C.review }], { indent, gap: 4 });
  };

  const COLUMNS = [["Study", 74], ["Trial", 128], ["Center and cohort", 122], ["Finding", WIDTH - 324]];
  const starts = COLUMNS.map((_, i) => PAGE.margin + COLUMNS.slice(0, i).reduce((sum, [, wide]) => sum + wide, 0));
  let headed = false;
  const table = (title, entries, finding) => {
    const size = 8.5;
    const rows = entries.map((e) => {
      const cells = [
        [[{ text: e.nct }]],
        [[{ text: e.trial, f: bold }]],
        [[{ text: e.center }], [{ text: e.cohort, color: C.ink3 }]],
        finding(e),
      ].map((cell, i) => cell.flatMap((runs) => wrap(runs, size, COLUMNS[i][1] - 12)));
      return { e, cells, height: Math.max(...cells.map((lines) => lines.length)) * lead(size) + 5 };
    });
    const head = headed ? 0 : lead(8) + 3;
    need(8 + lead(11) + 3 + head + rows[0].height);
    y -= 8;
    line(title, { f: bold, size: 11, gap: 3 });
    if (head) {
      COLUMNS.forEach(([label], i) => put(label, starts[i], y - 8, { size: 8, color: C.ink3 }));
      y -= head;
      headed = true;
    }
    hairline(y, C.rule);
    for (const { e, cells, height } of rows) {
      need(height);
      cells.forEach((lines, i) => lines.forEach((segments, row) => drawLine(segments, starts[i], y - 2.5 - size - row * lead(size), size)));
      y -= height;
      hairline(y);
      if (e.superseded) { y -= 4; stale(e, 0); }
    }
    y -= 2;
  };

  newPage();
  for (const [path, color] of MARK) page.drawSvgPath(path, { x: PAGE.margin, y: 762, scale: 0.75, color: C[color] });
  put("TrialMatch", PAGE.margin + 25, 749, { f: bold, size: 12 });
  putRight(label, 755, { f: bold, size: 9 });
  putRight(`Prepared ${prepared}`, 743, { size: 9, color: C.ink3 });
  hairline(733, C.rule);
  y = 719;

  line("Clinical Trial Pre-Screen Dossier", { f: bold, size: 18, gap: 7 });
  page.drawRectangle({ x: PAGE.margin, y: y - 24, width: WIDTH, height: 24, color: C.reviewBg });
  page.drawRectangle({ x: PAGE.margin, y: y - 24, width: 3, height: 24, color: C.review });
  put(cover.banner, PAGE.margin + 13, y - 16, { f: bold, size: 10, color: C.review });
  y -= 32;
  for (const text of intro) line(text, { color: C.ink2, gap: 1 });
  line("Research and nurse-navigator pre-screening. Your oncology team confirms eligibility.", { color: C.ink2, gap: 6 });
  const TERM = 112;
  for (const [term, value] of [...cover.dates, ...(cover.records ? [["Center availability", cover.records]] : [])]) {
    put(term, PAGE.margin, y - 9, { color: C.ink3 });
    line(value, { indent: TERM, gap: 1 });
  }
  y -= 3;

  section(cover.headline, { size: 13, room: 0 });
  line(cover.counts.join(" · "), { color: C.ink2, gap: cover.superseded ? 2 : 6 });
  if (cover.superseded) line(cover.superseded, { f: bold, gap: 6, color: C.review });
  for (const e of cover.discuss) {
    need(lead(10) + lead(9) * 2);
    para([{ text: e.trial, f: bold }, { text: `${e.nct} · ${e.center} · ${e.cohort}`, color: C.ink3 }], { size: 9.5, gap: 1 });
    para([{ text: `${e.label}.`, f: bold, color: VERDICT[e.verdict] ?? C.ink }, { text: e.reason, color: C.ink2 }], { gap: e.superseded ? 2 : 6 });
    stale(e, 0);
  }
  if (cover.ruledOut.length) {
    table("Ruled out by a documented conflict (hardest conflict shown)", cover.ruledOut, (e) => [
      [{ text: e.conflict.report, f: bold }, ...(e.conflict.more ? [{ text: `(${e.conflict.more})`, color: C.ink3 }] : [])],
      [{ text: `Protocol: ${e.conflict.protocol}`, color: C.ink2 }],
    ]);
  }
  if (cover.notOpen.length) {
    table("Not open at the site", cover.notOpen, (e) => [
      [{ text: sentence(e.status), f: bold }],
      [{ text: e.reason, color: C.ink2 }],
    ]);
  }
  if (cover.notScreened.length) {
    table("Not screened: rules missing", cover.notScreened, (e) => [
      [{ text: sentence(e.status), f: bold }],
      [{ text: "No compiled rules for this study were on file at export.", color: C.ink2 }],
    ]);
  }

  newPage();
  line(includeUnchecked ? "Appendix: all protocol clauses" : "Appendix: confirmed facts and checked clauses", { f: bold, size: 14, gap: 12 });
  line("Confirmed facts used", { f: bold, size: 11, gap: 5 });
  for (const fact of facts) line(fact, { size: 9.5, indent: 10, gap: 1.5 });
  if (!facts.length) line("None confirmed.", { size: 9.5, indent: 10, color: C.ink2 });
  y -= 6;
  for (const s of screenings) {
    section(`${s.nct} - ${s.title}`, { size: 11.5, room: 100 });
    continued = `${s.nct} · ${s.cohort} · continued`;
    line(`${s.center} · ${s.cohort} · ${sentence(s.status)} · ${plural(s.slots, "slot")} · Record dated ${s.version}`, { color: C.ink2, gap: 2 });
    stale(s, 0);
    line(s.label, { f: bold, size: 10, gap: 3, color: VERDICT[s.verdict] ?? C.ink });
    const checked = [...s.conflicts, ...s.unknowns, ...s.clears];
    for (const [index, c] of checked.entries()) {
      const [term, color] = c.outcome === "clear" ? ["Checked, no conflict:", C.clear]
        : c.outcome === "unknown" ? ["Needs oncologist check:", C.review]
        : s.verdict === "borderline" ? ["Borderline lab:", C.review] : ["Conflict:", C.conflict];
      const why = c.finding?.kind === "tumor" && c.outcome === "clear" ? `${c.finding.value} matches the study conditions` : c.why;
      const runs = [{ text: term, f: bold, color }, { text: why }];
      const quote = c.outcome !== "clear" && `Source (${c.section}): "${quoted(c.text)}"`;
      const room = wrap(runs, 9.5, WIDTH - 10).length * lead(9.5) + 1.5;
      const quoteRoom = quote ? wrap([{ text: quote }], 9, WIDTH - 28).length * lead(9) + 3 : 0;
      const tail = index === checked.length - 1 ? lead(9) + 3 : 0;
      need(room + quoteRoom + tail);
      para(runs, { size: 9.5, indent: 10, gap: 1.5 });
      if (quote) line(quote, { indent: 28, gap: 3, color: C.ink2, rule: true });
    }
    if (s.unchecked.length) {
      need(lead(9) + (includeUnchecked ? lead(8) * 2 : 0));
      y -= 3;
      line(`Not checked by TrialMatch: ${plural(s.unchecked.length, "protocol clause")}${includeUnchecked ? "" : ` — review eligibility on ClinicalTrials.gov (${s.nct}).`}`, { f: bold, indent: 10, gap: 3, color: C.ink2 });
      if (includeUnchecked) for (const u of s.unchecked) line(`${u.section}: "${quoted(u.text)}"`, { indent: 20, color: C.ink3, size: 8, gap: 2 });
    }
    continued = null;
    y -= 2;
  }
  need(40);
  y -= 4;
  hairline(y);
  y -= 10;
  line("Sources: ClinicalTrials.gov public records and the test centers' published site memos. Site memos do not change protocol eligibility.", { color: C.ink3, size: 8 });

  const pages = pdf.getPages();
  pages.forEach((sheet, index) => {
    page = sheet;
    hairline(PAGE.footer + 14);
    putRight(`${label} · ${prepared} · Page ${index + 1} of ${pages.length}`, PAGE.footer, { size: 8, color: C.ink3 });
  });
  return pdf.save();
}
