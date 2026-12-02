import { compileRecord, screen, screenSpan } from "../criteria-kit/index.js";

export function runHybrid(pairs) {
  const rulesets = new Map();
  const rulesFor = (record) => {
    if (!rulesets.has(record.nct)) rulesets.set(record.nct, compileRecord({ ...record, version_date: record.last_update }));
    return rulesets.get(record.nct);
  };
  return pairs.map((pair) => {
    const ruleset = rulesFor(pair.record);
    const context = { anchor: pair.profile.planned_start };
    if (pair.kind === "stress") {
      const start = pair.record.eligibility.indexOf(pair.quote);
      if (start < 0) throw new Error(`${pair.id}: quote not found in ${pair.record.nct}`);
      const run = screenSpan(ruleset, pair.profile, { start, end: start + pair.quote.length }, context);
      return { pair: pair.id, verdict: run.verdict, why: run.picked.map((p) => `${p.outcome}: ${p.why}`).join(" · ") };
    }
    const run = screen(ruleset, pair.profile, context);
    const lead = run.conflicts[0] ?? run.unknowns[0];
    const why = lead ? lead.why : run.verdict === "clear" ? `${run.clears.length} checks cleared` : run.bearing.length ? `${run.bearing.length} unchecked clauses bear on fields on file` : "No checkable rule";
    return { pair: pair.id, verdict: run.verdict, why, checks: run.clears.length + run.conflicts.length + run.unknowns.length, unchecked_bearing: run.bearing.length };
  });
}
