import { alteration, GENES, describe } from "../criteria-kit/variants.js";
import { diagnosisOf } from "../criteria-kit/tumor.js";

const THERAPY_CLASSES = {
  osimertinib: { class: "EGFR-TKI", generation: 3 }, furmonertinib: { class: "EGFR-TKI", generation: 3 }, lazertinib: { class: "EGFR-TKI", generation: 3 }, aumolertinib: { class: "EGFR-TKI", generation: 3 },
  erlotinib: { class: "EGFR-TKI", generation: 1 }, gefitinib: { class: "EGFR-TKI", generation: 1 }, afatinib: { class: "EGFR-TKI", generation: 2 }, dacomitinib: { class: "EGFR-TKI", generation: 2 },
  sotorasib: { class: "KRAS-G12C-inhibitor" }, adagrasib: { class: "KRAS-G12C-inhibitor" },
  pembrolizumab: { class: "PD-1/PD-L1" }, nivolumab: { class: "PD-1/PD-L1" }, atezolizumab: { class: "PD-1/PD-L1" },
  carboplatin: { class: "platinum" }, cisplatin: { class: "platinum" },
};

const COLUMN_GAP = 24;

export function linesOf(pages) {
  const lines = [];
  for (const { page, items } of pages) {
    const rows = [];
    for (const item of items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)) {
      const row = rows.find((r) => Math.abs(r.y - item.y) <= 3);
      if (row) row.items.push(item);
      else rows.push({ y: item.y, items: [item] });
    }
    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      const cells = [];
      for (const item of row.items) {
        const last = cells.at(-1);
        if (last && item.x - last.end < COLUMN_GAP) {
          last.text += (item.x - last.end > 1 ? " " : "") + item.str;
          last.end = item.x + item.w;
        } else cells.push({ text: item.str, x: item.x, end: item.x + item.w });
      }
      lines.push({ page, y: row.y, cells: cells.map((c) => c.text.trim()), text: cells.map((c) => c.text.trim()).join("  ") });
    }
  }
  return lines;
}

const num = (s) => /^\d+(?:\.\d+)?$/.test(s) ? s : null;
const LABELS = [
  [/^age$/i, "age"], [/^sex$/i, "sex"], [/^weight$/i, "weight"], [/^ecog(?: performance status)?$/i, "ecog"],
  [/^serum creatinine(?: \(mg\/dL\))?$/i, "creatinine"], [/^creatinine clearance \((?:cockcroft-gault|measured 24-hour)(?:, (?:actual|ideal|adjusted) body weight)?\)$/i, "crcl"],
  [/^egfr \(ckd-epi(?: 2021)?\)$/i, "egfr_rate"], [/^absolute neutrophil count$/i, "anc"], [/^platelets$/i, "platelets"],
  [/^hemoglobin$/i, "hemoglobin"], [/^total bilirubin$/i, "bilirubin"], [/^specimen$/i, "specimen"], [/^genes tested$/i, "tested"],
  [/^treatment$/i, "therapy"], [/^treatment history complete$/i, "history"], [/^report date$/i, "date"], [/^(?:(?:primary|final|secondary|additional|clinical|pathologic(?:al)?) )?diagnos[ie]s$/i, "diagnosis"],
];

