import { isDecimal } from "./decimal.js";
import { ANALYTES } from "./units.js";
import { ALTERATION_LABELS, GENES } from "./variants.js";

export const RULESET_VERSION = "trialmatch-rules/v1";
const OPS = [">=", ">", "<=", "<"];
const METHODS = ["cockcroft-gault", "measured-24h", "calculated", "ckd-epi-2021", "ckd-epi", "mdrd", "measured-gfr"];
export const THERAPY_CLASSES = ["EGFR-TKI", "KRAS-G12C-inhibitor", "investigational", "systemic-anticancer", "PD-1/PD-L1", "CTLA-4", "immune-checkpoint-inhibitor", "platinum", "taxane", "CDK4/6-inhibitor", "PARP-inhibitor", "BRAF-inhibitor", "MEK-inhibitor"];
const SCOPE = ["labs", "ecog", "age", "genomics", "therapy"];
const ANCHORS = ["registration", "enrollment", "first_dose", "randomization"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const fail = (path, why) => { throw new Error(`Invalid rule at ${path}: ${why}`); };
const only = (node, keys, path) => {
  for (const key of Object.keys(node)) if (!keys.includes(key)) fail(path, `unexpected field ${key}`);
};
const text = (value, path, max = 4000) => {
  if (typeof value !== "string" || !value.length || value.length > max) fail(path, "expected text");
};

export function checkNode(node, path = "rule", depth = 0) {
  if (depth > 8) fail(path, "too deep");
  if (!node || typeof node !== "object" || Array.isArray(node)) fail(path, "expected an object");
  switch (node.type) {
    case "all":
    case "any":
      only(node, ["type", "children"], path);
      if (!Array.isArray(node.children) || node.children.length < 2 || node.children.length > 12) fail(path, "needs 2-12 children");
      node.children.forEach((child, i) => checkNode(child, `${path}.children[${i}]`, depth + 1));
      return;
    case "not":
      only(node, ["type", "child"], path);
      return checkNode(node.child, `${path}.child`, depth + 1);
    case "lab":
      only(node, ["type", "analyte", "op", "value", "unit", "methods", "weight", "within_days"], path);
      if (!ANALYTES[node.analyte]) fail(path, `unknown analyte ${node.analyte}`);
      if (!OPS.includes(node.op)) fail(path, "bad operator");
      if (!isDecimal(node.value)) fail(path, "threshold must be an exact decimal string");
      if (typeof node.unit !== "string") fail(path, "unit must be text");
      if (node.methods !== undefined && (!Array.isArray(node.methods) || node.methods.some((m) => !METHODS.includes(m)))) fail(path, "bad methods");
      if (node.weight !== undefined && node.weight !== "actual") fail(path, "bad weight basis");
      if (node.within_days !== undefined && (!Number.isInteger(node.within_days) || node.within_days < 1 || node.within_days > 365)) fail(path, "bad window");
      return;
    case "variant":
      only(node, ["type", "gene", "any_of", "min_copy_number", "specimen"], path);
      if (!GENES.includes(node.gene)) fail(path, `unknown gene ${node.gene}`);
      if (!Array.isArray(node.any_of) || !node.any_of.length || node.any_of.some((a) => !(a in ALTERATION_LABELS))) fail(path, "bad alterations");
      if (node.min_copy_number !== undefined && !isDecimal(node.min_copy_number)) fail(path, "bad copy number");
      if (node.specimen !== undefined && !["tissue", "plasma"].includes(node.specimen)) fail(path, "bad specimen");
      return;
    case "prior_therapy":
      only(node, ["type", "class", "except_agents"], path);
      if (!THERAPY_CLASSES.includes(node.class)) fail(path, "bad therapy class");
      if (node.except_agents !== undefined && (!Array.isArray(node.except_agents) || node.except_agents.some((a) => typeof a !== "string"))) fail(path, "bad exceptions");
      return;
    case "most_recent_progression":
      only(node, ["type", "class", "generation"], path);
      if (!THERAPY_CLASSES.includes(node.class)) fail(path, "bad therapy class");
      if (node.generation !== undefined && !Number.isInteger(node.generation)) fail(path, "bad generation");
      return;
    case "washout":
      only(node, ["type", "class", "days", "anchor", "window"], path);
      if (!THERAPY_CLASSES.includes(node.class)) fail(path, "bad therapy class");
      if (!Number.isInteger(node.days) || node.days < 1 || node.days > 730) fail(path, "bad days");
      if (!ANCHORS.includes(node.anchor)) fail(path, "bad anchor");
      if (!["fixed", "shorter_of_half_lives", "longer_of_half_lives"].includes(node.window)) fail(path, "bad window");
      return;
    case "discretion":
      only(node, ["type", "condition", "text"], path);
      text(node.text, `${path}.text`);
      return checkNode(node.condition, `${path}.condition`, depth + 1);
    case "cohorts":
      only(node, ["type", "branches"], path);
      if (!node.branches || typeof node.branches !== "object" || Array.isArray(node.branches)) fail(path, "bad branches");
      if (Object.keys(node.branches).length < 2) fail(path, "needs 2+ cohorts");
      for (const [name, child] of Object.entries(node.branches)) checkNode(child, `${path}.branches.${name}`, depth + 1);
      return;
    case "specimen":
      only(node, ["type", "value"], path);
      if (!["tissue", "plasma"].includes(node.value)) fail(path, "bad specimen");
      return;
    case "requirement":
      only(node, ["type", "text"], path);
      return text(node.text, `${path}.text`);
    default:
      fail(path, `unknown type ${node.type}`);
  }
}

export function checkRuleset(ruleset) {
  if (!ruleset || ruleset.contract !== RULESET_VERSION) throw new Error(`Rules must be ${RULESET_VERSION}`);
  only(ruleset, ["contract", "nct", "version_date", "eligibility_sha256", "source", "criteria", "cohort_labels", "conditions"], "ruleset");
  if (!/^NCT\d{8}$/.test(ruleset.nct)) fail("ruleset.nct", "bad NCT ID");
  if (!DATE.test(ruleset.version_date)) fail("ruleset.version_date", "bad date");
  if (!/^[0-9a-f]{64}$/.test(ruleset.eligibility_sha256)) fail("ruleset.eligibility_sha256", "bad hash");
  text(ruleset.source, "ruleset.source", 200);
  if (ruleset.conditions !== undefined && (!Array.isArray(ruleset.conditions) || ruleset.conditions.length > 40)) fail("ruleset.conditions", "bad list");
  ruleset.conditions?.forEach((c, i) => text(c, `ruleset.conditions[${i}]`, 300));
  if (!Array.isArray(ruleset.criteria) || ruleset.criteria.length > 400) fail("ruleset.criteria", "bad list");
  ruleset.criteria.forEach((c, i) => {
    const path = `ruleset.criteria[${i}]`;
    only(c, ["id", "section", "start", "end", "text", "support", "reason", "rule", "touches"], path);
    if (!["inclusion", "exclusion", "unknown"].includes(c.section)) fail(path, "bad section");
    if (!Number.isInteger(c.start) || !Number.isInteger(c.end) || c.end <= c.start) fail(path, "bad span");
    text(c.text, `${path}.text`, 8000);
    if (!["compiled", "reviewed", "unsupported", "heading"].includes(c.support)) fail(path, "bad support");
    if (c.support === "compiled" || c.support === "reviewed") checkNode(c.rule, `${path}.rule`);
    else if (c.rule !== undefined) fail(path, "unsupported clauses carry no rule");
    if (c.touches !== undefined && (c.support !== "unsupported" || !Array.isArray(c.touches) || c.touches.some((t) => !SCOPE.includes(t)))) fail(path, "bad touches");
  });
  return ruleset;
}
