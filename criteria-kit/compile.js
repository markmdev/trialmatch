import { RULESET_VERSION, checkNode } from "./schema.js";
import { compare } from "./decimal.js";
import { canonical } from "./units.js";
import { alteration } from "./variants.js";
import { normalize, splitClauses } from "./clauses.js";
import { REVIEWED } from "./reviewed.js";
import { ANALYTE_WORDS, readAtom, readThreshold } from "./labs.js";

const requirement = (text) => ({ type: "requirement", text: text.replace(/^[\s,;.(:]+|[\s,;.)]+$/g, "").slice(0, 300) || "unstated condition" });
const any = (...children) => ({ type: "any", children });
const all = (...children) => ({ type: "all", children });
const not = (child) => ({ type: "not", child });
const negateFor = (section, node) => (section === "exclusion" ? all(node.base, not(node.cond)) : any(node.base, node.cond));

const COND = String.raw`(?:(?:documented|known|confirmed|suspected|a (?:history|diagnosis) of|prior diagnosis of|history of|presence of|the presence of) )?(?:Gilbert(?:'|’| )?s?(?: ?(?:syndrome|disease))?|(?:liver|hepatic) (?:metastas[ie]s|metastatic disease|involvement|mets|lesions)(?: (?:secondary to|due to|from|by) (?:the )?(?:tumou?r|disease|cancer|malignancy))?|(?:tumou?r|disease|cancer) involvement (?:of|in) the liver|bone marrow (?:involvement|infiltration)(?: by (?:the )?(?:tumou?r|disease|cancer))?|h(?:a)?emolysis)`;
const SUBJECT = String.raw`(?:(?:patients?|participants?|subjects?|those|cases?|individuals?) )?`;
const NAME_WORDS = String.raw`(?:(?:serum )?(?:total )?(?:bilirubin|AST|ALT|SGOT|SGPT|transaminases?|AST and ALT|AST\/ALT|ALT\/AST|both|creatinine|ANC|platelets?|ha?emoglobin)(?: levels?)?(?: of)? )?`;
const RELAX = /\b(?:may|permitted|allowed|acceptable|unless|except|can|eligible|discretion|investigator)\b/i;

const EXCEPT_LEAD = new RegExp(String.raw`^[,;:.]? ?\(?(?:except|unless|excluding|other than)(?: (?:in|for))? ${SUBJECT}(?:(?:with|who have|of|has) )?(${COND})`, "i");
const EXCEPT_JOIN = new RegExp(String.raw`^(?:,|:|;)? ?(?:(?:who|which|in which case|then|where) )?(?:(?:must|can|may|should) (?:have|be)|is|are|can be|has|have)? ?(?:(?:allowed|permitted|eligible) )?(?:(?:with|if) )?(?:an? |the )?${NAME_WORDS}`, "i");
const ALT_LEAD = new RegExp(String.raw`^[,;:.]? ?\(?(?:or )?${NAME_WORDS}`, "i");
const ALT_COND = new RegExp(String.raw`^,? ?(?:for|in|if|with|when|where) ${SUBJECT}(?:(?:with|who have|of|there is|there are|that have|has|have) )?(?:the )?(${COND})\)?$`, "i");
const SENTENCE_COND = new RegExp(String.raw`^[.;,]? ?(?:patients?|participants?|subjects?|those) with (${COND}),? (?:must have|may have|can have|are allowed|are eligible if they have|are eligible with|may be enrolled with|may be included if|must be) (?:an? |the )?${NAME_WORDS}`, "i");
const UNLESS_ONLY = new RegExp(String.raw`^[,;:.]? ?\(?(?:unless|except(?: for| in)?) (?:(?:the )?(?:patient|participant|subject) has |(?:the )?elevation is |(?:it is )?(?:due to|attributed to|attributable to|caused by|secondary to) |${SUBJECT}with )?(${COND})(?:,? (?:or|and) [a-z' ]{3,40}){0,3}\)?$`, "i");
const RESTRICT = /^[,;]? ?\(?(?:without|independent of|not requiring|with no|in the absence of|no)\b[^()]{0,140}\b(?:transfusions?|growth factors?|filgrastim|G-CSF|GM-CSF|erythropoietin|erythropoiesis[- ]stimulating agents?|cytokines?|blood components?|blood products?)\b[^()]{0,100}\)?$/i;
const MEASURE_WINDOW = /^[,;]? ?\(?(?:(?:obtained|assessed|measured|performed|tested|done) )?(?:≤ ?)?within \d+ (?:days|weeks|hours) (?:prior to|before|of|preceding) (?:the )?[a-z0-9 ,-]{3,60}\)?$/i;
const RELAXING = /^[,;.]? ?\(?(?:note: )?(?:(?:patients?|participants?|subjects?) (?:may|can) (?:be transfused|receive (?:a )?transfusions?)(?: to (?:reach|achieve|meet) (?:this|the) (?:cut-?off|level|value|threshold))?|(?:the use of )?(?:blood |red blood cell |RBC |platelet |packed red blood cell )?transfusions?(?: or (?:other interventions?|growth factors?|erythropoietin))?(?: (?:to|in order to) (?:achieve|reach|meet) [^()]{0,40})? (?:is|are) (?:allowed|permitted|acceptable)|growth factors? (?:is|are|may be) (?:allowed|permitted|used)(?: to (?:achieve|reach) this level)?)\)?$/i;

