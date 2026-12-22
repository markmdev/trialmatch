import { alteration, EXONS, GENES, describe } from "../criteria-kit/variants.js";
import { diagnosisOf } from "../criteria-kit/tumor.js";
import { humanDay, METHOD, unitText } from "./screening.js";

const THERAPY_CLASSES = {
  osimertinib: { class: "EGFR-TKI", generation: 3 }, furmonertinib: { class: "EGFR-TKI", generation: 3 }, lazertinib: { class: "EGFR-TKI", generation: 3 }, aumolertinib: { class: "EGFR-TKI", generation: 3 },
  erlotinib: { class: "EGFR-TKI", generation: 1 }, gefitinib: { class: "EGFR-TKI", generation: 1 }, afatinib: { class: "EGFR-TKI", generation: 2 }, dacomitinib: { class: "EGFR-TKI", generation: 2 },
  sotorasib: { class: "KRAS-G12C-inhibitor" }, adagrasib: { class: "KRAS-G12C-inhibitor" },
  pembrolizumab: { class: "PD-1/PD-L1" }, nivolumab: { class: "PD-1/PD-L1" }, atezolizumab: { class: "PD-1/PD-L1" },
  carboplatin: { class: "platinum" }, cisplatin: { class: "platinum" },
};

const COLUMN_GAP = 24;
const ROW_TOLERANCE = 3;

export function extractReportFromText(rawText, name = "Pasted report", options) {
  const lines = rawText.split(/\r\n?|\n|\f/).map((text, i) => ({
    page: 0, line: i + 1, text, cells: text.split(/\t+/).map((c) => c.trim()).filter(Boolean),
  }));
  return parseReport(lines, name, { read: 1, total: 1 }, options);
}

export function linesOf(pages) {
  const lines = [];
  for (const { page, items } of pages) {
    const rows = [];
    for (const item of items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)) {
      const row = rows.at(-1);
      if (row && row.y - item.y <= ROW_TOLERANCE) row.items.push(item);
      else rows.push({ y: item.y, items: [item] });
    }
    for (const [index, row] of rows.entries()) {
      row.items.sort((a, b) => a.x - b.x);
      const cells = [];
      for (const item of row.items) {
        const last = cells.at(-1);
        if (last && item.x - last.end < COLUMN_GAP) {
          last.text += (item.x - last.end > 1 ? " " : "") + item.str;
          last.end = item.x + item.w;
        } else cells.push({ text: item.str, x: item.x, end: item.x + item.w });
      }
      const values = cells.map((c) => c.text.trim());
      lines.push({ page, y: row.y, line: index + 1, cells: values, text: values.join("  ") });
    }
  }
  return lines;
}

const LABELS = [
  [/age/, "age"], [/dob|date of birth/, "dob"], [/sex/, "sex"], [/weight/, "weight"], [/ecog(?: performance status| ps)?/, "ecog"],
  [/(?:est\. |estimated )?(?:creatinine clearance|crcl)(?: \((?:cockcroft-gault|measured 24-hour)(?:, (?:actual|ideal|adjusted) body weight)?\))?/, "crcl"],
  [/(?:serum )?creatinine(?: \(mg\/dL\))?|cr/, "creatinine"],
  [/egfr \(ckd-epi(?: 2021)?\)/, "egfr_rate"], [/absolute neutrophil count|absolute neutrophils|neutrophils \(abs\)|anc/, "anc"], [/platelets|plt/, "platelets"],
  [/hemoglobin|hgb|hb/, "hemoglobin"], [/total bilirubin|t\.? bili|bilirubin,\s*total/, "bilirubin"], [/specimen/, "specimen"], [/genes tested/, "tested"],
  [/treatment history complete/, "history"], [/prior(?: (?:therapy|treatment)(?: with)?)?|treatment|previously treated with/, "therapy"],
  [/report date/, "date"], [/(?:(?:primary|final|secondary|additional|clinical|pathologic(?:al)?) )?diagnos[ie]s/, "diagnosis"],
  [new RegExp(GENES.join("|")), "gene"],
].map(([label, key]) => [new RegExp("^(" + label.source + ")(?:\\s*:\\s*|\\s+|$)", "i"), key]);

const MONTHS = "january february march april may june july august september october november december".split(" ");

function reportDay(value) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const named = /^(?:([a-z]+)\s+(\d{1,2})|(\d{1,2})\s+([a-z]+)),?\s+(\d{4})$/i.exec(value);
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+\((MM\/DD|DD\/MM)\/YYYY\))?$/i.exec(value);
  let year, month, day;
  if (iso) [, year, month, day] = iso;
  else if (named) {
    const name = (named[1] ?? named[4]).toLowerCase();
    month = MONTHS.findIndex((m) => m === name || m.slice(0, 3) === name) + 1;
    day = named[2] ?? named[3];
    year = named[5];
  } else if (numeric) {
    const [, a, b, y, order] = numeric;
    if (!order && +a <= 12 && +b <= 12 && +a !== +b) return null;
    [month, day] = (order ? /^DD/i.test(order) : +a > 12) ? [b, a] : [a, b];
    year = y;
  } else return null;
  const date = [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
  const time = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : null;
}

