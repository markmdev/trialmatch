import { compare } from "./decimal.js";
import { canonical, plausibleRange } from "./units.js";

const OP_WORDS = [
  [/^(?:≥|at least|no less than|not less than)/i, ">="],
  [/^(?:≤|no (?:more|greater) than|not (?:more|greater) than|not exceeding|not to exceed)/i, "<="],
  [/^(?:>|greater than|more than|higher than|above)/i, ">"],
  [/^(?:<|less than|lower than|below)/i, "<"],
];
const NUM = /^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?|\.\d+)/;

const PAREN = String.raw`(?: ?\((?:[^()]{1,40})\))?`;
const ALIAS = (names) => String.raw`(?: ?\((?:${names})\))?`;
const AST = String.raw`(?:AST|SGOT|aspartate (?:amino)?transferase|aspartate transaminase)${ALIAS("AST|SGOT")}(?: ?[\[(](?:SGOT|serum glutamic oxaloacetic transaminase)[\])])?`;
const ALT = String.raw`(?:ALT|SGPT|alanine (?:amino)?transferase|alanine transaminase)${ALIAS("ALT|SGPT")}(?: ?[\[(](?:SGPT|serum glutamic pyruvic transaminase)[\])])?`;
const CRCL_QUAL = String.raw`(?:(calculated|estimated|measured|measured or calculated|calculated or measured|measured or estimated|estimated or measured|24[- ]hour urine) )?`;

const NAMES = [
  { analytes: ["ast", "alt"], source: String.raw`(?:${AST} ?(?:\/|and|&) ?${ALT}|${ALT} ?(?:\/|and|&) ?${AST}|(?:serum )?(?:transaminases|aminotransferases) ?\((?:AST ?(?:\/|and) ?ALT|ALT ?(?:\/|and) ?AST)\)|AST and ALT both|both AST and ALT)` },
  { analytes: ["ast"], source: AST },
  { analytes: ["alt"], source: ALT },
  { analytes: ["anc"], source: String.raw`(?:absolute neutrophil(?:s| count| counts)?(?: \(ANC\))?|ANC|neutrophils?(?: count)?(?: \(ANC\))?)` },
  { analytes: ["platelets"], source: String.raw`(?:platelets?(?: counts?)?${ALIAS("PLT|Plt|PLT count")}|PLT)` },
  { analytes: ["hemoglobin"], source: String.raw`(?:ha?emoglobin${ALIAS("Hb|Hgb|HGB|HB|Hb level")}|Hgb|Hb)` },
  { analytes: ["bilirubin"], source: String.raw`(?:(?:serum |plasma )?(?:total )?(?:serum )?bilirubin${ALIAS("TBIL|TBili|TBil|T\\.? ?bili|TB|STB")}|TBIL|TBil|T\.? ?bili)` },
  { analytes: ["crcl"], source: String.raw`(?:${CRCL_QUAL}(?:serum )?creatinine clearance(?: rate)?${ALIAS("CrCl|Ccr|CLcr|CrCL|CCr|CL ?cr")}|${CRCL_QUAL}(?:CrCl|Ccr|CLcr|CrCL))`, crcl: true },
  { analytes: ["creatinine"], source: String.raw`(?:(?:serum |plasma )?creatinine${ALIAS("SCr|Cr|sCr|CREA|SCR")}|SCr|sCr)` },
  { analytes: ["egfr_rate"], source: String.raw`(?:(estimated|measured|calculated) )?(?:glomerular filtration rate${ALIAS("e?GFR")}|e?GFR)`, egfr: true },
];
const FILLER = String.raw`(?: levels?| values?| counts?| concentration| result)?(?: of)?:? ?`;
const ARTICLE = String.raw`^(?:an? |the |a serum |serum )?`;

const ULN_WORDS = String.raw`(?:(?:the )?(?:local |site |institutional |the institutional |laboratory )?(?:ULN|IULN|upper limits? of (?:the )?normal(?: range)?(?: limits?)?(?: ?\((?:ULN|IULN)\))?|upper normal limit(?: ?\(ULN\))?|institutional upper limits? of normal(?: ?\((?:ULN|IULN)\))?|institutional ULN|ULN of the institution))(?: ?\((?:upper limit of normal|ULN)\))?`;
const ULN = new RegExp(String.raw`^(?:(?:×|x|X|\*|times|-fold|fold) ?(?:the )?)?${ULN_WORDS}`, "i");
const BARE_ULN = new RegExp(String.raw`^${ULN_WORDS}`, "i");