const OP_SYMBOL = { ">=": "≥", ">": ">", "<=": "≤", "<": "<" };

function equivalent(parsed, tail, section) {
  const hb = /^,? ?(?:\(|or )(?:≥|>)? ?(\d+(?:[.,]\d+)?) ?mmol ?\/ ?L\)?/i.exec(tail);
  if (hb && parsed.analytes[0] === "hemoglobin") {
    const gdl = Number(canonical("hemoglobin", parsed.value, parsed.unit).value);
    const mmol = Number(hb[1].replace(",", "."));
    return Math.abs(gdl * 0.6206 - mmol) / mmol <= 0.03 ? tail.slice(hb[0].length).trim() : null;
  }
  if (!["anc", "platelets"].includes(parsed.analytes[0])) return null;
  const open = /^,? ?(\(|or )(?:≥|>|≤|<)? ?/.exec(tail);
  if (!open) return null;
  const inner = readThreshold(parsed.analytes, `${OP_SYMBOL[parsed.op]} ${tail.slice(open[0].length)}`, section);
  if (!inner) return null;
  const a = canonical(parsed.analytes[0], parsed.value, parsed.unit);
  const b = canonical(parsed.analytes[0], inner.value, inner.unit);
  if (a.unit !== b.unit || compare(a.value, b.value) !== 0) return null;
  if (open[1] !== "(") return inner.tail.trim();
  return inner.tail.startsWith(")") ? inner.tail.slice(1).trim() : null;
}

function looser(base, alt) {
  return base.unit === alt.unit && (base.op.startsWith("<") ? compare(alt.value, base.value) > 0 : compare(alt.value, base.value) < 0);
}

function exception(parsed, tail, section) {
  const unless = UNLESS_ONLY.exec(tail);
  if (unless) return negateFor(section, { base: parsed.node, cond: requirement(tail) });
  if (section !== "inclusion") return null;
  const sameUnit = (alt) => alt && alt.unit === parsed.unit && alt.analytes.join() === parsed.analytes.join();
  let m = EXCEPT_LEAD.exec(tail);
  if (m) {
    const cond = requirement(m[1]);
    const rest = tail.slice(m[0].length);
    if (/^\)?$/.test(rest.trim())) return negateFor(section, { base: parsed.node, cond });
    const join = EXCEPT_JOIN.exec(rest);
    const alt = join && readThreshold(parsed.analytes, rest.slice(join[0].length), section);
    if (sameUnit(alt) && /^\)?$/.test(alt.tail.trim()) && looser(parsed, alt)) return negateFor(section, { base: parsed.node, cond: all(cond, alt.node) });
    return null;
  }
  m = SENTENCE_COND.exec(tail);
  if (m) {
    const alt = readThreshold(parsed.analytes, tail.slice(m[0].length), section);
    if (sameUnit(alt) && !alt.tail.trim() && looser(parsed, alt)) return negateFor(section, { base: parsed.node, cond: all(requirement(m[1]), alt.node) });
    return null;
  }
  const lead = ALT_LEAD.exec(tail);
  if (lead) {
    const alt = readThreshold(parsed.analytes, tail.slice(lead[0].length), section);
    if (!sameUnit(alt) || !looser(parsed, alt)) return null;
    const c = ALT_COND.exec(alt.tail);
    if (c) return negateFor(section, { base: parsed.node, cond: all(requirement(c[1]), alt.node) });
  }
  return null;
}

function qualified(parsed, section) {
  let tail = parsed.tail.trim();
  if (!tail) return parsed.node;
  const eq = equivalent(parsed, tail, section);
  if (eq !== null) {
    tail = eq;
    if (!tail) return parsed.node;
  }
  const ex = exception(parsed, tail, section);
  if (ex) return ex;
  if (section !== "inclusion") return null;
  if (MEASURE_WINDOW.test(tail) && !RELAX.test(tail)) return parsed.node;
  if (RESTRICT.test(tail) && !RELAX.test(tail)) return all(parsed.node, requirement(tail));
  if (RELAXING.test(tail)) return any(parsed.node, requirement(tail));
  return null;
}

function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const m = separator.exec(text.slice(i));
      if (m && m.index === 0 && m[0].length) {
        parts.push(text.slice(last, i));
        i += m[0].length - 1;
        last = i + 1;
      }
    }
  }
  parts.push(text.slice(last));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function topLevel(text) {
  let depth = 0;
  let out = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }
  return out;
}

const ROMAN = /^(?:\(?(?:[ivx]{1,4}|[a-h]|\d{1,2})[.)]\s+)/i;
function labPart(text, section) {
  const parsed = readAtom(text.replace(ROMAN, ""), section);
  return parsed ? qualified(parsed, section) : null;
}

const LAB_LABEL = /^(?:(?:adequate|normal|sufficient|acceptable|satisfactory) )?(?:(?:(?:bone marrow|hematologic(?:al)?|haematologic(?:al)?|hepatic|liver|renal|kidney|organ|end[- ]organ|marrow)(?:,? (?:and |& )?)?)+ (?:function|reserve)|laboratory (?:values|results|parameters|tests?)|lab(?:oratory)? values|hematology|haematology|blood counts?|liver function tests?|renal function|hepatic function)(?:,? (?:as )?(?:defined|evidenced|demonstrated|indicated|shown) (?:by|as))?(?: (?:all of )?the following)?(?: (?:laboratory )?(?:values|results|criteria))?(?: ?:|,? (?:defined|evidenced) (?:by|as):?)\s?/i;

