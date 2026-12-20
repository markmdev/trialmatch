import { addDays, compare, daysBetween, holds, isDecimal, multiply } from "./decimal.js";
import { ANALYTES, canonical } from "./units.js";
import { EXONS, describe, matchesAlteration } from "./variants.js";
import { tumorCheck } from "./tumor.js";

export const T = "true";
export const F = "false";
export const U = "unknown";

export const LABELS = {
  conflict: "Documented criterion conflict",
  clear: "No conflict in checks run",
  unknown: "Needs oncologist check",
};

const and = (values) => (values.includes(F) ? F : values.includes(U) ? U : T);
const or = (values) => (values.includes(T) ? T : values.includes(U) ? U : F);
const negate = (value) => (value === T ? F : value === F ? T : U);
const OP_TEXT = { ">=": "≥", ">": ">", "<=": "≤", "<": "<" };
const result = (value, why, used = [], finding) => ({ value, why, used, ...(finding ? { finding } : {}) });

const ANCHOR_LABEL = { registration: "registration", enrollment: "enrollment", first_dose: "first dose", randomization: "randomization" };

function methodOk(rule, fact) {
  if (!rule.methods?.length) return true;
  return rule.methods.some((m) => m === fact.method || (m === "calculated" && fact.method === "cockcroft-gault") || (m === "ckd-epi" && /^ckd-epi/.test(fact.method ?? "")));
}

const METHOD = { "cockcroft-gault": "Cockcroft-Gault", "measured-24h": "24-hour urine", calculated: "calculated", "ckd-epi-2021": "CKD-EPI 2021", "ckd-epi-2009": "CKD-EPI 2009", "ckd-epi": "CKD-EPI", mdrd: "MDRD", "measured-gfr": "measured GFR" };

function qualifies(rule, fact, asOf) {
  if (rule.weight && fact.method === "cockcroft-gault" && fact.weight_basis !== rule.weight) return { concern: "unqualified", text: fact.weight_basis ? `uses ${fact.weight_basis} body weight, not ${rule.weight}` : `does not state ${rule.weight} body weight` };
  if (!rule.within_days) return null;
  const window = `the ${rule.within_days}-day screening window`;
  if (!fact.date) return { concern: "unqualified", text: `has no collection date, so it cannot be placed in ${window}` };
  if (!asOf) return { concern: "unqualified", text: `from ${fact.date} cannot be placed in ${window}; the case has no screening date` };
  const age = daysBetween(fact.date, asOf);
  if (age < 0) return { concern: "unqualified", text: `is dated ${fact.date}, after the ${asOf} screening date` };
  if (age > rule.within_days) return { concern: "historical", text: `from ${fact.date} is older than ${window} before ${asOf}` };
  return null;
}

const CONCERN = { historical: "historical concern, not a finding", unqualified: "unqualified reading, not a finding" };

const UNIT_TEXT = { "10^9/L": "×10⁹/L", "/mcL": "/µL", "/mm3": "/mm³", "mL/min/1.73m2": "mL/min/1.73 m²" };
const unitText = (u) => UNIT_TEXT[u] ?? u;