function interpret(key, label, value, reportDate) {
  if (/\d\.\d{10}/.test(value)) return null;
  const note = METHOD_NOTE[key]?.exec(value);
  if (note) {
    if (label.includes("(")) return null;
    label = note[1];
    value = value.slice(0, note.index);
  }
  const m = (re) => re.exec(value);
  switch (key) {
    case "gene": return geneResult(label, value);
    case "age": {
      const age = m(/^(\d{1,3})(?:\s+y\/o|-year-old)?$/i)?.[1];
      return age && +age <= 120 && { facts: { age: { value: age, unit: "years" } }, display: `Age ${age}` };
    }
    case "sex": return /^(male|female)$/i.test(value) && { facts: { sex: { value: value.toLowerCase() } }, display: `Sex ${value.toLowerCase()}` };
    case "weight": { const w = m(/^(\d+(?:\.\d+)?) kg$/i); return w && { facts: { weight: { value: w[1], unit: "kg", date: reportDate } }, display: `Weight ${w[1]} kg` }; }
    case "ecog": return /^[0-4]$/.test(value) && { facts: { ecog: { value, date: reportDate } }, display: `ECOG ${value}` };
    case "creatinine":
    case "bilirubin": {
      if (!/mg\/dL/i.test(label + " " + value)) return null;
      const reading = m(/^(\d+(?:\.\d+)?)(?:\s*mg\/dL)?(?:\s*\((?:ULN\s+|(?:reference(?: range)?\s+)?(\d+(?:\.\d+)?)\s*[-–]\s*)(\d+(?:\.\d+)?)\))?$/i);
      if (!reading) return null;
      const [, amount, lower = 0, uln] = reading;
      if (uln && (+lower >= +uln || /\.\d{9}$/.test(uln))) return null;
      const name = key === "creatinine" ? "Serum creatinine" : "Bilirubin";
      const range = uln ? `ULN ${uln}` : "no reference range";
      return { facts: { [key]: { value: amount, unit: "mg/dL", ...(uln ? { uln } : {}), date: reportDate } }, display: `${name} ${amount} mg/dL (${range})` };
    }
    case "crcl": {
      const c = m(/^(\d+(?:\.\d+)?) mL\/min(?:,? \(?(?:actual|ideal|adjusted) body weight\)?)?$/i);
      const method = /cockcroft/i.test(label) ? "cockcroft-gault" : /measured 24-hour/i.test(label) ? "measured-24h" : null;
      const basis = method === "cockcroft-gault" ? /\b(actual|ideal|adjusted) body weight\b/i.exec(`${label} ${value}`)?.[1].toLowerCase() : undefined;
      const how = method === "cockcroft-gault" ? `Cockcroft-Gault${basis ? `, ${basis} body weight` : ""}` : method ? "measured 24-hour urine" : METHOD.unspecified;
      return c && { facts: { crcl: { value: c[1], unit: "mL/min", ...(method ? { method } : {}), ...(basis ? { weight_basis: basis } : {}), date: reportDate } }, display: `CrCl ${c[1]} mL/min (${how}), ${humanDay(reportDate) || "undated"}` };
    }
    case "egfr_rate": {
      const e = m(/^(\d+(?:\.\d+)?) mL\/min\/1\.73 ?m[2²]$/i);
      const method = /ckd-epi 2021/i.test(label) ? "ckd-epi-2021" : /ckd-epi/i.test(label) ? "ckd-epi" : null;
      return e && { facts: { egfr_rate: { value: e[1], unit: "mL/min/1.73m2", method: method ?? "unspecified", date: reportDate } }, display: `eGFR ${e[1]} mL/min/1.73 m² (${METHOD[method] ?? METHOD.unspecified})` };
    }
    case "anc":
    case "platelets": {
      const count = m(/^(\d+(?:\.\d+)?)(?:\s*((?:[x×]?\s*10(?:\^9|⁹|\(9\))\/L)|(?:K|[x×]?\s*10[*^E]3)?\/[uµμ]L|\/mcL|\/mm[3³]))?$/i);
      if (!count) return null;
      const [, amount, units] = count;
      const unit = !units ? null : /^\/mm/i.test(units) ? "/mm3" : units.startsWith("/") ? "/mcL" : "10^9/L";
      if (unit?.startsWith("/") && /\.\d{7}/.test(amount)) return null;
      const name = key === "anc" ? "ANC" : "Platelets";
      return { facts: { [key]: { value: amount, ...(unit ? { unit } : {}), date: reportDate } }, display: `${name} ${amount} ${unitText(unit) || "(unit not stated)"}` };
    }
    case "hemoglobin": {
      const h = m(/^(\d+(?:\.\d+)?)(?:\s*g\/(d?L))?$/i);
      if (!h) return null;
      if (!h[2]) return { facts: { hemoglobin: { value: h[1], date: reportDate } }, display: `Hemoglobin ${h[1]} (unit not stated)` };
      const unit = h[2].length === 1 ? "g/L" : "g/dL";
      if (unit === "g/L" && /\.\d{9}/.test(h[1])) return null;
      return { facts: { hemoglobin: { value: h[1], unit, date: reportDate } }, display: `Hemoglobin ${h[1]} ${unit}` };
    }
    case "specimen": {
      if (/\b(?:no|not|negative|without|possible|pending|unknown)\b|\?/i.test(value)) return null;
      const tissue = TISSUE.test(value);
      const plasma = PLASMA.test(value);
      if (tissue === plasma) return null;
      const type = tissue ? "tissue" : "plasma";
      return { facts: { specimen: { value: type } }, display: `Specimen ${type}` };
    }
    case "tested": {
      if (/\beGFR\b/.test(value)) return null;
      const genes = value.split(/,\s*/).map((g) => g.trim().toUpperCase());
      return genes.every((g) => GENES.includes(g)) && { tested: genes, display: `Genes tested: ${genes.join(", ")}` };
    }
    case "therapy": {
      const event = m(/^([a-z]+),\s*progression (.+)$/i);
      if (event) {
        const day = reportDay(event[2]);
        const prior = progression(event[1]);
        if (!day || !prior) return null;
        prior.therapy.progression_date = day;
        prior.display = `Prior ${prior.therapy.agent}, progression ${humanDay(day)}`;
        return prior;
      }
      const months = m(/^([a-z]+) (0[1-9]|1[0-2])\/(\d{4})\s*[-–]\s*(0[1-9]|1[0-2])\/(\d{4}), discontinued for progression$/i);
      if (months) {
        const [, drug, from, start, to, end] = months;
        if (start + from > end + to) return null;
        return progression(drug);
      }
      const t = m(/^([a-z]+)(?: (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}), ended for (progression|toxicity|completion))?$/i);
      const agent = t?.[1].toLowerCase();
      if (!Object.hasOwn(THERAPY_CLASSES, agent)) return null;
      const therapy = { agent, ...THERAPY_CLASSES[agent] };
      if (!t[2]) return { therapy, display: `Prior ${agent} (undated)` };
      if (!reportDay(t[2]) || !reportDay(t[3]) || t[2] > t[3]) return null;
      return { therapy: { ...therapy, start: t[2], end: t[3], outcome: t[4].toLowerCase(), systemic: true }, display: `Prior ${agent} ${humanDay(t[2])} → ${humanDay(t[3])}, ${t[4].toLowerCase()}` };
    }
    case "history": return /^(yes|no)$/i.test(value) && { history_complete: /^yes$/i.test(value), display: `Treatment history complete: ${value.toLowerCase()}` };
    case "diagnosis": {
      if (/\b(?:no|not|negative|excluded|ruled out|family history)\b/i.test(value)) return null;
      const site = diagnosisOf(value);
      const short = { nsclc: "NSCLC", sclc: "SCLC" }[site?.histology] ?? (/\blung adenocarcinoma\b/i.test(value) ? "Lung adenocarcinoma" : `${site?.site} cancer`);
      return site && { tumor: { site: site.site, histology: site.histology, label: short }, display: `Diagnosis ${short}` };
    }
    default: return null;
  }
}

