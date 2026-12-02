import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const out = (name) => new URL(`../vault/samples/${name}`, import.meta.url);
const FIXED = new Date("2026-11-24T09:00:00Z");

async function doc(title) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreationDate(FIXED);
  pdf.setModificationDate(FIXED);
  pdf.setProducer("TrialMatch synthetic sample");
  pdf.setCreator("TrialMatch synthetic sample");
  return { pdf, page: pdf.addPage([612, 792]), font: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
}

async function pathology() {
  const { pdf, page, font, bold } = await doc("SYNTHETIC pathology and labs TM-0412");
  const lines = [
    ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", bold],
    ["Northbridge Oncology Lab (synthetic)     Report date: 2026-11-24", font],
    ["Patient: SYNTHETIC-TM-0412", font],
    ["Age: 62", font],
    ["Sex: male", font],
    ["Weight: 95 kg", font],
    ["Diagnosis: Stage IV non-small cell lung cancer, adenocarcinoma", font],
    ["ECOG performance status: 1", font],
    ["Serum creatinine: 1.9 mg/dL (reference 0.7-1.2)", font],
    ["Creatinine clearance (Cockcroft-Gault): 54 mL/min (actual body weight)", font],
    ["Absolute neutrophil count: 3.1 x10^9/L", font],
    ["Platelets: 182 x10^9/L", font],
    ["Hemoglobin: 11.8 g/dL", font],
    ["Total bilirubin: 0.8 mg/dL (reference 0.2-1.2)", font],
    ["Specimen: tissue (FFPE, right lower lobe)", font],
    ["Genes tested: EGFR, KRAS, ALK, ROS1, MET, RET, BRAF, ERBB2", font],
    ["EGFR: exon 19 deletion (E746_A750del)", font],
    ["MET: amplification, copy number 2.8", font],
    ["Treatment: osimertinib 2024-03-02 to 2026-11-18, ended for progression", font],
    ["Treatment history complete: yes", font],
  ];
  lines.forEach(([text, f], i) => page.drawText(text, { x: 56, y: 740 - i * 26, size: 11, font: f, color: rgb(0.08, 0.1, 0.12) }));
  return pdf.save();
}

async function twoColumn() {
  const { pdf, page, font, bold } = await doc("SYNTHETIC two-column NGS panel");
  page.drawText("SYNTHETIC NGS PANEL - NOT A REAL PATIENT", { x: 56, y: 740, size: 12, font: bold });
  const rows = [
    ["Report date", "2026-11-24", 0],
    ["Specimen", "tissue (FFPE)", 1.5],
    ["Genes tested", "EGFR, KRAS, MET, ALK, ROS1, RET", 0],
    ["EGFR", "exon 19 deletion (E746_A750del)", -1.2],
    ["MET", "amplification, copy number 2.8", 1],
    ["KRAS", "not detected", 0],
    ["Creatinine clearance (Cockcroft-Gault)", "54 mL/min (actual body weight)", 0.8],
  ];
  rows.forEach(([, value, dy], i) => page.drawText(value, { x: 330, y: 690 - i * 30 + dy, size: 11, font }));
  rows.forEach(([label], i) => page.drawText(label, { x: 56, y: 690 - i * 30, size: 11, font: bold }));
  const y = 690 - rows.length * 30;
  page.drawText("Serum creatinine (mg/dL)", { x: 56, y, size: 11, font: bold });
  page.drawText("1.9", { x: 330, y, size: 11, font });
  page.drawText("1.2", { x: 460, y: y + 0.5, size: 11, font });
  return pdf.save();
}

async function scan() {
  const { pdf, page } = await doc("SYNTHETIC scanned report");
  const width = 480;
  const height = 120;
  const pixels = Buffer.alloc((width * 3 + 1) * height, 0xff);
  for (let y = 40; y < 80; y++) for (let x = 20; x < 460; x += 7) for (let k = 0; k < 3; k++) pixels[y * (width * 3 + 1) + 1 + x * 3 + k] = 0x30;
  for (let y = 0; y < height; y++) pixels[y * (width * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
  page.drawImage(await pdf.embedPng(png), { x: 66, y: 560, width, height });
  return pdf.save();
}

function crc32(buffer) {
  let c = ~0;
  for (const byte of buffer) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c;
}

function protectedPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
    `<< /Filter /Standard /V 2 /R 3 /Length 128 /P -3904 /O <${"8f".repeat(32)}> /U <${"3c".repeat(32)}> >>`,
  ];
  let body = "%PDF-1.7\n";
  const offsets = [];
  objects.forEach((o, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<${"ab".repeat(16)}> <${"ab".repeat(16)}>] >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const samples = {
  "synthetic-pathology-tm0412.pdf": await pathology(),
  "synthetic-ngs-two-column.pdf": await twoColumn(),
  "synthetic-scan-image-only.pdf": await scan(),
  "synthetic-protected.pdf": protectedPdf(),
  "synthetic-corrupt.pdf": Buffer.concat([Buffer.from(await pathology()).subarray(0, 900)]),
};
const module = [];
for (const [name, bytes] of Object.entries(samples)) {
  writeFileSync(out(name), bytes);
  module.push(`  ${JSON.stringify(name)}: ${JSON.stringify(Buffer.from(bytes).toString("base64"))},`);
}
writeFileSync(new URL("../vault/samples.js", import.meta.url), `export const SAMPLES = {\n${module.join("\n")}\n};\n`);
console.log(Object.keys(samples).join("\n"));