function lab(rule, profile) {
  const facts = profile.facts ?? {};
  const label = ANALYTES[rule.analyte].label;
  const methods = rule.methods?.length ? ` (${rule.methods.map((m) => (m === "cockcroft-gault" && rule.weight ? `${METHOD[m]} on ${rule.weight} body weight` : METHOD[m])).join(" or ")})` : "";
  const window = rule.within_days ? ` within ${rule.within_days} days` : "";
  const threshold = rule.unit === "xULN" ? `${OP_TEXT[rule.op]} ${rule.value} × ULN` : `${OP_TEXT[rule.op]} ${rule.value}${rule.unit ? ` ${unitText(rule.unit)}` : ""}${methods}${window}`;
  const fact = facts[rule.analyte];
  const base = { kind: "lab", analyte: rule.analyte, label, operator: rule.op, threshold: rule.value, unit: rule.unit, methods: rule.methods ?? [], weight: rule.weight ?? null, within_days: rule.within_days ?? null };
  const seen = (extra) => ({ ...base, value: fact.value, value_unit: fact.unit ?? "", method: fact.method ?? null, date: fact.date ?? null, ...extra });
  if (!fact) {
    if (rule.analyte === "crcl" && facts.egfr_rate) return result(U, `Needs creatinine clearance ${threshold}; only an eGFR is on file (${facts.egfr_rate.value} ${unitText(facts.egfr_rate.unit)}, ${METHOD[facts.egfr_rate.method] ?? facts.egfr_rate.method}), which is a different measure`, [], { ...base, value: null, value_unit: null, method: null });
    if (rule.analyte === "egfr_rate" && facts.crcl) return result(U, `Needs an eGFR ${threshold}; only a creatinine clearance is on file (${facts.crcl.value} ${unitText(facts.crcl.unit)}), which is a different measure`, [], { ...base, value: null, value_unit: null, method: null });
    return result(U, `No confirmed ${label.toLowerCase()} on file (needs ${threshold})`, [], { ...base, value: null, value_unit: null, method: null });
  }
  const how = [fact.method && (METHOD[fact.method] ?? fact.method), fact.weight_basis && `${fact.weight_basis} body weight`].filter(Boolean).join(", ");
  const observed = `${fact.value}${fact.unit ? ` ${unitText(fact.unit)}` : ""}${how ? ` (${how})` : ""}`;
  if (["crcl", "egfr_rate"].includes(rule.analyte) && !methodOk(rule, fact)) return result(U, `${label} ${observed} was not measured the way the protocol names (${threshold})`, [rule.analyte], seen());
  const concern = qualifies(rule, fact, profile.as_of);
  if (concern) return result(U, `${label} ${observed} ${concern.text} — ${CONCERN[concern.concern]} (needs ${threshold})`, [rule.analyte], seen({ concern: concern.concern }));
  let have;
  let need;
  let limitText = "";
  if (rule.unit === "xULN") {
    if (!fact.uln) return result(U, `${label} ${observed} has no upper limit of normal on file (needs ${threshold})`, [rule.analyte], seen());
    have = fact.value;
    need = multiply(rule.value, fact.uln);
    limitText = ` (${rule.value} × ULN ${fact.uln} = ${need} ${fact.unit})`;
  } else {
    const h = canonical(rule.analyte, fact.value, fact.unit ?? "");
    const n = canonical(rule.analyte, rule.value, rule.unit);
    if (h.unit !== n.unit) return result(U, `${label} ${observed} is in a unit this check does not convert (needs ${threshold})`, [rule.analyte], seen());
    have = h.value;
    need = n.value;
  }
  const ok = holds(have, rule.op, need);
  const compared = { value: have, threshold: need, unit: rule.unit === "xULN" ? fact.unit ?? "" : canonical(rule.analyte, rule.value, rule.unit).unit, ...(rule.unit === "xULN" ? { uln: fact.uln } : {}) };
  const reading = `${label} ${observed}${rule.within_days ? ` from ${fact.date}` : ""}`;
  return result(ok ? T : F, ok ? `${reading} meets ${threshold}${limitText}` : `${reading} — needs ${threshold}${limitText}`, [rule.analyte], seen({ compared }));
}