const CODING = { "EGFR:L858R": "2573T>G", "EGFR:T790M": "2369C>T", "KRAS:G12C": "34G>T" };

function proteinId(gene, text) {
  if (gene === "EGFR" && /^(?:p\.)?E746_A750del$/i.test(text)) return "exon19del";
  if (gene === "EGFR" && /^(?:p\.)?Leu858Arg$/i.test(text)) return "L858R";
  if (gene === "KRAS" && /^(?:p\.)?G12C mutation$/i.test(text)) return "G12C";
  return alteration(text.replace(/^p\.(?=[A-Z]\d)/i, ""));
}

const CALL = /(?:^|[\s,:;–—-]+)\(?(not detected|negative|absent|wild[- ]?type|not found|detected|positive)\)?$/i;
const isNegative = (call) => call && !/^(?:detected|positive)$/i.test(call[1]);

function geneAnnotations(value) {
  const vaf = /[,\s]+(?:VAF\s+)?(\d+(?:\.\d+)?)%(?:\s+VAF)?$/i.exec(value);
  if (vaf) value = value.slice(0, vaf.index);
  value = value.replace(/^positive\s+\((L858R)\)$/i, "$1 positive");
  const copy = /[,\s]+(\()?(?:copy number\s+|CN(?:\s*[:=]\s*|\s+))(\d+(?:\.\d+)?)(\))?(?=$|\s+[-–—])/i.exec(value);
  const copies = copy && Boolean(copy[1]) === Boolean(copy[3]) ? copy[2] : null;
  if (copies) value = value.replace(copy[0], "");
  return { value, vaf, copies, status: CALL.exec(value) };
}