function labExpression(text, section) {
  const single = labPart(text, section);
  if (single) return single;
  const label = LAB_LABEL.exec(text);
  const body = label ? text.slice(label[0].length) : text;
  if (label && (RELAX.test(label[0]) || /\(/.test(label[0]))) return null;
  const top = topLevel(body);
  const hasOr = /\b(?:or|OR)\b/.test(top);
  const hasAnd = /\b(?:and|AND)\b/.test(top);
  if (hasOr && hasAnd) return null;
  if (!hasOr && !hasAnd && section !== "inclusion") return null;
  const separator = hasOr ? /^(?:,? (?:or|OR) |, (?=[A-Za-z]))/ : /^(?:;|,? (?:and|AND) |, (?=[A-Za-z]))/;
  const parts = splitTop(body, separator);
  if (parts.length < 2 || parts.length > 8) return null;
  const nodes = parts.map((p) => labPart(p, section));
  if (!nodes.every(Boolean)) return null;
  return hasOr ? any(...nodes) : all(...nodes);
}

const ECOG_NAME = String.raw`(?:(?:ECOG|Eastern Cooperative Oncology Group|Zubrod|WHO|ECOG\/WHO)(?: ?\((?:ECOG|ECOG PS|PS)\))?(?: performance status| performance score| performance scale| PS| performance)?|performance status)(?: ?\((?:ECOG )?PS\))?(?: (?:score|grade|scale))?`;
const ECOG_LEAD = String.raw`^(?:(?:patients?|participants?|subjects?) )?(?:(?:must|should) )?(?:(?:have|has|with|be|clinical|an?|the|of) )*`;
const ECOG_VALUES = String.raw`(?:of |= |: |is |at )?(?:(0|zero) ?(?:-|–|to|or|and) ?([1-3])|0, ?1,? (?:or|and) (2)|0 or 1 or (2)|(≤|<) ?([0-4]))`;
const ECOG = new RegExp(`${ECOG_LEAD}${ECOG_NAME}:? ?${ECOG_VALUES}(.*)$`, "i");
const ECOG_EXCL = new RegExp(`${ECOG_LEAD}${ECOG_NAME}:? ?(?:of )?(≥|>) ?([1-4])$`, "i");
const ECOG_TIMING = /^,? ?(?:(?:assessed|measured|obtained|documented|evaluated) )?(?:within \d+ (?:days|weeks) (?:prior to|before|of|preceding) (?:the )?[a-z0-9 ,-]{3,60}|at (?:the time of )?(?:screening|baseline|enrol?ment|registration|study entry)(?: and [a-z ]{3,60})?)$/i;
const KARNOFSKY = /^,? ?(?:\(|or )(?:Karnofsky|KPS)(?: performance status| performance score)?(?: \(KPS\))? ?(?:≥|>) ?\d{2} ?%?\)?$/i;

function ecogClause(text, section) {
  if (section === "exclusion") {
    const m = ECOG_EXCL.exec(text);
    return m ? { type: "lab", analyte: "ecog", op: m[1] === ">" ? ">" : ">=", value: m[2], unit: "" } : null;
  }
  const m = ECOG.exec(text);
  if (!m) return null;
  const [, lo, hi, list, list2, op, max, rest] = m;
  if (lo === undefined && op === undefined && list === undefined && list2 === undefined) return null;
  const value = hi ?? list ?? list2 ?? (op === "<" ? String(Number(max) - 1) : max);
  if (Number(value) < 0) return null;
  const node = { type: "lab", analyte: "ecog", op: "<=", value, unit: "" };
  const tail = rest.trim().replace(/^on the (?:ECOG|Zubrod|WHO) (?:scale|performance scale)$/i, "");
  if (!tail) return node;
  if (ECOG_TIMING.test(tail)) return node;
  if (KARNOFSKY.test(tail)) return any(node, requirement(tail));
  return null;
}

const AGE_WHEN = /,? (?:at|on|as of|by) (?:the )?(?:(?:time|day|date) of )?(?:(?:signing|signature of|providing|giving|obtaining) )?(?:the )?(?:main study |written )?(?:informed consent(?: form)?|ICF(?: signing)?|consent|screening|enrol?ment|registration|randomi[sz]ation|study entry|the screening visit|signing (?:the )?(?:informed consent(?: form)?|ICF))(?: form)?(?: \(ICF\))?(?: signing)?/gi;
const AGE_EITHER = /,? ?(?:\(?(?:male or female|males? (?:or|and) females?|female or male|men (?:or|and) women|women (?:or|and) men|of either sex|either sex|of either gender|either gender|both genders?|both sexes|regardless of (?:gender|sex)|no restriction on gender|any gender|of any gender|all genders)\)?,?)/gi;
const AGE_LEGAL = /,? ?(?:\(or [^()]{0,100}?(?:legal|majority)[^()]{0,100}\)|,? or [^()]{0,20}?(?:legal|majority)[^()]*$)/i;
const AGE_SEX = /\b(?:female|women|woman|male|men|man)s?\b/i;
const AGE_FILL = /\b(?:adult|adults|patients?|participants?|subjects?|persons?|individuals?|must|be|is|are|who|aged|age|ages|years?|yrs?|old|of|inclusive|both|inclusive\)|\(inclusive\)|the|have|has|reached|an)\b|[(),:;]/gi;