function interpret(key, label, value, reportDate) {
  const m = (re) => re.exec(value);
  switch (key) {
    case "age": return num(value) && { facts: { age: { value, unit: "years" } }, display: `Age ${value}` };
    case "sex": return /^(male|female)$/i.test(value) && { facts: { sex: { value: value.toLowerCase() } }, display: `Sex ${value.toLowerCase()}` };
    case "weight": { const w = m(/^(\d+(?:\.\d+)?) kg$/i); return w && { facts: { weight: { value: w[1], unit: "kg", date: reportDate } }, display: `Weight ${w[1]} kg` }; }
    case "ecog": return /^[0-4]$/.test(value) && { facts: { ecog: { value, date: reportDate } }, display: `ECOG ${value}` };
    case "creatinine": {
      const c = m(/^(\d+(?:\.\d+)?)(?: mg\/dL)?(?: \(reference (\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\))?$/i);
      return c && { facts: { creatinine: { value: c[1], unit: "mg/dL", ...(c[3] ? { uln: c[3] } : {}), date: reportDate } }, display: `Serum creatinine ${c[1]} mg/dL${c[3] ? ` (ULN ${c[3]})` : " (no reference range)"}` };
    }
    case "crcl": {
      const c = m(/^(\d+(?:\.\d+)?) mL\/min(?:,? \(?(?:actual|ideal|adjusted) body weight\)?)?$/i);
      const method = /cockcroft/i.test(label) ? "cockcroft-gault" : "measured-24h";
      const basis = method === "cockcroft-gault" ? /\b(actual|ideal|adjusted) body weight\b/i.exec(`${label} ${value}`)?.[1].toLowerCase() : undefined;
      return c && { facts: { crcl: { value: c[1], unit: "mL/min", method, ...(basis ? { weight_basis: basis } : {}), date: reportDate } }, display: `CrCl ${c[1]} mL/min (${method === "cockcroft-gault" ? `Cockcroft-Gault${basis ? `, ${basis} body weight` : ""}` : "measured 24-hour urine"})${reportDate ? `, ${reportDate}` : ", undated"}` };
    }
    case "egfr_rate": { const e = m(/^(\d+(?:\.\d+)?) mL\/min\/1\.73 ?m2$/i); return e && { facts: { egfr_rate: { value: e[1], unit: "mL/min/1.73m2", method: "ckd-epi-2021", date: reportDate } }, display: `eGFR ${e[1]} mL/min/1.73 m² (CKD-EPI)` }; }
    case "anc": { const a = m(/^(\d+(?:\.\d+)?) ?x ?10\^9\/L$/i); return a && { facts: { anc: { value: a[1], unit: "10^9/L", date: reportDate } }, display: `ANC ${a[1]} ×10⁹/L` }; }
    case "platelets": { const a = m(/^(\d+(?:\.\d+)?) ?x ?10\^9\/L$/i); return a && { facts: { platelets: { value: a[1], unit: "10^9/L", date: reportDate } }, display: `Platelets ${a[1]} ×10⁹/L` }; }
    case "hemoglobin": { const h = m(/^(\d+(?:\.\d+)?) g\/dL$/i); return h && { facts: { hemoglobin: { value: h[1], unit: "g/dL", date: reportDate } }, display: `Hemoglobin ${h[1]} g/dL` }; }
    case "bilirubin": { const b = m(/^(\d+(?:\.\d+)?) mg\/dL \(reference (\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)$/i); return b && { facts: { bilirubin: { value: b[1], unit: "mg/dL", uln: b[3], date: reportDate } }, display: `Bilirubin ${b[1]} mg/dL (ULN ${b[3]})` }; }
    case "specimen": { const s = m(/^(tissue|plasma)\b/i); return s && { facts: { specimen: { value: s[1].toLowerCase() } }, display: `Specimen ${s[1].toLowerCase()}` }; }
    case "tested": {
      const genes = value.split(/,\s*/).map((g) => g.trim().toUpperCase());
      return genes.every((g) => GENES.includes(g)) && { tested: genes, display: `Genes tested: ${genes.join(", ")}` };
    }
    case "therapy": {
      const t = m(/^([a-z]+) (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}), ended for (progression|toxicity|completion)$/i);
      const known = t && THERAPY_CLASSES[t[1].toLowerCase()];
      return known && { therapy: { agent: t[1].toLowerCase(), ...known, setting: "metastatic", start: t[2], end: t[3], outcome: t[4].toLowerCase(), investigational: false, systemic: true }, display: `${t[1]} ${t[2]} → ${t[3]}, ${t[4].toLowerCase()}` };
    }
    case "history": return /^(yes|no)$/i.test(value) && { history_complete: /^yes$/i.test(value), display: `Treatment history complete: ${value.toLowerCase()}` };
    case "diagnosis": {
      const site = diagnosisOf(value);
      const short = { nsclc: "NSCLC", sclc: "SCLC" }[site?.histology] ?? `${site?.site} cancer`;
      return site && { tumor: { site: site.site, histology: site.histology, label: short }, display: `Diagnosis ${short}` };
    }
    default: return null;
  }
}

function geneResult(gene, value) {
  if (/^not detected$/i.test(value)) return { negative: gene, display: `${gene} not detected` };
  const amp = /^amplification(?:, copy number (\d+(?:\.\d+)?))?$/i.exec(value);
  if (amp) return { detected: { gene, alteration: "amplification", ...(amp[1] ? { copy_number: amp[1] } : {}) }, display: `${gene} amplification${amp[1] ? `, copy number ${amp[1]}` : ""}` };
  const head = value.replace(/\s*\(.*\)$/, "");
  const id = alteration(head);
  const detail = /\(([^)]+)\)$/.exec(value)?.[1];
  return id && { detected: { gene, alteration: id, ...(detail ? { detail } : {}) }, display: `${describe(gene, id)}${detail ? ` (${detail})` : ""}` };
}