function variant(rule, profile) {
  const genomics = profile.genomics ?? { tested_genes: [], detected: [] };
  const wanted = rule.any_of.map((a) => describe(rule.gene, a)).join(" or ");
  const ofGene = genomics.detected.filter((d) => d.gene === rule.gene);
  const exons = (ids) => (rule.gene === "EGFR" ? [...new Set(ids.map((id) => EXONS[id]).filter(Boolean))] : []);
  const unconfirmed = genomics.unconfirmed_genes?.includes(rule.gene) ?? false;
  const finding = (found, extra = {}) => ({ kind: "variant", gene: rule.gene, found: found.map((d) => d.alteration), found_detail: found.map((d) => d.detail ?? null), tested: genomics.tested_genes.includes(rule.gene), required: [...rule.any_of], exon: exons(found.map((d) => d.alteration))[0] ?? null, required_exons: exons(rule.any_of), ...(unconfirmed ? { unconfirmed } : {}), ...extra });
  if (rule.specimen && profile.facts?.specimen?.value !== rule.specimen) {
    if (!profile.facts?.specimen) return result(U, `${wanted} must be found in ${rule.specimen}; the report's specimen type is not on file`, ["genomics"], finding(ofGene));
  }
  const hits = genomics.detected.filter((d) => d.gene === rule.gene && rule.any_of.some((a) => matchesAlteration(a, d.alteration)));
  if (hits.length) {
    if (rule.min_copy_number) {
      const cn = hits.find((h) => h.copy_number && isDecimal(h.copy_number));
      if (!cn) return result(U, `${wanted} needs copy number ≥ ${rule.min_copy_number}; none on file`, ["genomics"], finding(hits));
      const ok = compare(cn.copy_number, rule.min_copy_number) >= 0;
      return result(ok ? T : F, `${wanted} copy number ${cn.copy_number} ${ok ? "meets" : "is below"} ${rule.min_copy_number}`, ["genomics"], finding(hits, { copy_number: cn.copy_number, min_copy_number: rule.min_copy_number }));
    }
    if (rule.specimen && profile.facts?.specimen?.value !== rule.specimen) return result(U, `${wanted} found, but in ${profile.facts.specimen.value}, not ${rule.specimen}`, ["genomics"], finding(hits));
    return result(T, `${hits.map((h) => describe(h.gene, h.alteration)).join(", ")} documented`, ["genomics"], finding(hits));
  }
  if (unconfirmed) return result(U, `The report's ${rule.gene} result is not confirmed, so ${wanted} not found is not a negative result`, ["genomics"], finding(ofGene));
  if (genomics.tested_genes.includes(rule.gene)) {
    const found = ofGene.map((d) => describe(d.gene, d.alteration));
    return result(F, `${rule.gene} was tested: ${found.length ? found.join(", ") : "no alteration reported"}; not ${wanted}`, ["genomics"], finding(ofGene));
  }
  return result(U, `${rule.gene} is not on the tested panel, so ${wanted} not found is not a negative result`, ["genomics"], finding([]));
}

function therapyMatches(item, rule) {
  if (rule.class === "investigational") return item.investigational === true;
  if (rule.class === "systemic-anticancer") return item.systemic === true;
  return item.class === rule.class || (item.classes ?? []).includes(rule.class);
}

function priorTherapy(rule, profile) {
  const history = profile.therapies ?? { history_complete: false, items: [] };
  const except = (rule.except_agents ?? []).map((a) => a.toLowerCase());
  const hits = history.items.filter((item) => therapyMatches(item, rule) && !except.includes(item.agent.toLowerCase()));
  const what = `${rule.class}${except.length ? ` other than ${rule.except_agents.join(", ")}` : ""}`;
  const finding = { kind: "therapy", class: rule.class, except: rule.except_agents ?? [], agents: hits.map((h) => h.agent), history_complete: history.history_complete };
  if (hits.length) return result(T, `Prior ${what}: ${hits.map((h) => h.agent).join(", ")}`, ["therapies"], finding);
  if (history.history_complete) return result(F, `Confirmed complete treatment history has no ${what}`, ["therapies"], finding);
  return result(U, `No ${what} in the report, but the treatment history is not confirmed complete`, ["therapies"], finding);
}

function mostRecentProgression(rule, profile) {
  const history = profile.therapies ?? { history_complete: false, items: [] };
  if (!history.items.length) return result(U, "No treatment history on file", ["therapies"]);
  const latest = [...history.items].sort((a, b) => String(b.start).localeCompare(String(a.start)))[0];
  const matches = latest.class === rule.class && (rule.generation === undefined || latest.generation === rule.generation);
  const what = `${rule.generation ? `generation-${rule.generation} ` : ""}${rule.class}`;
  const finding = { kind: "progression", class: rule.class, generation: rule.generation ?? null, agent: latest.agent, outcome: latest.outcome ?? null, end: latest.end ?? null };
  if (!history.history_complete && !matches) return result(U, `Latest line on file is ${latest.agent}; history not confirmed complete`, ["therapies"], finding);
  if (!matches) return result(F, `Most recent line is ${latest.agent}, not a ${what}`, ["therapies"], finding);
  if (latest.outcome !== "progression") return result(U, `Most recent line ${latest.agent} has no documented progression`, ["therapies"], finding);
  return result(T, `Most recent line ${latest.agent} (${what}) ended with documented progression`, ["therapies"], finding);
}