function geneResult(gene, raw, sharedNegative = false) {
  if (gene !== "EGFR" && /^positive\s+\(/i.test(raw)) return null;
  let { value, status, copies, vaf } = geneAnnotations(raw);
  if (sharedNegative && status && !isNegative(status)) return null;
  const negative = sharedNegative || isNegative(status);
  if (gene === "ALK" && /^positive$/i.test(raw)) return { detected: { gene }, display: "ALK positive" };
  if (status) value = value.slice(0, status.index).trim();
  if (!value) return negative && !copies && !vaf ? { negative: gene, display: gene + " not detected" } : null;
  const exon = /(?:,\s*exon (\d+)|\s*\(exon (\d+)\))$/i.exec(value);
  if (exon) value = value.slice(0, exon.index);
  const coding = /(?:^c\.(\d+[ACGT]>[ACGT])\s+|\s+\(c\.(\d+[ACGT]>[ACGT])\)$)/i.exec(value);
  if (coding) value = value.replace(coding[0], "");
  const protein = /\s*\(((?:p\.)?[A-Z]\d+[A-Za-z0-9_*]+)\)$/i.exec(value);
  const base = protein ? value.slice(0, protein.index) : value;
  const id = proteinId(gene, base);
  if (!id || (exon && (gene !== "EGFR" || EXONS[id] !== Number(exon[1] ?? exon[2]))) || (copies && id !== "amplification")) return null;
  if (coding && CODING[`${gene}:${id}`] !== (coding[1] ?? coding[2]).toUpperCase()) return null;
  if (protein && proteinId(gene, protein[1]) !== id) return null;
  const detail = protein?.[1] ?? (base.includes("_") ? base : undefined);
  if (negative) return { negative: gene, excluded: id, display: describe(gene, id) + " not detected" };
  if (vaf && (+vaf[1] <= 0 || +vaf[1] > 100)) return null;
  const detected = { gene, alteration: id, ...(detail ? { detail } : {}), ...(copies ? { copy_number: copies } : {}) };
  return { detected, display: describe(gene, id) + (detail ? ` (${detail})` : "") + (copies ? `, copy number ${copies}` : "") };
}

const geneName = (text) => text.toUpperCase().replace(/^HER2$/, "ERBB2").replace(/^NTRK\d$/, "NTRK");
const MENTION = new RegExp("\\b(" + GENES.join("|") + "|HER2|NTRK[123])\\b", "gi");
const CLINICAL = /\b(?:crcl|eGFR|creatinine|cr|anc|neutrophils?|platelets?|plt|hemoglobin|hgb|hb|bilirubin|bili|ecog|performance status|age|dob|date of birth|treatment|diagnosis|NSCLC|specimen|weight|AST|ALT|WBC|y\/o|year-old)\b/i;
const UNSCREENED = /\b(?:stage|tnm|pd[- ]?l1|(?:brain|cns) (?:metastas[ie]s|mets)|interstitial lung disease|ild|pneumonitis|qtc)\b/i;
const THERAPY_HISTORY = /\b(?:prior|progressed on|cycles?|s\/p|discontinued|lines? of therapy|PD(?!-))\b/i;
const THERAPY = new RegExp("\\b(" + Object.keys(THERAPY_CLASSES).join("|") + ")\\b", "i");
const RENAL = /^\s*:?\s*(?:\d+(?:\.\d+)?\s*mL\/min|\(ckd-epi)/i;
const BARE_DIAGNOSIS = /^(?:metastatic\s+|stage\s+(?:[IV]+|[1-4])[abc]?\s+)?(?:nsclc(?:(?:,\s*adenocarcinoma)| \(adenocarcinoma\))?|lung adenocarcinoma|non[- ]small cell lung (?:cancer|carcinoma))$/i;
const TISSUE = /\b(?:tissue|ffpe|core biopsy)\b/i;
const PLASMA = /\b(?:plasma|ctDNA|liquid biopsy)\b/i;
const AGE = /^(\d{1,3})(?:(?:\s+y\/o|-year-old)\b(?:\s+(female|male|woman|man)\b)?|([MF])(?=\s+(?:w\/|with)\s))/i;
const SECTION = /^(?:hpi|assessment|(?:clinical |oncologic )?history|molecular|genomics|labs?|oncology note|findings|results)(?:\s*\(([^()]*)\))?\s*:\s*/i;
const simpleSpecimen = (text) => [TISSUE, PLASMA].some((pattern) => pattern.exec(text)?.[0] === text);
const unknownSection = (detail) => detail && !simpleSpecimen(detail);
const NEGATIVE_LIST = /^(?:pertinent negatives?|negative(?: for)?|no(?: (?:alterations?|mutations?|variants?) detected)?|absent|not detected|not found|wild[- ]?type)\b\s*:?\s*/i;

function field(text, columns = []) {
  text = text.trim().replace(/\.$/, "");
  const specimen = /^[\w -]+\s*\(([^()]*)\)(?:\s+(\d{1,2}\/\d{1,2}\/\d{4}))?:$/i.exec(text);
  if (specimen && (specimen[2] || SECTION.test(text)) && (TISSUE.test(specimen[1]) || PLASMA.test(specimen[1]))) return { key: "specimen", label: "Specimen", value: text };
  text = text.replace(SECTION, "");
  if (BARE_DIAGNOSIS.test(text)) return { key: "diagnosis", label: "Diagnosis", value: text };
  for (const [pattern, key] of LABELS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const label = match[1];
    const value = text.slice(match[0].length).trim();
    if (key !== "gene") return { key, label, value };
    if (label === "eGFR" || (label.toUpperCase() === "EGFR" && RENAL.test(value || columns[0]))) return { key: "egfr_rate", label, value };
    return { key, label: label.toUpperCase(), value };
  }
  const header = /\breport date:\s*(.*)$/i.exec(text);
  return header && { key: "date", label: "Report date", value: header[1] };
}

const LAB_FIELDS = new Set(["hemoglobin", "anc", "platelets", "crcl", "egfr_rate", "creatinine", "bilirubin"]);

function partsOf(text) {
  const parts = [];
  let start = 0;
  let depth = 0;
  for (const { index, 0: ch } of text.matchAll(/[(),;]|\.(?=\s)/g)) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (!depth) {
      const tail = text.slice(index + 1).replace(/^\s*and\s+/i, "");
      const next = field(tail.split(/[,;]/, 1)[0]);
      if (ch === "." && next?.key !== "ecog") {
        const previous = field(text.slice(start, index));
        if (!previous?.value || (next?.key !== "gene" && !LAB_FIELDS.has(next?.key))) continue;
      }
      if (next?.value || next?.key === "date" || next?.key === "gene") {
        parts.push({ text: text.slice(start, index).trim(), sentenceEnd: ch === "." });
        start = text.length - tail.length;
      }
    }
  }
  parts.push({ text: text.slice(start).trim() });
  return parts.filter((p) => p.text);
}

function reportFields(text, columns) {
  text = text.replace(/^[-•]\s*/, "");
  const whole = field(text, columns);
  const single = [{ text, ...whole }];
  const section = SECTION.exec(text);
  const body = text.slice(section?.[0].length ?? 0).replace(/\.$/, "");
  if (columns.length || whole?.key === "tested" || !body) {
    if (whole?.key === "gene" && unknownSection(section?.[1])) return [{ text }];
    if (whole?.key === "gene") {
      const { status, vaf, copies } = geneAnnotations([whole.value, ...columns].join(" "));
      single[0].bare = !status;
      single[0].measured = Boolean(vaf || copies);
    }
    return single;
  }
  const header = NEGATIVE_LIST.exec(body);
  const rest = header ? body.slice(header[0].length) : body;
  const parts = partsOf(rest).map((part) => ({ ...part, ...field(part.text) }));
  if ((header && parts[0]?.key !== "gene") || parts.some((p) => p.key === "tested")) return single;
  let shared = Boolean(header);
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.sentenceEnd) shared = Boolean(header);
    if (part.key !== "gene") {
      shared = Boolean(header);
      continue;
    }
    const { status: call, vaf, copies } = geneAnnotations(part.value);
    if (isNegative(call)) {
      const separate = parts.length === 2 && !call.index && parts[i - 1]?.label === part.label && parts[i - 1].value;
      shared = Boolean(header || !separate);
    } else if (call && !header) shared = false;
    part.negative = shared;
    part.bare = !call && !shared;
    part.measured = Boolean(vaf || copies);
  }
  if (parts.some((p) => p.key === "gene" && !p.negative) &&
      (unknownSection(section?.[1]) || parts.some((p) => unknownSection(SECTION.exec(p.text)?.[1])))) return [{ text }];
  return parts;
}

function mentionedGenes(text) {
  const genes = [];
  for (const match of text.matchAll(MENTION)) {
    const name = match[0];
    const gene = geneName(name);
    const rest = text.slice(match.index + name.length);
    if (name === "eGFR" || (gene === "EGFR" && RENAL.test(rest))) continue;
    if (name === "met" && /^\s+with\b/i.test(rest)) continue;
    genes.push(gene);
  }
  return genes;
}

