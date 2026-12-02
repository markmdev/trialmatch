const GI = ["colorectal", "gastric", "esophageal", "pancreatic", "biliary", "liver", "anal"];

const SITES = [
  ["breast", /\bbreast\b|\bTNBC\b/i],
  ["colorectal", /\bcolorectal|\bcolon\b|\brect(?:al|um)\b|\bCRC\b/i],
  ["gastric", /\bgastric\b|\bstomach\b|gastro-?o?esophageal junction|\bGEJ\b/i],
  ["esophageal", /\bo?esophag(?:eal|us)\b(?! junction)/i],
  ["pancreatic", /\bpancrea/i],
  ["biliary", /\bbiliary\b|cholangio|gallbladder|ampull/i],
  ["liver", /hepatocellular|\bHCC\b|\bliver cancer\b/i],
  ["anal", /\banal (?:canal|cancer|carcinoma)\b/i],
  ["gi", /\bgastrointestinal\b/i],
  ["melanoma", /\bmelanoma\b/i],
  ["prostate", /\bprostat/i],
  ["ovarian", /\bovar(?:y|ian)\b|\bfallopian\b|\bprimary peritoneal\b/i],
  ["endometrial", /\bendometri|\buter(?:us|ine)\b/i],
  ["cervical", /\bcervi(?:x|cal) (?:cancer|carcinoma|neoplasm)/i],
  ["urothelial", /\bbladder\b|\burothelial\b/i],
  ["kidney", /\brenal cell\b|\bkidney\b|\bRCC\b/i],
  ["head-and-neck", /\bhead and neck\b|\bHNSCC\b|oropharyn|\blaryn|nasopharyn|\boral cavity\b/i],
  ["brain", /\bglioma\b|\bglioblastoma\b|\bastrocytoma\b/i],
  ["mesothelioma", /\bmesothelioma\b/i],
  ["sarcoma", /\bsarcoma\b/i],
  ["thyroid", /\bthyroid\b/i],
  ["blood", /\blymphoma\b|\bleuk(?:a)?emia\b|\bmyeloma\b|\bmyelodysplastic\b/i],
];

const NSCLC = /non[\s-]*small[\s-]*cell|\bNSCLC\b/i;
const SCLC = /(?<!non[\s-]*)\bsmall[\s-]*cell lung|\bSCLC\b/i;
const LUNG = /\blung\b|\bpulmonary\b|\bbronch/i;
const SITE_AGNOSTIC = /\bsolid[\s-]+tumou?rs?\b|\btumou?r[\s-]+agnostic\b/i;
const DISEASE_GROUP = /cancers?\b|carcinomas?\b|\btumou?rs?\b|neoplasms?\b|\bneoplasia\b|\bmalignan(?:cy|cies|t)\b|\bmetastas[ie]s\b/i;
const MODIFIER = /\b(?:genes?|mutations?|mutated|mutant|amplifi(?:cation|ed)|fusions?|rearrangements?|alterations?|positive|negative|wild[- ]?type|exon|expression|overexpress(?:ion|ing)|deficien(?:t|cy)|metasta(?:sis|ses|tic))\b|\b(?:G12C|G12D|V600E?|MSI-H|dMMR|PD-?L1)\b/i;

const LABEL = { "lung:nsclc": "non-small cell lung cancer", "lung:sclc": "small cell lung cancer", lung: "lung cancer", gi: "gastrointestinal cancer", "head-and-neck": "head and neck cancer", blood: "blood cancer", melanoma: "melanoma", mesothelioma: "mesothelioma", sarcoma: "sarcoma" };
const label = (s) => LABEL[s.histology ? `${s.site}:${s.histology}` : s.site] ?? `${s.site} cancer`;

export function sitesOf(condition) {
  const out = [];
  if (NSCLC.test(condition)) out.push({ site: "lung", histology: "nsclc" });
  else if (SCLC.test(condition)) out.push({ site: "lung", histology: "sclc" });
  else if (LUNG.test(condition) && !/\bmesothelioma\b/i.test(condition)) out.push({ site: "lung", histology: null });
  for (const [site, pattern] of SITES) if (pattern.test(condition)) out.push({ site, histology: null });
  return out;
}

const HEDGE = /\b(?:vs|versus|possible|possibly|probable|probably|suspicious for|suggestive of|differential|rule out)\b|\?/i;

export function diagnosisOf(text) {
  if (HEDGE.test(text) || (NSCLC.test(text) && SCLC.test(text))) return null;
  const sites = sitesOf(text);
  return sites.length === 1 ? sites[0] : null;
}

const fits = (wanted, tumor) =>
  (wanted.site === tumor.site && (!wanted.histology || !tumor.histology || wanted.histology === tumor.histology)) ||
  (wanted.site === "gi" && GI.includes(tumor.site));

export function tumorCheck(ruleset, profile, stale = null) {
  const tumor = profile.tumor;
  const conditions = ruleset.conditions ?? [];
  if (!tumor?.site || !conditions.length) return null;
  const mapped = conditions.map((c) => ({ condition: c, sites: sitesOf(c) }));
  const required = mapped.flatMap((m) => m.sites);
  const unresolved = mapped.filter((m) => SITE_AGNOSTIC.test(m.condition) || (!m.sites.length && (DISEASE_GROUP.test(m.condition) || !MODIFIER.test(m.condition)))).map((m) => m.condition);
  const quoted = conditions.join("; ");
  const finding = { kind: "tumor", value: tumor.label ?? label(tumor), site: tumor.site, histology: tumor.histology ?? null, required: required.map((s) => ({ ...s, label: label(s) })), conditions: [...conditions] };
  const base = { id: `${ruleset.nct}:conditions`, section: "conditions", text: quoted, support: "registry", finding };
  if (stale) return { ...base, outcome: "unknown", why: stale };
  const yours = `${finding.value} on the report`;
  if (required.some((s) => fits(s, tumor))) return { ...base, outcome: "clear", why: `${yours} matches the conditions studied (${quoted})` };
  if (unresolved.length || !required.length) return { ...base, outcome: "unknown", why: `The conditions studied (${quoted}) name no tumor type this check can compare with ${yours}` };
  const wanted = [...new Set(required.map(label))].join(" or ");
  return { ...base, outcome: "conflict", why: `${yours}; the study enrolls ${wanted} (${quoted})` };
}