const GENE_LEAD = new RegExp(`^(${GENES.join("|")})\\s+(.+)$`);
const NAMES = GENES.map((gene) => [gene, new RegExp(`\\b${gene}\\b`)]);

export function extractFacts(pages, file, pagesTotal = pages.length) {
  const lines = linesOf(pages);
  const readings = [];
  const unread = [];
  const unreadGenes = new Set();
  let reportDate = null;
  for (const line of lines) {
    let label;
    let values;
    // WHY: a gene the line names without the line being read as that gene's result is a result nobody confirmed.
    const named = (read = []) => { for (const [g, name] of NAMES) if (name.test(line.text) && !read.includes(g)) unreadGenes.add(g); };
    const split = line.cells.length === 1 ? /^(.+?):\s*(.+)$/.exec(line.cells[0]) ?? GENE_LEAD.exec(line.cells[0]) : null;
    if (split) {
      label = split[1].trim();
      values = [split[2].trim()];
    } else if (line.cells.length >= 2) {
      label = line.cells[0].replace(/\s*:$/, "");
      values = line.cells.slice(1);
    } else {
      unread.push(line);
      named();
      continue;
    }
    const dateCell = /report date:\s*(\d{4}-\d{2}-\d{2})/i.exec(line.text);
    if (dateCell) reportDate = dateCell[1];
    if (/^report date$/i.test(label)) { reportDate = values[0]; continue; }
    const source = { file, page: line.page, text: line.text };
    const gene = GENES.find((g) => g === label.toUpperCase());
    const key = LABELS.find(([re]) => re.test(label))?.[1];
    const read = (value) => gene ? geneResult(gene, value) : key ? interpret(key, label, value, reportDate) : null;
    const options = (key === "diagnosis" ? [values.join(" ")] : values).map(read).filter(Boolean);
    named(!options.length ? [] : gene ? [gene] : key === "tested" ? options[0].tested : key === "egfr_rate" ? ["EGFR"] : []);
    if (values.length > 1 && options.length > 1) {
      readings.push({ id: `${file}:${line.page}:${Math.round(line.y)}`, label, options: options.map((o) => ({ ...o, source })), source });
      continue;
    }
    if (options.length === 1) readings.push({ id: `${file}:${line.page}:${Math.round(line.y)}`, label, options: [{ ...options[0], source }], source });
    else if (!/^(patient|synthetic)/i.test(label)) {
      unread.push(line);
      if (gene) unreadGenes.add(gene);
    }
  }
  const { candidates, ambiguities } = foldReadings(file, readings);
  const diagnoses = candidates.filter((c) => c.tumor);
  const mixed = new Set(diagnoses.map((c) => `${c.tumor.site}:${c.tumor.histology}`)).size > 1;
  if (mixed) unread.push(...diagnoses.map((c) => c.source));
  return { candidates: mixed ? candidates.filter((c) => !c.tumor) : candidates, ambiguities, unread: unread.map((l) => l.text), unreadGenes: [...unreadGenes], pages: { read: pages.length, total: pagesTotal }, reportDate };
}

const fieldOf = (option) => (option.facts ? Object.keys(option.facts)[0] : option.history_complete !== undefined ? "history_complete" : null);
const valueOf = (option) => JSON.stringify(option.facts ?? option.history_complete);

