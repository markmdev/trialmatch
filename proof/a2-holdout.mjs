import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkRuleset, compileRecord } from "../criteria-kit/index.js";
import { save } from "./lib.mjs";

const holdout = JSON.parse(readFileSync(new URL("../data/holdout-50.json", import.meta.url), "utf8"));
const manifest = holdout.records.map((r) => `${r.nct}:${createHash("sha256").update(r.eligibility).digest("hex")}`).join("\n");
const manifestSha = createHash("sha256").update(manifest).digest("hex");
if (manifestSha !== holdout.manifest_sha256) throw new Error("Holdout text does not match its frozen manifest");

const leaves = (node) => (node.children ?? (node.child ? [node.child] : [])).flatMap(leaves).concat(node.children || node.child ? [] : [node]);
const actionable = (rule) => leaves(rule).some((leaf) => leaf.type !== "requirement");

const records = holdout.records.map((record) => {
  const ruleset = checkRuleset(compileRecord({ ...record, version_date: record.last_update }));
  const covered = new Uint8Array(record.eligibility.length);
  for (const c of ruleset.criteria) covered.fill(1, c.start, c.end);
  const outside = [...record.eligibility].filter((ch, i) => !covered[i] && /\S/.test(ch)).length;
  const spansExact = ruleset.criteria.every((c) => record.eligibility.slice(c.start, c.end) === c.text);
  const counts = ruleset.criteria.reduce((n, c) => ({ ...n, [c.support]: (n[c.support] ?? 0) + 1 }), {});
  const rules = ruleset.criteria.filter((c) => c.rule).map((c) => ({ id: c.id, section: c.section, support: c.support, text: c.text, rule: c.rule, actionable: actionable(c.rule) }));
  return { nct: record.nct, stratum: record.stratum, counts, outside_chars: outside, spans_exact: spansExact, accounted: outside === 0 && spansExact, rules };
});

const result = {
  run_at: new Date().toISOString(),
  holdout_manifest_sha256: manifestSha,
  records: records.length,
  with_actionable_rule: records.filter((r) => r.rules.some((x) => x.actionable)).length,
  rules: records.reduce((n, r) => n + r.rules.length, 0),
  accounted: records.filter((r) => r.accounted).length,
  per_record: records,
};
save(`a2/${process.argv[2] ?? "holdout-blind-run"}.json`, result);
console.log(JSON.stringify({ run_at: result.run_at, manifest: manifestSha, records: result.records, with_actionable_rule: result.with_actionable_rule, rules: result.rules, accounted: result.accounted }, null, 1));