const POSITIVE_SECTION = /^(?:(?:positive|detected) (?:results|findings|variants|alterations|mutations|biomarkers)|molecular findings)\s*:?$/i;
const NEUTRAL_HEADING = /^(?:biomarkers|findings|molecular pathology report|oncology consult(?: \d{1,2}\/\d{1,2}\/\d{4})?)\s*:?$/i;
const OPEN_CLAUSE = /[,:]$|\b(?:or|nor|and|for|of|in|without|excluding)$/i;
const QUALIFIER = /\b(?:not|untested|pending|family|sister|brother|mother|father|suspected|possible|uncertain|hypothe\w+|rule[ds]? out|wild[- ]?type|without|excluded|absent|unknown|screened out|eligible if|assay includes|negative (?:for|biomarkers)|none detected)\b|\?|^(?:prior|previous|negative)\s*:?$/i;
const TRAILING_CALL = /^(?:(?:was |were )?(?:not (?:detected|tested|identified|found)|negative|absent|wild[- ]?type)|none detected|family history(?: only)?|(?:testing )?pending)\.?$/i;
const REPORT_HEADER = /^(?:sample|specimen|report|accession|diagnos[ie]s|stage|tnm|date|pd[- ]?l1)\b/i;

function neutralClinical(text) {
  const line = text.replace(/\.$/, "");
  if (/^stage(?:\s*:\s*|\s+)(?:0|(?:I{1,3}|IV|[1-4])[abc]?)$/i.test(line)) return true;
  if (/^tnm(?:\s*:\s*|\s+)T[0-4][abc]?N[0-3]M[01][abc]?$/i.test(line)) return true;
  if (/^pd-l1(?:\s+tps)?(?:\s*:\s*|\s+)(?:\d{1,2}(?:\.\d+)?|100(?:\.0+)?)\s*%$/i.test(line)) return true;
  const date = /^date(?:\s*:\s*|\s+)(.+)$/i.exec(line);
  return Boolean(date && reportDay(date[1]));
}

function completeHeader({ key, value }) {
  if (key === "specimen") return simpleSpecimen(value) || /^core biopsy,\s*(?:liver|lung|bone|lymph node)$/i.test(value);
  if (key !== "diagnosis") return true;
  const [diagnosis, ...stages] = value.split(/,\s*(?=stage\b)/i);
  return BARE_DIAGNOSIS.test(diagnosis) && stages.length <= 1 && stages.every(neutralClinical);
}

function scopeGeneLines(rows) {
  const run = [];
  let qualifier = null;
  for (const [i, row] of rows.entries()) {
    if (row.prequalified) qualifier = { measured: false, open: true };
    const { source, pending, missed, unresolved } = row;
    const text = source.text.trim();
    const values = pending.flatMap((p) => p.options);
    row.detected = values.some((o) => o.detected);
    const only = values.length === 1 ? values[0] : null;
    const unread = row.held || row.partial || missed.length || unresolved.length;
    if ((!unread && only?.tumor) || (unread && neutralClinical(text))) continue;
    if (NEUTRAL_HEADING.test(text) || (!unread && (row.metadata || (only?.facts?.ecog && qualifier?.open)))) {
      missed.length = 0;
      row.metadata = true;
      if (qualifier && !qualifier.measured) qualifier.open = true;
      continue;
    }
    if (POSITIVE_SECTION.test(text)) {
      qualifier = null;
      missed.length = 0;
    } else if (unread) {
      const { value, vaf } = geneAnnotations(text);
      const protein = /^[A-Z][A-Z0-9]+\s*:?\s+p\.[A-Z]\d+[A-Z*](\s+\(c\.[^)]+\))?$/i.exec(value);
      const measured = Boolean(protein && (vaf || protein[1]));
      const separateField = (row.geneField && /^\w+\s*:/.test(text)) || measured;
      if (text.replace(SECTION, "") && !/^(?:other findings:|positive|detected|TMB\s+\d+(?:\.\d+)?\s+mut\/Mb)$/i.test(text)) {
        const trailing = !rows[i + 1]?.geneField && TRAILING_CALL.test(text);
        for (const prior of run) if (trailing || (prior.bare && (!separateField || !prior.measured))) prior.held = true;
      }
      if (!measured || !qualifier) qualifier = { measured, open: OPEN_CLAUSE.test(text) || QUALIFIER.test(text) || REPORT_HEADER.test(text) };
    } else if (qualifier?.open && row.detected) {
      row.held = true;
    } else if (row.bare) {
      const independent = qualifier?.measured && row.measured;
      row.held = Boolean(qualifier && !independent);
      if (independent) qualifier = null;
      if (!run.at(-1)?.bare) run.length = 0;
      run.push(row);
      continue;
    } else if (values.some((o) => o.negative)) {
      if (!row.geneField || !/^\w+\s*:/.test(text)) qualifier ??= { measured: row.geneField, open: OPEN_CLAUSE.test(text) };
    } else {
      qualifier = null;
    }
    run.length = 0;
    if (row.detected && !row.held) run.push(row);
  }
}

function attachGeneContext(rows) {
  const run = [];
  let lead = null;
  for (const [i, row] of rows.entries()) {
    if (row.detected && !row.held) {
      row.context = { before: rows[i - 1]?.source ?? null, after: rows[i + 1]?.source ?? null };
      if (lead && lead !== row.context.before) row.context.lead = lead;
      run.push(row.context);
    } else if (!row.metadata || row.partial || row.missed.length) {
      lead = row.held || row.partial || row.missed.length ? row.source : null;
      if (lead) for (const context of run) if (context.after !== lead) context.tail = lead;
      run.length = 0;
    }
  }
}

function completeGeneListPart({ key, text, value }) {
  if (key === "diagnosis") return BARE_DIAGNOSIS.test(value);
  if (key === "specimen") return simpleSpecimen(value);
  if (key === "date") return /^report date\b/i.test(text);
  if (key) return true;
  const age = AGE.exec(text);
  if (!age) return Boolean(progressionIn(text, true));
  const rest = text.slice(age[0].length).trim().replace(/^(?:with|w\/)\s+/i, "").replace(/,\s*dx \d{1,2}\/\d{4}$/i, "");
  return !rest || BARE_DIAGNOSIS.test(rest);
}