function ageClause(text, section) {
  if (section !== "inclusion" || !/\d/.test(text) || !/\b(?:age|aged|years?|yrs?|old)\b/i.test(text)) return null;
  let t = text.replace(AGE_WHEN, " ").replace(AGE_EITHER, " ");
  const extras = [];
  const legal = AGE_LEGAL.exec(t);
  if (legal) {
    extras.push(requirement(legal[0]));
    t = t.replace(AGE_LEGAL, " ");
  }
  const sex = AGE_SEX.exec(t);
  if (sex) {
    extras.push(requirement(`${sex[0]} only`));
    t = t.replace(new RegExp(AGE_SEX.source, "gi"), " ");
  }
  t = t
    .replace(/\bover the age of\b/gi, ">")
    .replace(/\bolder than\b/gi, ">")
    .replace(/\b(?:at least|no less than|not less than)\b/gi, "≥")
    .replace(/\b(?:or|and) (?:older|over|above|more|greater)\b/gi, "+")
    .replace(/\bup to\b/gi, "≤")
    .replace(/\b(?:younger than|under)\b/gi, "<")
    .replace(AGE_FILL, " ")
    .replace(/\s+/g, " ")
    .trim();
  let rule;
  let m;
  if ((m = /^(≥|>) ?(\d{1,2})$/.exec(t)) || (m = /^(\d{1,2}) ?\+$/.exec(t))) {
    const op = m.length === 3 ? (m[1] === ">" ? ">" : ">=") : ">=";
    const v = m.length === 3 ? m[2] : m[1];
    rule = { type: "lab", analyte: "age", op, value: v, unit: "years" };
  } else if ((m = /^(?:between )?(\d{1,2}) ?(?:-|–|~|to|and) ?(\d{2,3})$/.exec(t))) {
    rule = all({ type: "lab", analyte: "age", op: ">=", value: m[1], unit: "years" }, { type: "lab", analyte: "age", op: "<=", value: m[2], unit: "years" });
  } else if ((m = /^(?:between )?(≥|>) ?(\d{1,2}) (?:and )?(≤|<) ?(\d{2,3})$/.exec(t))) {
    rule = all({ type: "lab", analyte: "age", op: m[1] === ">" ? ">" : ">=", value: m[2], unit: "years" }, { type: "lab", analyte: "age", op: m[3] === "<" ? "<" : "<=", value: m[4], unit: "years" });
  } else return null;
  const leaves = rule.type === "all" ? rule.children : [rule];
  if (leaves.some((l) => Number(l.value) < 12 || Number(l.value) > 100)) return null;
  return extras.length ? all(rule, ...extras) : rule;
}

const GENE_NAMES = { EGFR: "EGFR", KRAS: "KRAS", NRAS: "NRAS", BRAF: "BRAF", ALK: "ALK", ROS1: "ROS1", RET: "RET", MET: "MET", ERBB2: "ERBB2", NTRK: "NTRK", "NTRK1/2/3": "NTRK", BRCA1: "BRCA1", BRCA2: "BRCA2", PIK3CA: "PIK3CA", ESR1: "ESR1" };
const GENE = String.raw`(EGFR|KRAS|NRAS|BRAF|ALK|ROS1|RET|MET|ERBB2|NTRK(?:1\/2\/3)?|BRCA1|BRCA2|PIK3CA|ESR1)`;
const ALT_ITEM = String.raw`(?:exon ?19 ?(?:deletions?|del)|ex ?19 ?del|(?:exon 21 )?L858R(?: point)?(?: mutations?| substitutions?)?|exon ?20 ?(?:insertions?|ins)|T790M|C797S|G12C|G12D|G12V|V600E|V600K|V600(?: mutations?)?|exon ?14 ?skipping(?: mutations?| alterations?)?|amplification|(?:gene )?(?:fusions?|rearrangements?|translocations?))`;
const ALT_LIST = String.raw`(${ALT_ITEM}(?:(?:,|, or| or| and|\/) ${ALT_ITEM})*)`;
const VARIANT_LEAD = /^(?:(?:patients?|participants?|subjects?|tumou?rs?) )?(?:(?:must|should) )?(?:(?:have|has|harbou?r(?:s|ing)?|with|known to have|documented|documented evidence of|evidence of|confirmed|known|presence of|positive for|an?|the|tumou?r|local testing confirmed|centrally confirmed|carrying|carries) )*/i;
const VARIANT_CORE = new RegExp(String.raw`^(?:an? )?(?:activating |oncogenic |pathogenic )?${GENE}(?:[- ](?:TKI[- ])?(?:sensitizing|activating))?[- ]?(?:${ALT_LIST}(?: (?:mutations?|alterations?|variants?))?|(mutations?|mutant|alterations?)(?: \(${ALT_LIST}\))?)`, "i");
const TEST_TAIL = /^,? ?\(?(?:(?:as )?(?:determined|confirmed|detected|identified|documented|assessed|tested|demonstrated) (?:by|in|on|using|via|from|with) [^]{3,160}|(?:by|in|on|using|via|from) (?:an? |the )?(?:local|central|tissue|tumou?r|blood|plasma|validated|FDA|CLIA|NGS|PCR|ctDNA|approved|certified)[^]{0,160}|\(?[^()]{0,40}(?:testing|test|assay|laboratory|sample)[^()]{0,80}\)?)\)?$/i;