function washout(rule, profile, context) {
  const history = profile.therapies ?? { history_complete: false, items: [] };
  const what = rule.class === "investigational" ? "investigational drug" : rule.class === "systemic-anticancer" ? "systemic anti-cancer therapy" : rule.class;
  const anchorName = ANCHOR_LABEL[rule.anchor];
  const hits = history.items.filter((item) => therapyMatches(item, rule));
  if (!hits.length) {
    if (history.history_complete) return result(F, `Confirmed complete history has no ${what}`, ["therapies"]);
    return result(U, `No ${what} in the report, but the treatment history is not confirmed complete`, ["therapies"]);
  }
  const ongoing = hits.find((h) => !h.end);
  if (ongoing) return result(T, `${ongoing.agent} has no end date, so it is inside the ${rule.days}-day window`, ["therapies"]);
  const last = hits.map((h) => h.end).sort().at(-1);
  const earliest = addDays(last, rule.days);
  if (!context.anchor) return result(U, `Last ${what} ${last}. The ${rule.days}-day window before ${anchorName} clears on ${earliest}; no ${anchorName} date is set`, ["therapies"]);
  const gap = daysBetween(last, context.anchor);
  const inside = gap < rule.days;
  if (rule.window === "fixed") return result(inside ? T : F, `Last ${what} ${last}, ${gap} days before the ${context.anchor} ${anchorName}: ${inside ? `inside` : `outside`} the ${rule.days}-day window (clears ${earliest})`, ["therapies"]);
  if (rule.window === "shorter_of_half_lives") {
    if (!inside) return result(F, `${gap} days since the last ${what}: outside ${rule.days} days, so outside the shorter window too`, ["therapies"]);
    return result(U, `${gap} days since the last ${what}: inside ${rule.days} days, but the 5-half-life window may be shorter and the drug's half-life is not on file`, ["therapies"]);
  }
  if (inside) return result(T, `${gap} days since the last ${what}: inside ${rule.days} days, so inside the longer window too`, ["therapies"]);
  return result(U, `${gap} days since the last ${what}: outside ${rule.days} days, but the 5-half-life window may be longer and the drug's half-life is not on file`, ["therapies"]);
}

const lead = (parts) => {
  const found = parts.find((p) => p.finding);
  return found ? { finding: found.finding } : {};
};