function progression(drug) {
  const agent = drug.toLowerCase();
  if (!Object.hasOwn(THERAPY_CLASSES, agent)) return null;
  return { therapy: { agent, ...THERAPY_CLASSES[agent], outcome: "progression" }, display: `Prior ${agent} (progression)` };
}

function progressionIn(text, exact = false) {
  const prior = /^(?:progressed on ([a-z]+)(?: (?:0?[1-9]|1[0-2])\/\d{4}( with .+)?|( per CT\b.*))?|s\/p ([a-z]+) with PD|([a-z]+) \(progression\))$/i.exec(text);
  if (!prior || (exact && (prior[2] || prior[3]))) return null;
  return progression(prior[1] ?? prior[4] ?? prior[5]);
}

function clinicalProse(text, reportDate) {
  const options = [];
  for (const sentence of text.replace(SECTION, "").split(/(?:[.;]\s+|[.]$)/)) {
    if (/\b(?:no|not|never treated|denies|without|possible|suspected|prior to|family history|if|pending|negative|absent)\b|\?/i.test(sentence)) continue;
    const age = AGE.exec(sentence);
    if (age) {
      options.push(interpret("age", "", age[1]));
      const sex = age[2] ?? age[3];
      if (sex) options.push(interpret("sex", "", /^(f|female|woman)$/i.test(sex) ? "female" : "male"));
      const diagnosis = /\b(?:with|w\/)\s+([^,]+)/i.exec(sentence)?.[1].trim();
      if (diagnosis && BARE_DIAGNOSIS.test(diagnosis)) options.push(interpret("diagnosis", "", diagnosis));
    }
    for (const match of sentence.matchAll(/\bECOG(?: PS| performance status)?\s*:?\s+([0-4])\b(?!\s*(?:[-–—/+]|\.\d|to\b|or\b))/gi)) {
      options.push(interpret("ecog", "", match[1], reportDate));
    }
    const prior = progressionIn(sentence);
    if (prior) options.push(prior);
    const dated = /^(?:[-•]\s*)?(?:0?[1-9]|1[0-2])\/\d{4}:\s*([a-z]+)\s+\d+(?:\.\d+)?\s*mg\b/i.exec(sentence);
    if (dated) options.push(interpret("therapy", "", dated[1]));
  }
  return options.filter(Boolean);
}

export const MANUAL = "Entered by hand";
export const kindOf = (option) => option.kind ?? (option.facts ? Object.keys(option.facts)[0] : geneOf(option) ? "gene" : option.therapy ? "therapy" : option.tumor ? "diagnosis" : null);

const METHOD_NOTE = {
  crcl: /\s*\((cockcroft-gault(?:, (?:actual|ideal|adjusted) body weight)?|measured 24-hour(?: urine)?)\)$/i,
  egfr_rate: /\s*\((ckd-epi(?: 2021)?)\)$/i,
};

// WHY: a correction starts from everything the report line said. Losing the method, the upper limit or the outcome would change which trials a value conflicts with.
export function manualText(option) {
  const kind = kindOf(option);
  if (kind === "gene") return option.display;
  if (kind === "diagnosis") return option.tumor.label;
  if (kind === "therapy") {
    const { agent, start, end, outcome, progression_date } = option.therapy;
    if (progression_date) return `${agent}, progression ${humanDay(progression_date)}`;
    return start ? `${agent} ${humanDay(start)} to ${humanDay(end)}, ended for ${outcome}` : outcome ? `${agent} (${outcome})` : agent;
  }
  const { value, unit, uln, method, weight_basis: basis } = option.facts[kind];
  if (kind === "age") return value;
  const how = method === "measured-24h" ? "measured 24-hour urine" : method !== "unspecified" && METHOD[method];
  const note = uln ? `ULN ${uln}` : [how, basis && `${basis} body weight`].filter(Boolean).join(", ");
  return [value, unitText(unit), note && `(${note})`].filter(Boolean).join(" ");
}

function manualTherapy(value) {
  const ended = progressionIn(value);
  if (ended) return ended;
  const dated = /^([a-z]+) (.+?) to (.+?), (ended for \w+)$/i.exec(value);
  return interpret("therapy", "", dated ? `${dated[1]} ${reportDay(dated[2])} to ${reportDay(dated[3])}, ${dated[4]}` : value);
}

const MANUAL_FIELDS = ["age", "sex", "weight", "ecog", "crcl", "egfr_rate", "creatinine", "hemoglobin", "anc", "platelets", "bilirubin", "gene", "therapy", "specimen", "diagnosis"];

export function manualDraft(text) {
  const parsed = field(text);
  if (parsed && MANUAL_FIELDS.includes(parsed.key)) {
    // WHY: a result readable only in isolation may belong to a relative or a negative list. Keep the quote, but require a new call.
    if (parsed.key === "gene" && manualOption("gene", text)) return { kind: "gene", text: parsed.label };
    const keepLabel = parsed.key === "gene" || parsed.label.includes("(");
    return { kind: parsed.key, text: keepLabel ? text : parsed.value || text };
  }
  if (mentionedGenes(text).length) return { kind: "gene", text };
  if (THERAPY.test(text) || THERAPY_HISTORY.test(text)) return { kind: "therapy", text };
  return null;
}