const COUNT_UNITS = [
  [/^(?:×|x|X|\*) ?10 ?(?:\^ ?9|⁹|E9|e9|\(9\)|\^\(9\)) ?(?:cells ?)?\/ ?L\b/, "10^9/L"],
  [/^(?:×|x|X|\*) ?10 ?(?:\^ ?3|³|E3|\(3\)) ?(?:cells ?)?\/ ?(?:µL|μL|uL|mcL|microliters?|mm3|mm³|mm\^3|cu ?mm)/, "10^9/L"],
  [/^(?:K|k) ?\/ ?(?:µL|μL|uL|mcL)/, "10^9/L"],
  [/^G ?\/ ?L\b/, "10^9/L"],
  [/^(?:cells ?)?\/ ?(?:µL|μL|uL|mcL|microliters?|mm3|mm³|mm\^3|cu ?mm)/i, "/mcL"],
];
const CRCL_UNIT = /^m[lL] ?\/ ?min(?:ute)?\b(?! ?(?:\/|per) ?1\.73)/;
const EGFR_UNIT = /^m[lL] ?\/ ?min(?:ute)? ?(?:\/|per) ?1\.73 ?m(?:2|²|\^2)(?![A-Za-z0-9])/;

const CG = String.raw`(?:the )?Cockc?roft[-–\s]{0,2}(?:and |& )?[-–\s]?Gault(?: (?:formula|equation|method|calculation))?`;
const HOW = String.raw`(?:(?:as )?(?:calculated|estimated|measured|determined|assessed) )?(?:with|by|using|according to|per|via)? ?`;
const CRCL_METHODS = [
  [new RegExp(String.raw`^,? ?\(?${HOW}${CG} or (?:as )?measured (?:by|with|via|using) (?:an? |the )?24[- ]hour urine(?: collection)?\)?`, "i"), ["cockcroft-gault", "measured-24h"]],
  [new RegExp(String.raw`^,? ?\(?${HOW}${CG}\)?`, "i"), ["cockcroft-gault"]],
  [new RegExp(String.raw`^,? ?\(?(?:calculated |estimated |measured )?(?:per|according to|by) (?:the )?institutional (?:standards?|practice|guidelines|formula)\)?`, "i"), null],
];
const EGFR_METHODS = [
  [/^,? ?\(?(?:(?:as )?(?:calculated|estimated|determined) )?(?:with|by|using|according to|per|via)? ?(?:the )?CKD[- ]?EPI(?: equation| formula)? ?\(?2021\)?(?: equation| formula)?\)?/i, ["ckd-epi-2021"]],
  [/^,? ?\(?(?:(?:as )?(?:calculated|estimated|determined) )?(?:with|by|using|according to|per|via)? ?(?:the )?CKD[- ]?EPI(?: equation| formula)?\)?/i, ["ckd-epi"]],
  [/^,? ?\(?(?:(?:as )?(?:calculated|estimated|determined) )?(?:with|by|using|according to|per|via)? ?(?:the )?MDRD(?: equation| formula)?\)?/i, ["mdrd"]],
];

const GROUP = { anc: "count", platelets: "count", hemoglobin: "hb", bilirubin: "mgdl_uln", creatinine: "mgdl_uln", ast: "uln", alt: "uln", crcl: "crcl", egfr_rate: "egfr" };

function readOp(text) {
  for (const [pattern, op] of OP_WORDS) {
    const m = pattern.exec(text);
    if (m) return { op, rest: text.slice(m[0].length).replace(/^ ?(?:to |of )?/, "").replace(/^ /, "") };
  }
  return null;
}

function readUnit(analyte, text) {
  const group = GROUP[analyte];
  const t = text.replace(/^ /, "");
  const uln = ULN.exec(t);
  if (uln && ["uln", "mgdl_uln"].includes(group)) return { unit: "xULN", rest: t.slice(uln[0].length) };
  if (group === "count") {
    for (const [pattern, unit] of COUNT_UNITS) {
      const m = pattern.exec(t);
      if (m) return { unit, rest: t.slice(m[0].length) };
    }
    return null;
  }
  if (group === "hb") {
    const m = /^g(?:m)? ?\/ ?(dL|dl|L)\b/.exec(t);
    return m ? { unit: m[1].toLowerCase() === "dl" ? "g/dL" : "g/L", rest: t.slice(m[0].length) } : null;
  }
  if (group === "mgdl_uln") {
    const m = /^mg ?\/ ?d[lL]\b/.exec(t);
    return m ? { unit: "mg/dL", rest: t.slice(m[0].length) } : null;
  }
  if (group === "crcl") {
    const m = CRCL_UNIT.exec(t);
    return m ? { unit: "mL/min", rest: t.slice(m[0].length) } : null;
  }
  if (group === "egfr") {
    const m = EGFR_UNIT.exec(t);
    return m ? { unit: "mL/min/1.73m2", rest: t.slice(m[0].length) } : null;
  }
  return null;
}