function altIds(list) {
  const items = list.split(/,? or |, | and |\//).map((s) => s.trim()).filter(Boolean);
  const ids = items.map((i) => alteration(i.replace(/ (?:mutations?|alterations?|variants?)$/i, "")));
  return ids.every(Boolean) ? [...new Set(ids)] : null;
}

function variantCore(text) {
  const m = VARIANT_CORE.exec(text);
  if (!m) return null;
  const gene = GENE_NAMES[m[1].toUpperCase()] ?? GENE_NAMES[m[1]];
  const sensitizing = /sensitizing|activating/i.test(m[0].slice(m[1].length, m[0].length));
  let ids;
  if (m[2]) ids = altIds(m[2]);
  else if (m[4]) ids = altIds(m[4]);
  else {
    if (sensitizing || /\b(?:activating|oncogenic|pathogenic|sensitizing)\b/i.test(text.slice(0, m.index + m[0].length))) return null;
    ids = ["mutation"];
  }
  if (!ids) return null;
  if (sensitizing && !m[4]) return null;
  return { node: { type: "variant", gene, any_of: ids }, rest: text.slice(m[0].length) };
}

function variantClause(text, section) {
  if (/\b(?:wild[- ]?type|negative|positive|germline|without|no |not |absence|IHC|expression|overexpression|copy number|amplified)\b/i.test(text)) return null;
  const lead = VARIANT_LEAD.exec(text);
  let rest = text.slice(lead[0].length);
  const nodes = [];
  let prefix = null;
  let core = variantCore(rest);
  if (!core && section === "inclusion") {
    const w = /^(.{12,200}?) with (?:an? |documented |confirmed )*(?=(?:activating |oncogenic |pathogenic )?(?:EGFR|KRAS|NRAS|BRAF|ALK|ROS1|RET|MET|ERBB2|NTRK|BRCA1|BRCA2|PIK3CA|ESR1)\b)/i.exec(text);
    if (w && !/\b(?:or|unless|except|cohort|arm|part)\b/i.test(w[1])) {
      prefix = requirement(w[1]);
      rest = text.slice(w[0].length);
      core = variantCore(rest);
    }
  }
  if (!core) return null;
  nodes.push(core.node);
  rest = core.rest.trim();
  while (section === "exclusion" && rest) {
    const join = /^(?:,|,? or|,? and|\/) /.exec(rest);
    if (!join) break;
    const next = variantCore(rest.slice(join[0].length).replace(/^(?:an? |known )/i, ""));
    if (!next) return null;
    nodes.push(next.node);
    rest = next.rest.trim();
  }
  let extra = null;
  if (rest) {
    if (!TEST_TAIL.test(rest) || RELAX.test(rest) || /\bor\b/i.test(rest) || /\b(?:or|and)\b.*\b(?:EGFR|KRAS|BRAF|ALK|ROS1|RET|MET|HER2|NTRK)\b/i.test(rest)) return null;
    extra = requirement(rest);
  }
  const core2 = nodes.length === 1 ? nodes[0] : any(...nodes);
  if (section === "exclusion") return extra ? null : core2;
  const parts = [prefix, core2, extra].filter(Boolean);
  return parts.length === 1 ? parts[0] : all(...parts);
}

const CLASS_TERMS = [
  [/^(?:EGFR[- ](?:TKIs?|tyrosine kinase inhibitors?(?: \(TKIs?\))?)|EGFR-targeted TKIs?)/i, "EGFR-TKI"],
  [/^KRAS G12C (?:tyrosine kinase )?inhibitors?/i, "KRAS-G12C-inhibitor"],
  [/^(?:anti-PD-1\/(?:PD-)?L1|anti-PD-\(?L\)?1|anti-PD-?1(?: or anti-PD-?L1)?|anti-PD-?L1|PD-1\/PD-L1 (?:inhibitors?|blockade|antibod(?:y|ies)|axis inhibitors?)|PD-L?1 inhibitors?|programmed (?:cell )?death(?:-ligand)? ?1 \((?:PD-L?1)\) inhibitors?)(?: (?:therapy|antibod(?:y|ies)|agents?|inhibitors?))?/i, "PD-1/PD-L1"],
  [/^(?:anti-CTLA-?4|CTLA-4 inhibitors?)(?: (?:therapy|antibod(?:y|ies)|agents?))?/i, "CTLA-4"],
  [/^(?:immune checkpoint inhibitors?|checkpoint inhibitors?|ICIs?|immune checkpoint (?:blockade|therapy))(?: \(ICIs?\))?/i, "immune-checkpoint-inhibitor"],
  [/^(?:CDK ?4\/6 inhibitors?|cyclin[- ]dependent kinase 4\/6 (?:\(CDK ?4\/6\) )?inhibitors?)(?: \(CDK ?4\/6i\))?/i, "CDK4/6-inhibitor"],
  [/^(?:PARP inhibitors?|PARPi|poly ?\(ADP-ribose\) polymerase (?:\(PARP\) )?inhibitors?(?: \(PARPi\))?)/i, "PARP-inhibitor"],
  [/^platinum(?:[- ]based|[- ]containing)? (?:chemotherapy|therapy|agents?|doublet|regimens?)/i, "platinum"],
  [/^taxanes?(?:[- ]based (?:chemotherapy|therapy))?/i, "taxane"],
  [/^BRAF inhibitors?/i, "BRAF-inhibitor"],
  [/^MEK inhibitors?/i, "MEK-inhibitor"],
];
const ANCHOR_TERMS = [
  [/^(?:study )?registration/i, "registration"],
  [/^(?:study )?enrol?ment/i, "enrollment"],
  [/^randomi[sz]ation/i, "randomization"],
  [/^(?:the )?(?:first|initial) (?:dose|administration|infusion)(?: of (?:the )?(?:study (?:drug|treatment|intervention|medication|therapy|agent)s?|trial (?:treatment|drug)|investigational (?:product|drug)|IMP|protocol therapy))?|(?:the )?(?:start|initiation|beginning) of (?:the )?(?:study|trial|protocol) (?:treatment|drug|intervention|therapy)|study (?:treatment|drug|intervention) (?:initiation|start|administration)|C1D1|cycle 1,? day 1|day 1 of cycle 1/i, "first_dose"],
];

function readClasses(text) {
  const classes = [];
  let rest = text;
  for (;;) {
    const hit = CLASS_TERMS.map(([p, c]) => [p.exec(rest), c]).find(([m]) => m);
    if (!hit) return null;
    classes.push(hit[1]);
    rest = rest.slice(hit[0][0].length);
    const join = /^(?:,? or |, | and |\/)(?:an? |any |other )?/.exec(rest);
    if (!join) break;
    rest = rest.slice(join[0].length);
  }
  return { classes: [...new Set(classes)], rest };
}

const THERAPY_LEAD = /^(?:(?:patients?|participants?|subjects?) (?:who )?(?:(?:have|has) )?)?(?:(?:has|have|had) )?(?:(?:previously|ever) )?(?:(?:prior|previous|any prior|any previous) (?:treatment|therapy|exposure) (?:with|to)|(?:treatment|therapy|exposure) (?:with|to)|received(?: treatment with)?|been treated with|treated with|prior|previous)(?: (?:an?|any|with))?(?: (?:kind of|other|prior))? /i;
const NEGATED_LEAD = /^(?:no|not|has not|have not|has never|have never|never|without)(?: (?:received|been treated with|had|been exposed to))?(?: (?:any|prior|previous))*(?: (?:treatment|therapy|exposure) (?:with|to))? /i;
const SETTING = /^(?:in any setting|at any time|for any indication|in any line|in any treatment setting)$/i;

function therapyClause(text, section) {
  let negated = false;
  let rest;
  const neg = NEGATED_LEAD.exec(text);
  if (neg) {
    if (section !== "inclusion") return null;
    negated = true;
    rest = text.slice(neg[0].length);
  } else {
    const lead = THERAPY_LEAD.exec(text);
    if (!lead) return null;
    rest = text.slice(lead[0].length);
  }
  const read = readClasses(rest.replace(/^(?:an?|any) /i, ""));
  if (!read) return null;
  let tail = read.rest.replace(/^ ?(?:therapy|therapies|treatment|agents?|drugs?|inhibitors?|antibod(?:y|ies))\b/i, "").trim();
  let except;
  const other = /^,? ?(?:other than|except(?: for)?) ([A-Za-z0-9-]{3,30})$/i.exec(tail);
  if (other) {
    except = [other[1].toLowerCase()];
    tail = "";
  }
  if (tail && !SETTING.test(tail)) return null;
  const leaves = read.classes.map((c) => ({ type: "prior_therapy", class: c, ...(except ? { except_agents: except } : {}) }));
  const node = leaves.length === 1 ? leaves[0] : any(...leaves);
  return negated ? not(node) : node;
}

const WASHOUT_LEAD = /^(?:(?:patients?|participants?|subjects?) (?:who )?(?:(?:have|has) )?)?(?:(?:has|have|had) )?(?:(?:received|receipt of|receiving|treatment with|treated with|use of|exposure to|administration of|prior|previous|any) )*(?:an? |any )?(?:other |prior |previous )?/i;
const W_CLASSES = [
  [/^(?:systemic )?anti-?(?:cancer|neoplastic|tumou?r) (?:or|and|\/) investigational (?:therapy|therapies|treatments?|agents?|drugs?)/i, ["systemic-or-local", "investigational"]],
  [/^systemic anti-?(?:cancer|neoplastic|tumou?r) (?:therapy|therapies|treatments?|agents?|drugs?)(?:,? including investigational (?:agents?|drugs?))?/i, ["systemic-anticancer"]],
  [/^anti-?(?:cancer|neoplastic|tumou?r) systemic (?:therapy|therapies|treatments?)/i, ["systemic-anticancer"]],
  [/^investigational (?:drugs?|agents?|products?|therapy|therapies|treatments?|medicinal products?|medications?|anti-?cancer (?:drugs?|agents?|therapy))(?: or (?:(?:has )?used an? )?investigational devices?)?/i, ["investigational"]],
  [/^anti-?(?:cancer|neoplastic|tumou?r) (?:therapy|therapies|treatments?|agents?|drugs?)/i, ["systemic-or-local"]],
];

function washoutClause(text, section) {
  let negated = false;
  let t = text;
  const neg = /^(?:no|not|has not received|have not received) /i.exec(t);
  if (neg) {
    if (section !== "inclusion") return null;
    negated = true;
    t = t.slice(neg[0].length);
  }
  t = t.slice(WASHOUT_LEAD.exec(t)[0].length);
  const hit = W_CLASSES.map(([p, c]) => [p.exec(t), c]).find(([m]) => m);
  if (!hit) return null;
  const device = /device/i.test(hit[0][0]);
  t = t.slice(hit[0][0].length).trim();
  const w = /^within (?:the (?:last|previous|past) )?(\d{1,3}) (days?|weeks?)(?: \(\d{1,3} days\))? (?:prior to|before|of|preceding|from) (?:the )?/i.exec(t);
  if (!w) return null;
  t = t.slice(w[0].length);
  const anchor = ANCHOR_TERMS.map(([p, a]) => [p.exec(t), a]).find(([m]) => m);
  if (!anchor) return null;
  t = t.slice(anchor[0][0].length).trim();
  let window = "fixed";
  const half = /^,? ?\(?(?:or|or within) (?:5|five) (?:half[- ]lives|t1\/2)(?: of the (?:drug|agent|compound|product|investigational product|therapy))?,? (?:whichever is (shorter|longer|greater|less|the shorter|the longer))\)?$/i.exec(t);
  if (half) {
    window = /short|less/i.test(half[1]) ? "shorter_of_half_lives" : "longer_of_half_lives";
    t = "";
  }
  if (t) return null;
  const days = Number(w[1]) * (/week/i.test(w[2]) ? 7 : 1);
  if (days < 1 || days > 730) return null;
  const leaf = (cls) => ({ type: "washout", class: cls, days, anchor: anchor[1], window });
  const children = [];
  for (const cls of hit[1]) {
    if (cls === "systemic-or-local") {
      children.push(leaf("systemic-anticancer"), requirement(`non-systemic anti-cancer therapy (for example radiotherapy or surgery) within ${w[1]} ${w[2]}`));
    } else children.push(leaf(cls));
  }
  if (device) children.push(requirement(`investigational device within ${w[1]} ${w[2]}`));
  const node = children.length === 1 ? children[0] : any(...children);
  return negated ? not(node) : node;
}

const PATTERNS = [labExpression, ecogClause, ageClause, variantClause, therapyClause, washoutClause];
const STEP_PREFIX = /^(?:PRE-REGISTRATION|REGISTRATION|PRE-SCREENING|SCREENING) \(STEP \d\): /i;
const MODIFIER = /^(?:note\b|except\b|unless\b|however\b|exception\b|or\b|and\b|but\b|provided\b|patients? with .{0,80} (?:may|are permitted|is permitted|allowed)|for (?:patients?|subjects?|participants?) with\b|if\b|in (?:patients?|subjects?|participants?) with\b|(?:this|these) (?:criterion|criteria|requirement|limit)s?\b)/i;
const QUALIFIER = /\b(?:unless|except|exception|investigator|discretion|if not|attributable|permitted|allowed)\b/i;
const SCOPED_HEADING = /\b(?:arm|cohort|part|phase (?:i|ii|1|2|ib|iia|iib)|stage \d|dose escalation|expansion)\b/i;
const POPULATION_HEADING = /\b(?:patients? with|participants? with|subjects? with|for (?:patients?|participants?|subjects?)|if|in case of|without|only)\b/i;
const SCOPED_CLAUSE = /\b(?:cohorts?|arms?|part [a-z0-9]\b|\(part|parts? \d|phase 1b|ph ?1b|ph ?2|dose[- ]escalation|dose[- ]expansion|expansion|sub-?study|substudy|stage \d of the study)\b/i;
const CONTINUES = /(?:\b(?:or|and)|[≤≥<>=])\s*[,;]?\s*$/i;

export function compileClause(text, section = "inclusion") {
  const clean = normalize(text).replace(STEP_PREFIX, "").replace(/^-+\s*/, "");
  if (SCOPED_CLAUSE.test(clean)) return null;
  for (const pattern of PATTERNS) {
    const rule = pattern(clean, section);
    if (rule) {
      checkNode(rule);
      return rule;
    }
  }
  return null;
}

const INSCOPE = [
  ["labs", ANALYTE_WORDS],
  ["labs", /\b(?:organ function|marrow function|hepatic function|renal function|liver function|kidney function|laboratory values|hematologic(?:al)? function|haematologic(?:al)? function)\b/i],
  ["ecog", /\b(?:ECOG|performance status|Zubrod|Karnofsky)\b/i],
  ["age", /\baged?:? ?(?:≥|>|<|≤|between|\d|of \d|at least)|\d+ ?years? (?:old|of age)|years (?:or|and) older/i],
  ["genomics", /\b(?:EGFR|KRAS|NRAS|BRAF|ALK|ROS1|RET|MET|ERBB2|HER2|NTRK|BRCA1|BRCA2|BRCA|PIK3CA|ESR1|mutations?|fusions?|rearrangements?|amplification|biomarkers?|genomic|wild[- ]?type)\b/i],
  ["therapy", /\b(?:prior|previous|previously|received|receiving|receipt|treated with|naive|na[iï]ve|refractory|progress(?:ion|ed|ing)?|washout|half-lives|lines? of (?:systemic )?(?:therapy|treatment)|investigational (?:agents?|drugs?|products?|therapy))\b|\bwithin \d+ (?:days|weeks|months)\b/i],
];
const touches = (text) => [...new Set(INSCOPE.filter(([, p]) => p.test(text)).map(([k]) => k))];

function reason(clean) {
  if (/investigator|discretion|judg(?:e)?ment|opinion/i.test(clean)) return "Investigator judgement";
  if (/\b(?:unless|except|exception|permitted if|allowed if|up to)\b/i.test(clean)) return "Exception or alternative inside the clause";
  if (/\b(?:arm|cohort|part \d|dose escalation|expansion)\b/i.test(clean)) return "Scoped to an arm, part or cohort";
  if (/\b(?:within|prior to|before|after)\b.*\b(?:days?|weeks?|months?|years?)\b/i.test(clean)) return "Timing rule this compiler does not map";
  if (/[≥≤<>]/.test(clean)) return "Threshold with wording, units or qualifiers this compiler does not map exactly";
  return "Free-text criterion";
}

const ANALYTE_TEXT = {
  anc: /\b(?:neutrophils?|ANC)\b/i,
  platelets: /\bplatelets?\b/i,
  hemoglobin: /\b(?:ha?emoglobin|Hgb|Hb)\b/i,
  bilirubin: /\bbilirubin\b/i,
  ast: /\b(?:AST|SGOT|aspartate|transaminases?|aminotransferases?)\b/i,
  alt: /\b(?:ALT|SGPT|alanine|transaminases?|aminotransferases?)\b/i,
  creatinine: /\bcreatinine\b/i,
  crcl: /\b(?:creatinine clearance|CrCl)\b/i,
  egfr_rate: /\bGFR\b/i,
};
const ELSEWHERE = /\b(?:Gilbert|liver metasta|hepatic metasta|liver involvement|hepatic involvement|liver mets|bone marrow involvement|marrow infiltration|ha?emolysis)/i;
const labLeaves = (node) => (node.type === "lab" ? [node] : (node.children ?? (node.child ? [node.child] : [])).flatMap(labLeaves));

function guardElsewhere(criterion, criteria) {
  const analytes = new Set(labLeaves(criterion.rule).map((l) => l.analyte));
  const other = criteria.find((o) => o !== criterion && o.support !== "heading" && ELSEWHERE.test(o.text) && [...analytes].some((a) => ANALYTE_TEXT[a]?.test(o.text)));
  if (!other) return;
  const cond = requirement(`exception stated in another clause: ${normalize(other.text)}`);
  criterion.rule = criterion.section === "exclusion" ? all(criterion.rule, not(cond)) : any(criterion.rule, cond);
  criterion.reason = "Matched a strict single-requirement pattern; another clause states an exception for the same value, so it can only clear";
}

export function compileRecord(record, reviewed = REVIEWED[record.nct] ?? []) {
  const units = splitClauses(record.eligibility);
  const criteria = [];
  let scoped = false;
  let qualified = false;
  let previousContinues = false;
  units.forEach((unit, i) => {
    const id = `${record.nct}:${i + 1}`;
    const base = { id, section: unit.section, start: unit.start, end: unit.end, text: unit.text };
    const continuedFromAbove = previousContinues;
    previousContinues = !unit.heading && CONTINUES.test(normalize(unit.text));
    if (unit.heading) {
      scoped = unit.scoped;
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
      if (SCOPED_HEADING.test(clean) || (POPULATION_HEADING.test(clean) && !/\badequate\b/i.test(clean))) scoped = true;
      criteria.push({ ...base, support: "heading", reason: "Heading or label line" });
      return;
    }
    const unsupported = (why) => criteria.push({ ...base, support: "unsupported", reason: why, touches: touches(clean) });
    if (unit.section === "unknown") return unsupported("Outside an inclusion or exclusion section");
    const next = units[i + 1];
    const modified = next && !next.heading && MODIFIER.test(normalize(next.text));
    const continues = previousContinues || continuedFromAbove;
    const rule = compileClause(unit.text, unit.section);
    if (rule && !modified && !scoped && !qualified && !continues) {
      criteria.push({ ...base, support: "compiled", reason: "Matched a strict single-requirement pattern", rule });
      return;
    }
    const why = !rule ? reason(clean) : modified ? "The next line modifies this clause" : continues ? "The clause runs on across lines" : scoped ? "Under an arm, cohort or part heading" : "The line introducing this group carries an exception";
    unsupported(why);
  });
  for (const c of criteria) if (c.support === "compiled") guardElsewhere(c, criteria);
  return {
    contract: RULESET_VERSION,
    nct: record.nct,
    version_date: record.version_date ?? record.last_update,
    eligibility_sha256: record.eligibility_sha256,
    source: `https://clinicaltrials.gov/study/${record.nct}`,
    conditions: (record.conditions ?? []).map((c) => String(c).trim()).filter(Boolean).slice(0, 40),
    criteria,
  };
}
