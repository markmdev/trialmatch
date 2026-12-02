import { RULESET_VERSION, checkNode } from "./schema.js";
import { compare } from "./decimal.js";
import { canonical, plausibleRange } from "./units.js";
import { alteration } from "./variants.js";
import { normalize, splitClauses } from "./clauses.js";
import { REVIEWED } from "./reviewed.js";

const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)`;
const OP = String.raw`(≥|≤|>|<)`;
const OPS = { "≥": ">=", "≤": "<=", ">": ">", "<": "<" };
const number = (text) => text.replace(/,/g, "");

const ANALYTE_NAMES = [
  ["crcl", /^(?:(calculated|estimated|measured) )?(?:serum )?creatinine clearance(?: rate)?(?: \((?:CrCl|Ccr|CLcr|CrCL)\))?:?$/i],
  ["crcl", /^(?:(calculated|estimated|measured) )?(?:CrCl|Ccr|CLcr):?$/i],
  ["crcl", /^(24-hour urine) creatinine clearance(?: \((?:CrCl|Ccr)\))?:?$/i],
  ["creatinine", /^(?:serum )?creatinine(?: level)?(?: \((?:SCr|Cr|sCr)\))?:?$/i],
  ["anc", /^(?:absolute neutrophil count|ANC|absolute neutrophil count \(ANC\)|neutrophils?(?: count)?)(?: \(ANC\))?:?$/i],
  ["platelets", /^platelets?(?: count)?(?: \((?:PLT|Plt)\))?:?$/i],
  ["wbc", /^(?:leukocytes|white blood cells?(?: count)?|WBC)(?: \(WBC\))?:?$/i],
  ["hemoglobin", /^ha?emoglobin(?: \((?:Hb|Hgb|HGB)\))?:?$/i],
  ["bilirubin", /^(?:serum )?(?:total )?bilirubin(?: \((?:TBIL|TBili|T\.? ?bili)\))?:?$/i],
  ["ast_alt", /^(?:(?:AST|aspartate aminotransferase \(AST\))\s?(?:\(SGOT\))?\s?\/\s?(?:ALT|alanine aminotransferase \(ALT\))\s?(?:\(SGPT\))?|(?:serum )?(?:AST|aspartate aminotransferase(?: \(AST\))?)(?: \(SGOT\))?(?: and |\/)(?:ALT|alanine aminotransferase(?: \(ALT\))?)(?: \(SGPT\))?|(?:serum )?(?:ALT|alanine aminotransferase(?: \(ALT\))?)(?: \(SGPT\))?(?: and |\/)(?:AST|aspartate aminotransferase(?: \(AST\))?)(?: \(SGOT\))?):?$/i],
];

const ULN = String.raw`(?:×|x|X|times)\s?(?:the\s)?(?:institutional\s)?(?:ULN|upper limits? of normal(?:\s\(ULN\))?)`;
const COUNT_UNITS = [
  [/^(?:×|x)\s?10(?:\^9|⁹|'9|E9)\s?\/\s?L$/i, "10^9/L"],
  [/^(?:cells\s?)?\/\s?microliters?$/i, "/mcL"],
  [/^(?:cells\s?)?\/\s?(?:mcL|μL|µL|uL)$/i, "/mcL"],
  [/^(?:cells\s?)?\/\s?mm(?:3|³|\^3)$/i, "/mm3"],
  [/^(?:cells\s?)?\/\s?mm\^?3$/i, "/mm3"],
];
const CG = String.raw`(?:(?:calculated|estimated|measured)\s(?:with|by|using)\s|according to\s|using\s|by\s|per\s)?(?:the\s)?Cockc?roft[-–\s]{0,2}(?:and\s)?Gault(?:\s(?:formula|equation|method))?`;
const METHOD_TRAILER = new RegExp(`^(?:\\(${CG}\\)|${CG})$`, "i");
const CG_OR_MEASURED = new RegExp(`^${CG}\\s?\\(or measured by (?:a )?24[- ]hour urine collection\\)$`, "i");

function parseUnit(analyte, unitText) {
  const u = unitText.trim();
  if (new RegExp(`^${ULN}$`, "i").test(u)) return { unit: "xULN" };
  if (analyte === "crcl") {
    const m = /^mL\s?\/\s?min(?:ute)?(.*)$/i.exec(u);
    if (!m) return null;
    const trailer = m[1].trim();
    if (!trailer) return { unit: "mL/min" };
    if (METHOD_TRAILER.test(trailer)) return { unit: "mL/min", methods: ["cockcroft-gault"] };
    if (CG_OR_MEASURED.test(trailer)) return { unit: "mL/min", methods: ["cockcroft-gault", "measured-24h"] };
    return null;
  }
  if (analyte === "anc" || analyte === "platelets" || analyte === "wbc") {
    for (const [pattern, unit] of COUNT_UNITS) if (pattern.test(u)) return { unit };
    return null;
  }
  if (analyte === "hemoglobin") {
    if (/^g\s?\/\s?dL$/i.test(u)) return { unit: "g/dL" };
    if (/^g\s?\/\s?L$/i.test(u)) return { unit: "g/L" };
    return null;
  }
  if (analyte === "creatinine" || analyte === "bilirubin") {
    if (/^mg\s?\/\s?dL$/i.test(u)) return { unit: "mg/dL" };
    return null;
  }
  return null;
}

function plausible(analyte, value, unit) {
  const { value: v, unit: cu } = canonical(analyte, value, unit);
  const range = plausibleRange(analyte, cu);
  return range && compare(v, range[0]) >= 0 && compare(v, range[1]) <= 0;
}

const LOWER_BOUND = ["anc", "platelets", "hemoglobin", "crcl", "wbc"];
const UPPER_BOUND = ["creatinine", "bilirubin", "ast_alt"];

function direction(analyte, op, section) {
  const atLeast = op === ">=" || op === ">";
  if (LOWER_BOUND.includes(analyte)) return section === "exclusion" ? !atLeast : atLeast;
  if (UPPER_BOUND.includes(analyte)) return section === "exclusion" ? atLeast : !atLeast;
  return true;
}

function labClause(text, section) {
  const m = new RegExp(`^(.+?)\\s?${OP}\\s?${NUM}\\s?(.*)$`).exec(text);
  if (!m) return null;
  const [, rawName, opText, numText, unitText] = m;
  const nameText = rawName.replace(/ of$/i, "");
  for (const [analyte, pattern] of ANALYTE_NAMES) {
    const named = pattern.exec(nameText.trim());
    if (!named) continue;
    const op = OPS[opText];
    const value = number(numText);
    if (!direction(analyte, op, section)) return null;
    if (analyte === "ast_alt") {
      if (!new RegExp(`^${ULN}$`, "i").test(unitText.trim()) || !plausible("ast", value, "xULN")) return null;
      return { type: "all", children: [{ type: "lab", analyte: "ast", op, value, unit: "xULN" }, { type: "lab", analyte: "alt", op, value, unit: "xULN" }] };
    }
    const unit = parseUnit(analyte, unitText);
    if (!unit || !plausible(analyte, value, unit.unit)) return null;
    const rule = { type: "lab", analyte, op, value, unit: unit.unit };
    const qualifier = named[1]?.toLowerCase();
    if (analyte === "crcl" && (unit.methods || qualifier === "calculated" || qualifier === "estimated")) rule.methods = unit.methods ?? ["calculated"];
    if (analyte === "crcl" && (qualifier === "measured" || qualifier === "24-hour urine")) rule.methods = ["measured-24h"];
    return rule;
  }
  return null;
}

function ecogClause(text) {
  const m = /^(?:(?:patients?|participants?|subjects?) (?:must )?(?:have|has) an? )?(?:Eastern Cooperative Oncology Group(?: \(ECOG\))?|ECOG)(?: performance status| PS)(?: \(PS\))?(?: score)?(?: of)?:? ?(?:(\d) ?(?:-|–|to|or) ?(\d)|≤ ?(\d))$/i.exec(text);
  if (!m) return null;
  const [, lo, hi, max] = m;
  if (lo !== undefined && lo !== "0") return null;
  return { type: "lab", analyte: "ecog", op: "<=", value: hi ?? max, unit: "" };
}

const AGE_WHEN = String.raw`(?:,? (?:at the time of (?:signing|signature of)|on (?:the )?day of signing|at the time of|at|on the date of) (?:the )?(?:main study |written )?(?:informed consent(?: form)?|ICF|consent|screening|enrol?lment|registration)(?: form)?(?: \(ICF\))?)?`;
const AGE_TAIL = String.raw`(?:,? (?:male or female|no restriction on gender|either sex|of any gender))?`;
const AGE_PATTERNS = [
  new RegExp(`^(?:(?:is|are|must be|be) )?(?:age(?:d)? )?(≥|>|at least) ?(\\d{2}) years?(?: (?:old|of age))?${AGE_WHEN}${AGE_TAIL}$`, "i"),
  new RegExp(`^(?:(?:males? (?:or|and) females?|male or female|men (?:or|and) women|(?:adult )?patients?|(?:adult )?participants?|subjects?)(?:,? (?:of any gender|either sex))?,? )?(?:(?:who are|must be|aged?|age) )?(?:aged? )?(≥|>|at least) ?(\\d{2})(?: years?)?(?: (?:old|of age))?${AGE_WHEN}${AGE_TAIL}$`, "i"),
  new RegExp(`^age:? (≥|>|at least) ?(\\d{2})(?: years?)?(?: (?:old|of age))?${AGE_WHEN}${AGE_TAIL}$`, "i"),
];

function ageClause(text) {
  for (const pattern of AGE_PATTERNS) {
    const m = pattern.exec(text);
    if (m) return { type: "lab", analyte: "age", op: m[1] === ">" ? ">" : ">=", value: m[2], unit: "years" };
  }
  return null;
}

function combined(text, section) {
  for (const [joiner, type] of [[/,? (?:or|OR) /, "any"], [/,? (?:and|AND) /, "all"]]) {
    const parts = text.split(joiner);
    if (parts.length < 2 || parts.length > 3) continue;
    const rules = parts.map((p) => labClause(p.trim(), section));
    if (rules.every(Boolean)) return { type, children: rules };
  }
  return null;
}

const GENE_ALT = String.raw`(EGFR|KRAS|BRAF|ALK|ROS1|RET|MET|ERBB2|HER2) ([A-Za-z0-9 ]{2,22}?)`;
function variantClause(text) {
  const plain = new RegExp(`^(?:known to have an?|documented|confirmed|presence of an?|harbou?ring an?)? ?${GENE_ALT}(?: mutations?)?$`, "i").exec(text);
  if (plain) {
    const id = alteration(plain[2]);
    if (id) return { type: "variant", gene: plain[1].toUpperCase().replace("HER2", "ERBB2"), any_of: [id] };
  }
  return null;
}

function therapyClause(text) {
  const m = /^(?:prior|previous) treatment with (?:an? )?(EGFR[- ]TKIs?|EGFR tyrosine kinase inhibitors?|KRAS G12C (?:tyrosine kinase )?inhibitors?)(?: therapy)?(?: in any setting)?$/i.exec(text);
  if (!m) return null;
  return { type: "prior_therapy", class: /KRAS/i.test(m[1]) ? "KRAS-G12C-inhibitor" : "EGFR-TKI" };
}

function washoutClause(text) {
  const m = /^(?:treatment with|received|receipt of) (?:any )?investigational (?:drugs?|agents?|products?) within (\d+) (days|weeks) (?:prior to|before) (registration|enrollment|enrolment|randomi[sz]ation|the first dose(?: of study (?:drug|treatment))?)$/i.exec(text);
  if (!m) return null;
  const days = Number(m[1]) * (m[2].toLowerCase() === "weeks" ? 7 : 1);
  const anchor = /regist/i.test(m[3]) ? "registration" : /enrol/i.test(m[3]) ? "enrollment" : /random/i.test(m[3]) ? "randomization" : "first_dose";
  return { type: "washout", class: "investigational", days, anchor, window: "fixed" };
}

const PATTERNS = [labClause, combined, ecogClause, ageClause, variantClause, therapyClause, washoutClause];
const STEP_PREFIX = /^(?:PRE-REGISTRATION|REGISTRATION|PRE-SCREENING|SCREENING) \(STEP \d\): /i;
const MODIFIER = /^(?:note\b|except\b|unless\b|however\b|exception\b|patients? with .{0,80} (?:may|are permitted|is permitted|allowed)|for (?:patients?|subjects?|participants?) with\b|if\b)/i;
const QUALIFIER = /\b(?:unless|except|exception|investigator|discretion|if not|attributable|permitted|allowed)\b/i;
const SCOPED_HEADING = /\b(?:arm|cohort|part|phase (?:i|ii|1|2|ib|iia|iib)|stage \d|dose escalation|expansion)\b/i;

export function compileClause(text, section = "inclusion") {
  const clean = normalize(text).replace(STEP_PREFIX, "").replace(/^-+\s*/, "");
  for (const pattern of PATTERNS) {
    const rule = pattern(clean, section);
    if (rule) {
      checkNode(rule);
      return rule;
    }
  }
  return null;
}

function reason(clean) {
  if (/investigator|discretion|judg(?:e)?ment|opinion/i.test(clean)) return "Investigator judgement";
  if (/\b(?:unless|except|exception|permitted if|allowed if|up to)\b/i.test(clean)) return "Exception or alternative inside the clause";
  if (/\b(?:arm|cohort|part \d|dose escalation|expansion)\b/i.test(clean)) return "Scoped to an arm, part or cohort";
  if (/\b(?:within|prior to|before|after)\b.*\b(?:days?|weeks?|months?|years?)\b/i.test(clean)) return "Timing rule this compiler does not map";
  if (/[≥≤<>]/.test(clean)) return "Threshold with wording, units or qualifiers this compiler does not map exactly";
  return "Free-text criterion";
}

export function compileRecord(record, reviewed = REVIEWED[record.nct] ?? []) {
  const units = splitClauses(record.eligibility);
  const criteria = [];
  let scoped = false;
  let qualified = false;
  units.forEach((unit, i) => {
    const id = `${record.nct}:${i + 1}`;
    const base = { id, section: unit.section, start: unit.start, end: unit.end, text: unit.text };
    if (unit.heading) {
      scoped = SCOPED_HEADING.test(unit.text);
      qualified = false;
      criteria.push({ ...base, support: "heading", reason: "Section heading" });
      return;
    }
    const clean = normalize(unit.text);
    if (/:$|\bthe following\b|\bas follows\b|\bbelow\b/i.test(clean)) qualified = QUALIFIER.test(clean);
    const review = reviewed.find((r) => r.clause === unit.text);
    if (review) {
      checkNode(review.rule);
      criteria.push({ ...base, support: "reviewed", reason: review.note, rule: review.rule });
      return;
    }
    if (/:$/.test(clean) && clean.length < 120 && !/\.\s/.test(clean)) {
      if (SCOPED_HEADING.test(clean)) scoped = true;
      criteria.push({ ...base, support: "heading", reason: "Heading or label line" });
      return;
    }
    if (unit.section === "unknown") {
      criteria.push({ ...base, support: "unsupported", reason: "Outside an inclusion or exclusion section" });
      return;
    }
    const next = units[i + 1];
    const modified = next && !next.heading && MODIFIER.test(normalize(next.text));
    const rule = compileClause(unit.text, unit.section);
    if (rule && !modified && !scoped && !qualified) {
      criteria.push({ ...base, support: "compiled", reason: "Matched a strict single-requirement pattern", rule });
      return;
    }
    const why = !rule ? reason(clean) : modified ? "The next line modifies this clause" : scoped ? "Under an arm, cohort or part heading" : "The line introducing this group carries an exception";
    criteria.push({ ...base, support: "unsupported", reason: why });
  });
  return {
    contract: RULESET_VERSION,
    nct: record.nct,
    version_date: record.version_date ?? record.last_update,
    eligibility_sha256: record.eligibility_sha256,
    source: `https://clinicaltrials.gov/study/${record.nct}`,
    criteria,
  };
}
