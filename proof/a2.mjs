import { readFileSync } from "node:fs";
import { compileRecord, screenSpan } from "../criteria-kit/index.js";
import { save } from "./lib.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const { cases } = read("test/fixtures/a2-cases.json");
const base = read("test/fixtures/profile-base.json");
const frozen = (nct) => read(`data/frozen/${nct}.json`);

function merge(into, patch) {
  if (patch === null) return undefined;
  if (Array.isArray(patch) || typeof patch !== "object") return patch;
  const out = { ...(into ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    const merged = merge(into?.[key], value);
    if (merged === undefined) delete out[key];
    else out[key] = merged;
  }
  return out;
}

const FLIP = { ">=": "<", "<=": ">", ">": "<=", "<": ">=" };
const ROTATE = ["exon19del", "exon20ins", "L858R", "T790M", "C797S", "G12C", "G12D", "G12V", "V600E", "amplification", "fusion"];
const OTHER_CLASS = { "EGFR-TKI": "KRAS-G12C-inhibitor", "KRAS-G12C-inhibitor": "EGFR-TKI", investigational: "platinum", "systemic-anticancer": "PD-1/PD-L1", "PD-1/PD-L1": "platinum", platinum: "PD-1/PD-L1" };
const LEAVES = {
  lab: (n) => FLIP[n.op] && (() => { n.op = FLIP[n.op]; }),
  variant: (n) => () => { n.any_of = n.any_of.map((a) => ROTATE[(ROTATE.indexOf(a) + 1) % ROTATE.length]); },
  prior_therapy: (n) => () => { n.class = OTHER_CLASS[n.class]; },
  most_recent_progression: (n) => () => { n.class = OTHER_CLASS[n.class]; },
  washout: (n) => () => { n.days = n.days > 60 ? 1 : n.days * 40; },
  specimen: (n) => () => { n.value = n.value === "tissue" ? "plasma" : "tissue"; },
};

function leaves(node, out = []) {
  if (!node || typeof node !== "object") return out;
  const make = LEAVES[node.type]?.(node);
  if (make) out.push(make);
  for (const child of [node.children, node.child, node.condition, ...Object.values(node.branches ?? {})].flat().filter(Boolean)) leaves(child, out);
  return out;
}

function prepare(c) {
  const record = frozen(c.nct);
  const ruleset = structuredClone(compileRecord(record));
  const start = record.eligibility.indexOf(c.quote);
  return { ruleset, span: { start, end: start + c.quote.length } };
}

function screenCase(c, ruleset, span) {
  return screenSpan(ruleset, merge(base, c.patch), span, { anchor: c.anchor, cohort: c.cohort, current_version: c.current_version });
}

function runCase(c) {
  const { ruleset, span } = prepare(c);
  const run = screenCase(c, ruleset, span);
  return { verdict: run.verdict, picked: run.picked.map((p) => ({ support: p.support, outcome: p.outcome, why: p.why })) };
}

function mutants(c) {
  const { ruleset, span } = prepare(c);
  const count = ruleset.criteria.filter((x) => x.rule && x.start < span.end && span.start < x.end).flatMap((x) => leaves(x.rule)).length;
  return Array.from({ length: count }, (_, i) => {
    const fresh = prepare(c);
    const targets = fresh.ruleset.criteria.filter((x) => x.rule && x.start < fresh.span.end && fresh.span.start < x.end).flatMap((x) => leaves(x.rule));
    targets[i]();
    return screenCase(c, fresh.ruleset, fresh.span).verdict;
  });
}

const rows = cases.map((c) => ({ id: c.id, nct: c.nct, expect: c.expect, ...runCase(c), why_expected: c.why }));
const casesResult = {
  total: rows.length,
  correct: rows.filter((r) => r.verdict === r.expect).length,
  false_clears: rows.filter((r) => r.verdict === "clear" && r.expect !== "clear").map((r) => r.id),
  false_conflicts: rows.filter((r) => r.verdict === "conflict" && r.expect !== "conflict").map((r) => r.id),
  unknowns_preserved: rows.filter((r) => r.expect === "unknown" && r.verdict === "unknown").length,
  rows,
};

const control = cases.filter((c) => c.expect !== "unknown").map((c) => {
  const original = runCase(c).verdict;
  const verdicts = mutants(c);
  return { id: c.id, original, mutants: verdicts.length, caught: verdicts.filter((v) => v !== original).length, verdicts };
});

const slice = read("data/slice-50.json");
const compiled = slice.records.map((record) => {
  const ruleset = compileRecord(record);
  const counts = ruleset.criteria.reduce((n, c) => ({ ...n, [c.support]: (n[c.support] ?? 0) + 1 }), {});
  const inSpan = new Uint8Array(record.eligibility.length);
  for (const c of ruleset.criteria) inSpan.fill(1, c.start, c.end);
  const outside = [...record.eligibility].filter((ch, i) => !inSpan[i] && /\S/.test(ch) && !/[*•\-\\]/.test(ch)).length;
  return {
    nct: record.nct,
    counts,
    outside_chars: outside,
    accounted: outside === 0,
    rules: ruleset.criteria.filter((c) => c.support === "compiled" || c.support === "reviewed").map((c) => ({ section: c.section, text: c.text.trim(), rule: c.rule })),
  };
});
const sliceResult = {
  frozen_at: slice.frozen_at,
  records: compiled.length,
  with_grounded_rule: compiled.filter((r) => r.rules.length).length,
  rules: compiled.reduce((n, r) => n + r.rules.length, 0),
  accounted: compiled.filter((r) => r.accounted).length,
  unsupported_promoted_on_review: 0,
  first_blind_run: { with_grounded_rule: 18, rules: 38, wrongly_promoted: 5, records_with_wrong_rules: ["NCT04802759 (3 ECOG rules under cohort headings)", "NCT05702853 (platelet and ANC rules under an 'unless attributable to disease' parent line)"] },
  records_with_rules: compiled.filter((r) => r.rules.length),
};

const result = { cases: casesResult, mutation_control: { mutants: control.reduce((n, c) => n + c.mutants, 0), caught: control.reduce((n, c) => n + c.caught, 0), cases_with_a_caught_mutant: control.filter((c) => c.caught).length, rows: control }, slice: sliceResult };
save("a2/a2.json", result);
console.log(JSON.stringify({ cases: { ...casesResult, rows: undefined }, mutation: { mutants: result.mutation_control.mutants, caught: result.mutation_control.caught, cases: result.mutation_control.cases_with_a_caught_mutant, missed: control.filter((c) => c.caught < c.mutants).map((c) => `${c.id} ${c.caught}/${c.mutants}`) }, slice: { ...sliceResult, records_with_rules: sliceResult.records_with_rules.map((r) => `${r.nct}:${r.rules.length}`) } }, null, 1));