export function evaluateNode(node, profile, context = {}) {
  switch (node.type) {
    case "all": {
      const parts = node.children.map((c) => evaluateNode(c, profile, context));
      const value = and(parts.map((p) => p.value));
      const deciding = value === T ? parts : parts.filter((p) => p.value === value);
      return { value, why: deciding.map((p) => p.why).join("; "), parts, ...lead(deciding) };
    }
    case "any": {
      const parts = node.children.map((c) => evaluateNode(c, profile, context));
      const value = or(parts.map((p) => p.value));
      const deciding = value === F ? parts : parts.filter((p) => p.value === value);
      return { value, why: deciding.map((p) => p.why).join(value === F ? "; and " : "; or "), parts, ...lead(deciding) };
    }
    case "not": {
      const inner = evaluateNode(node.child, profile, context);
      return { value: negate(inner.value), why: `not (${inner.why})`, parts: [inner], ...lead([inner]) };
    }
    case "lab": return lab(node, profile);
    case "variant": return variant(node, profile);
    case "prior_therapy": return priorTherapy(node, profile);
    case "most_recent_progression": return mostRecentProgression(node, profile);
    case "washout": return washout(node, profile, context);
    case "specimen": {
      const have = profile.facts?.specimen?.value;
      if (!have) return result(U, "Specimen type is not on file");
      return result(have === node.value ? T : F, `Specimen ${have}${have === node.value ? "" : `, not ${node.value}`}`);
    }
    case "discretion": {
      const inner = evaluateNode(node.condition, profile, context);
      if (inner.value === T) return result(U, `Investigator exception may apply: ${node.text}`);
      return { value: inner.value === F ? F : U, why: inner.value === F ? `Exception does not apply (${inner.why})` : `Exception unresolved (${inner.why})`, parts: [inner], ...lead([inner]) };
    }
    case "cohorts": {
      const names = Object.keys(node.branches);
      if (context.cohort) {
        const match = names.find((n) => n.toLowerCase() === context.cohort.toLowerCase());
        if (!match) return result(T, `Applies only to ${names.join(", ")}; not to ${context.cohort}`);
        const inner = evaluateNode(node.branches[match], profile, context);
        return { ...inner, why: `${match}: ${inner.why}` };
      }
      const parts = names.map((n) => ({ name: n, ...evaluateNode(node.branches[n], profile, context) }));
      const values = new Set(parts.map((p) => p.value));
      if (values.size === 1) return { value: parts[0].value, why: parts.map((p) => `${p.name}: ${p.why}`).join("; "), parts, ...lead(parts) };
      return { value: U, why: `Depends on the cohort — ${parts.map((p) => `${p.name}: ${p.why}`).join("; ")}`, parts, ...lead(parts) };
    }
    case "requirement": return result(U, `Not checkable from the report: ${node.text}`);
    default: throw new Error(`Unknown rule type ${node.type}`);
  }
}

export function judge(criterion, profile, context = {}) {
  const base = { id: criterion.id, section: criterion.section, text: criterion.text, start: criterion.start, end: criterion.end, support: criterion.support };
  if (criterion.support === "heading") return { ...base, outcome: "structure", why: "Heading" };
  if (criterion.support === "unsupported") return { ...base, outcome: "unchecked", why: criterion.reason };
  if (context.stale) return { ...base, outcome: "unknown", why: context.stale };
  const evaluated = evaluateNode(criterion.rule, profile, context);
  const met = criterion.section === "exclusion" ? negate(evaluated.value) : evaluated.value;
  const outcome = met === T ? "clear" : met === F ? "conflict" : "unknown";
  return { ...base, outcome, why: evaluated.why, ...(evaluated.finding ? { finding: evaluated.finding } : {}) };
}

export function screen(ruleset, profile, context = {}) {
  const stale = context.current_version && context.current_version !== ruleset.version_date
    ? `Rules were compiled from the ${ruleset.version_date} record; ClinicalTrials.gov now shows ${context.current_version}. Recompile before relying on this check.`
    : null;
  const judged = ruleset.criteria.map((c) => judge(c, profile, { ...context, stale }));
  const tumor = tumorCheck(ruleset, profile, stale);
  const checked = tumor ? [tumor, ...judged] : judged;
  const conflicts = checked.filter((j) => j.outcome === "conflict");
  const unknowns = checked.filter((j) => j.outcome === "unknown");
  const clears = checked.filter((j) => j.outcome === "clear");
  const unchecked = judged.filter((j) => j.outcome === "unchecked");
  const bearing = ruleset.criteria.filter((c) => c.touches?.length);
  const verdict = conflicts.length ? "conflict" : unknowns.length || bearing.length || !clears.length ? "unknown" : "clear";
  return { nct: ruleset.nct, version_date: ruleset.version_date, verdict, label: LABELS[verdict], conflicts, unknowns, clears, unchecked, bearing: bearing.map((c) => c.id), judged, tumor };
}

export function screenSpan(ruleset, profile, span, context = {}) {
  const run = screen(ruleset, profile, context);
  const picked = run.judged.filter((j) => j.start < span.end && span.start < j.end && j.outcome !== "structure");
  const outcomes = picked.map((p) => p.outcome);
  const verdict = outcomes.includes("conflict") ? "conflict" : outcomes.some((o) => o === "unknown" || o === "unchecked") ? "unknown" : outcomes.length ? "clear" : "unknown";
  return { verdict, picked };
}