export function manualOption(kind, input) {
  if (!MANUAL_FIELDS.includes(kind) || input == null) return null;
  const data = typeof input === "object" ? input : { value: input };
  const date = data.date ? reportDay(data.date) : null;
  if (data.date && !date) return null;
  let label = kind;
  let value = [data.value, data.unit].filter((v) => v != null).join(" ").trim();
  if (kind === "gene") {
    const row = field(data.gene ? `${data.gene} ${data.alteration ?? value}` : value);
    if (row?.key !== "gene") return null;
    ({ label, value } = row);
  }
  if (!value || /[\r\n\t]/.test(value)) return null;
  const option = kind === "therapy" ? manualTherapy(value) : interpret(kind, label, value, date);
  if (!option || (["anc", "platelets", "hemoglobin"].includes(kind) && !option.facts[kind].unit)) return null;
  const source = { file: MANUAL, page: 0, line: 0, text: MANUAL };
  return { id: `manual:${kind}:${option.display}`, kind, label, ...option, source, manual: true };
}

export function extractFacts(pages, file, pagesTotal = pages.length, options) {
  return parseReport(linesOf(pages), file, { read: pages.length, total: pagesTotal }, options);
}

function parseReport(lines, file, pages, { asOf = new Date().toISOString().slice(0, 10) } = {}) {
  const rows = [];
  let reportDate = null;
  let omittedIdentifiers = 0;
  let prequalified = false;
  for (const line of lines) {
    const [first, ...columns] = line.cells;
    if (!first) continue;
    const birthLine = /^(?:dob|date of birth)\b/i.test(first);
    if (/^\s*(?:patient(?:\s+(?:name|id|mrn|dob))?|mrn|name)\s*:/i.test(line.text)) {
      omittedIdentifiers++;
      if (/^patient\s*:/i.test(first) && QUALIFIER.test(first)) prequalified = true;
      continue;
    }
    const source = { file, page: line.page, line: line.line, text: line.text };
    const pending = [];
    const missed = [];
    const unresolved = [];
    const row = { source, pending, missed, unresolved, birthLine, prequalified };
    if (!birthLine) prequalified = false;
    rows.push(row);
    if (birthLine) {
      const birth = reportDay(line.cells.join(" ").replace(/^(?:dob|date of birth)\s*:?\s*/i, ""));
      const day = reportDate ?? reportDay(asOf);
      if (birth && day && birth <= day) {
        const years = +day.slice(0, 4) - +birth.slice(0, 4) - Number(day.slice(5) < birth.slice(5));
        const age = interpret("age", "", String(years));
        if (age) {
          source.text = `Calculated from date of birth as of ${humanDay(day)}`;
          pending.push({ label: "Age", options: [age] });
          continue;
        }
      }
      missed.push("DOB (date unclear)");
      continue;
    }
    const parts = reportFields(first, columns);
    if (parts.length === 1 && REPORT_HEADER.test(first) && !completeHeader(parts[0])) row.partial = true;
    const genes = mentionedGenes(line.text);
    const geneList = genes.length > 0 && /[,;]/.test(line.text);
    let date = reportDate;
    for (const { text: part, key, label, value, negative } of parts) {
      const values = value ? [[value, ...columns].join(" ")] : columns;
      const text = parts.length === 1 ? line.text : part;
      if (key === "date") {
        date = values.length === 1 ? reportDay(values[0]) : null;
        if (!date) missed.push(text);
        unresolved.push(...mentionedGenes(text));
        continue;
      }
      const read = (v) => interpret(key, label, v, date);
      const joined = key === "gene" && values.length > 1 && read(values.join(" "));
      const parsed = negative ? [geneResult(label, value, true)] : joined ? [joined]
        : key === "diagnosis" ? [read(values.join(" "))] : values.map(read);
      const options = key === "gene" && !parsed.every(Boolean) ? [] : parsed.filter(Boolean);
      const readGenes = options.flatMap((o) => o.tested ?? [geneOf(o)]);
      unresolved.push(...mentionedGenes(text).filter((gene) => !readGenes.includes(gene)));
      if (options.length) {
        if (key === "specimen" && /[,;]\s*\w+\s+\w+/.test(value?.replace(/\([^()]*\)/g, ""))) row.partial = true;
        pending.push({ label, options });
        continue;
      }
      const prose = (!key || (!geneList && key === "ecog")) && !columns.length ? clinicalProse(part, date) : [];
      for (const option of prose) pending.push({ label: option.display.split(" ")[0], options: [option] });
      if (prose.length && (key === "ecog" || !completeGeneListPart({ text: part }))) row.partial = true;
      const missedTherapy = THERAPY_HISTORY.test(part) && !prose.some((o) => o.therapy);
      if ((!prose.length || missedTherapy) && (geneList || !/^synthetic\b/i.test(part))) missed.push(text);
    }
    const splitCall = parts.some((p) => p.sentenceEnd) && pending.some((p) => p.options.some((o) => o.detected));
    const incomplete = missed.length > 0 || unresolved.length > 0 || !parts.every(completeGeneListPart);
    row.held = geneList && incomplete;
    if (splitCall) {
      const standalone = parts.every((p) => p.key === "gene" || p.key === "ecog" || LAB_FIELDS.has(p.key));
      row.held = incomplete || row.partial || !standalone || pending.some((p) => p.options.some((o) => o.negative));
    }
    row.geneField = parts.length === 1 && parts[0].key === "gene" && field(first)?.key === "gene";
    row.metadata = parts.every((p) => p.key === "date" || (p.key === "specimen" && !p.value.endsWith(":")));
    row.bare = parts.some((p) => p.bare);
    row.measured = row.bare && parts.every((p) => !p.bare || p.measured);
    if (!row.held) reportDate = date;
    if (missed.length > 1) missed.splice(0, missed.length, missed.length === parts.length ? line.text : missed.join("; "));
  }
  const reportLines = rows.filter((row) => !row.birthLine);
  scopeGeneLines(reportLines);
  attachGeneContext(reportLines);
  const readings = [];
  const unread = [];
  const unreadGenes = new Set();
  for (const { source, context, pending, missed, unresolved, held } of rows) {
    if (held) {
      unread.push(source.text);
      for (const gene of mentionedGenes(source.text)) unreadGenes.add(gene);
      continue;
    }
    for (const { label, options } of pending) {
      const id = [file, source.page, source.line, readings.length].join(":");
      readings.push({ id, label, options: options.map((o) => o.detected ? { ...o, source, context } : { ...o, source }), source });
    }
    for (const gene of unresolved) unreadGenes.add(gene);
    unread.push(...missed);
  }
  const { candidates, ambiguities } = foldReadings(file, readings);
  const diagnoses = candidates.filter((c) => c.tumor);
  const mixed = new Set(diagnoses.map((c) => `${c.tumor.site}:${c.tumor.histology}`)).size > 1;
  if (mixed) unread.push(...diagnoses.map((c) => c.source.text));
  const unreadClinical = unread.filter((line) => CLINICAL.test(line) || UNSCREENED.test(line) || THERAPY_HISTORY.test(line) || THERAPY.test(line) || [...line.matchAll(MENTION)].some((m) => unreadGenes.has(geneName(m[0]))));
  return { omittedIdentifiers, unreadClinical, candidates: mixed ? candidates.filter((c) => !c.tumor) : candidates, ambiguities, unread, unreadGenes: [...unreadGenes], pages, reportDate };
}