function plausible(analyte, value, unit) {
  const { value: v, unit: cu } = canonical(analyte, value, unit);
  const range = plausibleRange(analyte, cu);
  return Boolean(range) && compare(v, range[0]) >= 0 && compare(v, range[1]) <= 0;
}

const LOWER_BOUND = ["anc", "platelets", "hemoglobin", "crcl", "egfr_rate"];
export function direction(analyte, op, section) {
  const atLeast = op === ">=" || op === ">";
  const wantsAtLeast = LOWER_BOUND.includes(analyte);
  return section === "exclusion" ? atLeast !== wantsAtLeast : atLeast === wantsAtLeast;
}

const number = (text) => (text.startsWith(".") ? `0${text}` : text.replace(/,/g, ""));

export function readThreshold(analytes, text, section, { method } = {}) {
  const op = readOp(text);
  if (!op) return null;
  let value;
  let rest;
  const n = NUM.exec(op.rest);
  if (n) {
    value = number(n[1]);
    rest = op.rest.slice(n[0].length);
  } else if (BARE_ULN.test(op.rest) && analytes.every((a) => ["uln", "mgdl_uln"].includes(GROUP[a]))) {
    value = "1";
    rest = `x ${op.rest}`;
  } else return null;
  const unit = readUnit(analytes[0], rest);
  if (!unit) return null;
  for (const analyte of analytes) {
    if (!direction(analyte, op.op, section)) return null;
    if (!plausible(analyte, value, unit.unit)) return null;
  }
  let tail = unit.rest;
  let methods = method ?? null;
  const table = analytes[0] === "crcl" ? CRCL_METHODS : analytes[0] === "egfr_rate" ? EGFR_METHODS : [];
  for (const [pattern, named] of table) {
    const m = pattern.exec(tail);
    if (!m) continue;
    if (methods && named && !named.every((x) => methods.includes(x) || (methods.includes("calculated") && x === "cockcroft-gault"))) return null;
    methods = named ?? methods;
    tail = tail.slice(m[0].length);
    break;
  }
  if (analytes[0] === "egfr_rate" && /cockc?roft/i.test(tail)) return null;
  if (analytes[0] === "crcl" && /\b(?:MDRD|CKD[- ]?EPI|1\.73)\b/i.test(tail)) return null;
  const leaves = analytes.map((analyte) => ({ type: "lab", analyte, op: op.op, value, unit: unit.unit, ...(methods?.length && ["crcl", "egfr_rate"].includes(analyte) ? { methods } : {}) }));
  return { node: leaves.length === 1 ? leaves[0] : { type: "all", children: leaves }, tail: tail.replace(/^[ ]+/, ""), analytes, op: op.op, value, unit: unit.unit };
}

const COMPILED = NAMES.map((n) => ({ ...n, pattern: new RegExp(`${ARTICLE}${n.source}${FILLER}`, "i") }));

function nameMethod(entry, match) {
  const q = match.slice(1).find(Boolean)?.toLowerCase();
  if (entry.crcl) {
    if (!q || /measured or|or measured|or estimated/.test(q)) return null;
    if (q === "measured" || q === "24-hour urine" || q === "24 hour urine") return ["measured-24h"];
    return ["calculated"];
  }
  if (entry.egfr && q === "measured") return ["measured-gfr"];
  return null;
}

export function readAtom(text, section) {
  for (const entry of COMPILED) {
    const m = entry.pattern.exec(text);
    if (!m) continue;
    const after = text.slice(m[0].length);
    const parsed = readThreshold(entry.analytes, after, section, { method: nameMethod(entry, m) });
    if (parsed) return parsed;
  }
  return null;
}

export const ANALYTE_WORDS = /\b(?:neutrophils?|ANC|platelets?|PLT|ha?emoglobin|Hgb|Hb|bilirubin|TBIL|AST|ALT|SGOT|SGPT|transaminases?|aminotransferases?|creatinine|clearance|CrCl|GFR|eGFR|glomerular)\b/i;