function toldApart(option, field, options) {
  if (options.filter((o) => o.display === option.display).length === 1) return option;
  const date = option.facts[field].date;
  return { ...option, display: `${option.display}, ${date ?? `undated, p${option.source.page}`}` };
}

function foldReadings(file, readings) {
  const fields = new Map();
  for (const reading of readings) {
    const field = fieldOf(reading.options[0]);
    if (field) fields.set(field, [...(fields.get(field) ?? []), reading]);
  }
  const candidates = [];
  const ambiguities = [];
  const folded = new Set();
  for (const reading of readings) {
    const field = fieldOf(reading.options[0]);
    const { id, label, options, source } = reading;
    if (!field) {
      if (options.length > 1) ambiguities.push({ id, label, options, sources: [source] });
      else candidates.push({ id, label, ...options[0] });
      continue;
    }
    if (folded.has(field)) continue;
    folded.add(field);
    const same = fields.get(field);
    const distinct = same.flatMap((r) => r.options).filter((o, i, all) => all.findIndex((x) => valueOf(x) === valueOf(o)) === i);
    if (distinct.length > 1) ambiguities.push({ id: `${file}:${field}`, label, options: distinct.map((o) => toldApart(o, field, distinct)), sources: same.map((r) => r.source) });
    else candidates.push({ id, label, ...distinct[0] });
  }
  return { candidates, ambiguities };
}

const geneOf = (option) => option.detected?.gene ?? option.negative ?? null;

// WHY: a gene result the report states but the navigator has not confirmed is unknown, never "tested, nothing found".
function unconfirmedGenes(found, confirmed) {
  const open = [...found.candidates.filter((c) => !confirmed.has(c.id)), ...found.ambiguities.filter((a) => !confirmed.has(a.id)).flatMap((a) => a.options)];
  return [...new Set([...open.map(geneOf), ...found.unreadGenes].filter(Boolean))];
}

export function profileFrom(found, confirmed, { asOf }) {
  const profile = { label: "Imported report (confirmed facts only)", as_of: asOf, facts: {}, genomics: { tested_genes: [], detected: [], unconfirmed_genes: [] }, therapies: { history_complete: false, items: [] } };
  const negative = new Set();
  for (const c of confirmed.values()) {
    if (c.negative) negative.add(c.negative);
    if (c.facts) Object.assign(profile.facts, c.facts);
    if (c.tested) profile.genomics.tested_genes = [...new Set([...profile.genomics.tested_genes, ...c.tested])];
    if (c.negative) profile.genomics.tested_genes = [...new Set([...profile.genomics.tested_genes, c.negative])];
    if (c.detected) {
      profile.genomics.detected.push(c.detected);
      profile.genomics.tested_genes = [...new Set([...profile.genomics.tested_genes, c.detected.gene])];
    }
    if (c.therapy) profile.therapies.items.push(c.therapy);
    if (c.history_complete !== undefined) profile.therapies.history_complete = c.history_complete;
    if (c.tumor) profile.tumor = c.tumor;
  }
  // WHY: with pages left unread, only a confirmed not-detected line says a gene is negative; the panel list alone does not.
  const beyond = found.pages.total > found.pages.read ? profile.genomics.tested_genes.filter((g) => !negative.has(g)) : [];
  profile.genomics.unconfirmed_genes = [...new Set([...unconfirmedGenes(found, confirmed), ...beyond])];
  return profile;
}

export const PAGE_LIMIT = 12;

export async function readPdf(bytes, pdfjs) {
  let task;
  try {
    task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, useWasm: false, stopAtErrors: true, disableFontFace: true, enableXfa: false, verbosity: 0 });
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, PAGE_LIMIT); n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      pages.push({ page: n, items: items.filter((i) => typeof i.str === "string").map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width })) });
    }
    return { ok: true, pages, pagesTotal: doc.numPages, textItems: pages.reduce((n, p) => n + p.items.filter((i) => i.str.trim()).length, 0) };
  } catch (error) {
    const kind = error.name === "PasswordException" ? "protected" : "unreadable";
    return { ok: false, kind, reason: kind === "protected" ? "This PDF is password-protected." : `This PDF could not be read (${error.name}).` };
  } finally {
    await task?.destroy();
  }
}