const geneOf = (option) => option.detected?.gene ?? option.negative ?? null;
const valueOf = (option) => JSON.stringify(option.facts ?? option.history_complete ?? option.detected ?? [option.negative, option.excluded]);

export const sourceLocation = (source) => source.page ? `p${source.page}` : `line ${source.line}`;

function toldApart(option, field, options) {
  if (!option.facts || options.filter((o) => o.display === option.display).length === 1) return option;
  const date = option.facts[field].date;
  return { ...option, display: `${option.display}, ${humanDay(date) || `undated, ${sourceLocation(option.source)}`}` };
}

function foldReadings(file, readings) {
  const negatives = readings.flatMap((r) => r.options).filter((o) => o.negative);
  const fieldOf = (option) => {
    if (option.facts) return Object.keys(option.facts)[0];
    if (option.history_complete !== undefined) return "history_complete";
    const gene = geneOf(option);
    if (!gene) return null;
    if (negatives.some((o) => o.negative === gene && !o.excluded)) return gene;
    const id = option.detected?.alteration ?? option.excluded;
    return negatives.some((o) => o.negative === gene && o.excluded === id) ? `${gene}:${id}` : null;
  };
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
      else {
        const hit = options[0].detected;
        const duplicate = hit && candidates.find((c) => c.detected?.gene === hit.gene && c.detected.alteration === hit.alteration && c.detected.copy_number === hit.copy_number);
        if (!duplicate) candidates.push({ id, label, ...options[0] });
        else if (!duplicate.detected.detail && hit.detail) Object.assign(duplicate, { id, label, ...options[0] });
      }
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

// WHY: a gene result the report states but the navigator has not confirmed is unknown, never "tested, nothing found".
function unconfirmedGenes(found, confirmed) {
  const stillOpen = (id, option) => geneOf(option) && geneOf(confirmed.get(id) ?? {}) !== geneOf(option);
  const open = [...found.candidates.filter((c) => stillOpen(c.id, c)), ...found.ambiguities.flatMap((a) => a.options.filter((o) => stillOpen(a.id, o)))];
  const answered = new Set([...confirmed.values()].filter((c) => c.manual).map(geneOf));
  return [...new Set([...open.map(geneOf), ...found.unreadGenes.filter((gene) => !answered.has(gene))].filter(Boolean))];
}

export function profileFrom(found, confirmed, { asOf }) {
  const choices = [...confirmed.values()];
  if (choices.some((c) => c.manual)) {
    const readings = choices.map((c) => ({ ...c, options: [c] }));
    const { ambiguities } = foldReadings(MANUAL, readings);
    const rivals = ambiguities[0]?.options ?? choices.filter((c) => c.tumor);
    if (rivals.length > 1) throw new RangeError(`Choose one: ${rivals.map((c) => c.display).join(" or ")}. They conflict, so they cannot both be used.`);
  }
  const profile = { label: "Imported report (confirmed facts only)", as_of: asOf, facts: {}, genomics: { tested_genes: [], detected: [], unconfirmed_genes: [] }, therapies: { history_complete: false, items: [] } };
  profile.unreadCount = found.unread.length;
  profile.omittedIdentifiers = found.omittedIdentifiers;
  const wholeGeneNegatives = new Set();
  const tested = new Set();
  for (const c of choices) {
    const sourced = (fact) => c.manual ? { ...fact, source: MANUAL } : fact;
    if (c.facts) {
      for (const [key, fact] of Object.entries(c.facts)) profile.facts[key] = sourced(fact);
    }
    for (const gene of c.tested ?? []) tested.add(gene);
    if (c.negative) {
      (profile.genomics.negative ??= []).push(sourced({ gene: c.negative, alteration: c.excluded }));
      tested.add(c.negative);
      if (!c.excluded && !c.manual) wholeGeneNegatives.add(c.negative);
    }
    if (c.detected) {
      if (c.detected.alteration) profile.genomics.detected.push(sourced(c.detected));
      else (profile.genomics.positive ??= []).push(sourced(c.detected));
      tested.add(c.detected.gene);
    }
    if (c.therapy) profile.therapies.items.push(sourced(c.therapy));
    if (c.history_complete !== undefined) profile.therapies.history_complete = c.history_complete;
    if (c.tumor) profile.tumor = sourced(c.tumor);
  }
  profile.genomics.tested_genes = [...tested];
  // WHY: with pages left unread, only a confirmed not-detected line says a gene is negative; the panel list alone does not.
  const beyond = found.pages.total > found.pages.read ? profile.genomics.tested_genes.filter((g) => !wholeGeneNegatives.has(g)) : [];
  const unspecified = (profile.genomics.positive ?? []).map((p) => p.gene);
  profile.genomics.unconfirmed_genes = [...new Set([...unconfirmedGenes(found, confirmed), ...beyond, ...unspecified])];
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
    return { ok: false, kind, reason: kind === "protected" ? "This PDF is password-protected." : "This PDF could not be read. Paste the report text instead." };
  } finally {
    await task?.destroy();
  }
}
