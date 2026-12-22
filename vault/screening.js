import { screen } from "../criteria-kit/index.js";
import { ALTERATION_LABELS, describe, matchesAlteration } from "../criteria-kit/variants.js";

const OP = { ">=": "≥", ">": ">", "<=": "≤", "<": "<" };
const UNIT = { "10^9/L": "×10⁹/L", "/mcL": "/µL", "/mm3": "/mm³", "mL/min/1.73m2": "mL/min/1.73 m²", years: "years", xULN: "× ULN" };
const SHORT = { crcl: "CrCl", egfr_rate: "eGFR", creatinine: "Creatinine", anc: "ANC", platelets: "Platelets", wbc: "WBC", hemoglobin: "Hb", bilirubin: "Bilirubin", ast: "AST", alt: "ALT", ecog: "ECOG", age: "Age" };
export const METHOD = { unspecified: "method not stated", "cockcroft-gault": "Cockcroft-Gault", "measured-24h": "24-hour urine", calculated: "calculated", "ckd-epi-2021": "CKD-EPI 2021", "ckd-epi-2009": "CKD-EPI 2009", "ckd-epi": "CKD-EPI", mdrd: "MDRD", "measured-gfr": "measured GFR" };
const CONCERN = { historical: "Historical, outside the screening window", unqualified: "Not a qualifying reading" };
export const SECTION = { inclusion: "Inclusion", exclusion: "Exclusion", conditions: "Conditions studied", unknown: "Criteria" };
export const SUPPORT = { reviewed: "hand-mapped rule", compiled: "compiled rule", registry: "registry conditions", unsupported: "not checked" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function humanDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : day ?? "";
}

export const humanDates = (text) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, humanDay);

export const quoted = (text) => text.trim().replace(/\\([<>\[\]^*_~#.()=-])/g, "$1").replace(/^(?:\*+|[-•○–])\s+/gm, "");
export const unitText = (u) => UNIT[u] ?? u ?? "";
const alt = (id) => ALTERATION_LABELS[id] ?? id;
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const trimZeros = (n) => String(Number(n.toFixed(3)));

export const anchorFor = (cohort) => (/^\d{4}-\d{2}-\d{2}$/.test(cohort.first_visit) ? cohort.first_visit : undefined);

export const LABELS = { conflict: "Documented criterion conflict", borderline: "Borderline lab — re-test could clear", clear: "No conflict in checks run", unknown: "Needs oncologist check", pending: "Waiting for rules" };
export const RETEST_MARGIN = 0.15;

const PERMANENT = ["therapy", "progression", "tumor", "variant"];
const CLINICAL = ["ecog", "age"];
const severity = (entry) => (PERMANENT.includes(entry.finding?.kind) ? 0 : entry.finding?.kind === "lab" ? 2 : 1);
const offLimit = ({ value, threshold }) => Math.abs(Number(value) - Number(threshold)) / Number(threshold);
const retestable = (f) => f?.kind === "lab" && !CLINICAL.includes(f.analyte) && !f.concern && offLimit(f.compared) <= RETEST_MARGIN;

const PRIORITY = ["variant", "tumor", "therapy", "progression", "lab", "ecog", "age"];
const priority = ({ finding: f }) => {
  const rank = PRIORITY.indexOf(CLINICAL.includes(f?.analyte) ? f.analyte : f?.kind);
  return rank < 0 ? PRIORITY.length : rank;
};

const missingTargets = (required, excluded) => required.filter((id) => !excluded.some((a) => matchesAlteration(a, id)));

function explained(entry, negatives) {
  const f = entry.finding;
  if (!entry.why) return entry;
  let why = humanDates(entry.why).replace(/\becog\b/gi, "ECOG").replace(/\b(?:ast|alt)\b/g, (name) => name.toUpperCase()).replace(/\begfr\b/g, "eGFR").replace(/\bunspecified\b/g, METHOD.unspecified);
  why = why.replaceAll("is not on the tested panel", "is not in this report");
  if (f?.kind === "variant" && !f.found.length && negatives.has(f.gene)) {
    const excluded = negatives.get(f.gene);
    const wanted = f.required.map((id) => describe(f.gene, id)).join(" or ");
    const tested = excluded.map(alt).join(", ");
    const missing = missingTargets(f.required, excluded);
    const evidence = `${f.gene} ${tested} not detected`;
    if (!f.unconfirmed) {
      why = why.replace(`${f.gene} was tested: no alteration reported; not ${wanted}`, evidence);
    } else if (missing.length) {
      const known = missing.length === f.required.length ? evidence : `${f.gene} was tested: no alteration reported for ${tested}`;
      why = why.replace(`The report's ${f.gene} result is not confirmed, so ${wanted} not found is not a negative result`, `${known}. ${f.gene} ${missing.map(alt).join(" or ")} not confirmed`);
    }
    return { ...entry, why, finding: { ...f, excluded, missing } };
  }
  if (f?.kind === "progression" && f.outcome === "progression" && !f.end) {
    why = why.replace(/ ended with documented progression\b/, " has documented progression (end date not reported)");
  }
  if (f?.compared && !f.compared.uln && (f.value_unit !== f.compared.unit || f.unit !== f.compared.unit)) {
    const { value, threshold, unit } = f.compared;
    why = why.replace(`${f.label} ${f.value} ${unitText(f.value_unit)}`, `${f.label} ${value} ${unitText(unit)}`)
      .replace(`${OP[f.operator]} ${f.threshold} ${unitText(f.unit)}`, `${OP[f.operator]} ${threshold} ${unitText(unit)}`);
  }
  return { ...entry, why };
}

export function triage(run, negatives = new Map()) {
  const explain = (entry) => explained(entry, negatives);
  const conflicts = run.conflicts.map(explain).sort((a, b) => severity(a) - severity(b));
  const unknowns = run.unknowns.map(explain).sort((a, b) => priority(a) - priority(b));
  const clears = run.clears.map(explain);
  const verdict = conflicts.length && conflicts.every((c) => retestable(c.finding)) ? "borderline" : run.verdict;
  const judged = run.judged?.map(explain);
  return { ...run, judged, conflicts, unknowns, clears, verdict, label: LABELS[verdict] };
}

export function retestNote(run) {
  const each = run.conflicts.map(({ finding: f }) => {
    const { value, threshold, unit } = f.compared;
    const side = Number(value) < Number(threshold) ? "below" : "above";
    return `${SHORT[f.analyte] ?? f.label} ${value} ${unitText(unit)} is ${Math.round(offLimit(f.compared) * 100)}% ${side} the ${OP[f.operator]} ${trimZeros(Number(threshold))} ${unitText(unit)} limit`;
  });
  const clearance = run.conflicts.some(({ finding: f }) => ["crcl", "egfr_rate"].includes(f.analyte) && !f.methods.length);
  return `${each.join("; ")}. ${clearance ? "The protocol does not fix the method, so a measured or 24-hour urine clearance could change it." : "A repeat test could change it."}`;
}

function variantRules(node, cohort) {
  if (!node) return [];
  if (node.type === "variant") return [node];
  if (node.branches) return Object.entries(node.branches)
    .filter(([name]) => !cohort || name.toLowerCase() === cohort.toLowerCase())
    .flatMap(([, branch]) => variantRules(branch, cohort));
  return (node.children ?? [node.child ?? node.condition]).flatMap((child) => variantRules(child, cohort));
}

// WHY: the evaluator treats a tested gene as fully covered. A targeted negative only excludes the named alternatives.
function forCohort(profile, negatives, ruleset, cohort) {
  if (!negatives.size) return profile;
  const open = new Set(profile.genomics.unconfirmed_genes);
  for (const { gene, any_of } of ruleset.criteria.flatMap((c) => variantRules(c.rule, cohort))) {
    const excluded = negatives.get(gene);
    if (excluded && missingTargets(any_of, excluded).length) open.add(gene);
  }
  return { ...profile, genomics: { ...profile.genomics, unconfirmed_genes: [...open] } };
}

export function screenOffers(offers, rulesets, profile) {
  const negatives = new Map();
  for (const { gene, alteration } of profile?.genomics?.negative ?? []) {
    if (alteration && !profile.genomics.detected.some((d) => d.gene === gene)) negatives.set(gene, [...(negatives.get(gene) ?? []), alteration]);
  }
  return offers.map((offer) => {
    const ruleset = rulesets.get(offer.nct);
    if (!ruleset || !profile) return { offer, run: null };
    const cohort = offer.cohort.protocol_cohort;
    const run = screen(ruleset, forCohort(profile, negatives, ruleset, cohort), { cohort, anchor: anchorFor(offer.cohort), current_version: offer.registry_version });
    return { offer, run: triage(run, negatives) };
  });
}

export function leadOf(run) {
  if (!run) return null;
  if (run.conflicts.length) return run.conflicts[0];
  if (run.verdict === "unknown") {
    const open = run.unknowns[0];
    if (open) return open.finding ? open : { ...open, finding: { kind: "review", criterion: criterionText(open) } };
    if (!run.unchecked.length) return null;
    const checks = checksRun(run);
    const summary = `${checks ? `No conflict in ${plural(checks, "check")}` : "No checks run"} · ${plural(run.unchecked.length, "clause")} to read`;
    return { outcome: "unchecked", why: summary, finding: { kind: "review", criterion: summary } };
  }
  return run.clears.find((c) => c.section !== "conditions") ?? run.clears[0] ?? null;
}

export const checksRun = (run) => run.conflicts.length + run.unknowns.length + run.clears.length;

export function supersededNote(offer, { versions = false } = {}) {
  const s = offer.superseded;
  if (!s) return null;
  const was = offer.cohort.status === "open" ? `${plural(offer.cohort.slots_open, "slot")}, first visit ${humanDay(offer.cohort.first_visit)}` : offer.cohort.status;
  const now = !s.cohort ? "no longer lists this cohort" : s.cohort.status === "open" ? `lists this cohort with ${plural(s.cohort.slots_open, "slot")}, first visit ${humanDay(s.cohort.first_visit)}` : `lists this cohort as ${s.cohort.status}`;
  if (versions) return `Superseded: this cohort is version ${s.offered} (${was}). ${offer.center.name} now publishes ${s.published}, which ${now}. Ask the center live before acting on this cohort.`;
  return `This listing has changed. ${offer.center.name} now ${now}. Check the center for current slots.`;
}

const DISCUSS_ORDER = { unknown: 0, clear: 0, borderline: 1 };
const currentFirst = (a, b) => Boolean(a.offer.superseded) - Boolean(b.offer.superseded);
const groupOf = ({ offer, run }) => (!run ? "pending" : offer.cohort.status !== "open" ? "notOpen" : run.verdict === "conflict" ? "conflict" : "discuss");

export function summarize(runs) {
  const byN = [...runs].sort((a, b) => a.offer.n - b.offer.n);
  const groups = { discuss: [], conflict: [], notOpen: [], pending: [] };
  for (const r of byN) groups[groupOf(r)].push(r);
  groups.discuss.sort((a, b) => currentFirst(a, b) || DISCUSS_ORDER[a.run.verdict] - DISCUSS_ORDER[b.run.verdict]);
  const { discuss, conflict, notOpen, pending } = groups;
  const ordered = [...discuss, ...conflict, ...notOpen, ...pending];
  const screened = runs.length - pending.length;
  const stale = runs.filter((r) => r.offer.superseded).length;
  const superseded = stale ? `${plural(stale, "superseded cohort")}: ask the center live before acting on ${stale === 1 ? "it" : "them"}` : null;
  const retests = discuss.filter((r) => r.run.verdict === "borderline").length;
  const lead = discuss.length ? `${plural(discuss.length, "cohort")} to discuss with the oncologist` : runs.length ? "No cohort to discuss yet" : "Waiting for cohorts…";
  const breakdown = [discuss.length - retests && plural(discuss.length - retests, "open check"), retests && plural(retests, "borderline lab re-test")].filter(Boolean).join(" · ");
  const screenedText = pending.length ? `${screened} of ${plural(runs.length, "cohort")} screened here` : `${plural(runs.length, "cohort")} screened here`;
  const counts = runs.length ? [
    plural(conflict.length, "documented conflict"),
    `${notOpen.length} not open at the site`,
    pending.length ? `${pending.length} not screened, rules missing` : null,
    screenedText,
  ].filter(Boolean) : [];
  const drawn = (verdict) => (r) => r.offer.cohort.status === "open" && r.run?.verdict === verdict && rulerOf(leadOf(r.run)?.finding);
  const heroes = [...byN].sort(currentFirst);
  const hero = heroes.find(drawn("borderline")) ?? heroes.find(drawn("conflict")) ?? heroes.find((r) => r.run?.verdict === "conflict") ?? ordered[0] ?? null;
  // WHY: the next step is a cohort the navigator can act on; a superseded offer needs its center asked first.
  const next = discuss.find((r) => !r.offer.superseded) ?? null;
  return { ordered, groups, retests, conflicts: conflict.length, notOpen: notOpen.length, screened, total: runs.length, next, hero, lead, breakdown, counts, screenedText, superseded };
}

function niceCeil(x) {
  if (x <= 0) return 1;
  const k = 10 ** Math.floor(Math.log10(x));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * k >= x - 1e-9);
  return step * k;
}

export function rulerOf(f) {
  if (!f) return null;
  if (f.kind === "lab" && f.analyte === "ecog" && f.compared) {
    const value = Number(f.compared.value);
    const need = [0, 1, 2, 3, 4].filter((k) => ({ ">=": k >= +f.threshold, ">": k > +f.threshold, "<=": k <= +f.threshold, "<": k < +f.threshold })[f.operator]);
    return { kind: "boxes", boxes: ["0", "1", "2", "3", "4"], value: String(value), need: need.map(String), caption: "ECOG performance status" };
  }
  if (f.kind === "lab" && f.compared) {
    const value = Number(f.compared.value);
    const threshold = Number(f.compared.threshold);
    const max = niceCeil(Math.max(value, threshold) * (f.operator.startsWith(">") ? 2 : 1.5));
    const quarters = [0, max / 4, max / 2, (3 * max) / 4, max];
    const clean = quarters.every((q) => Number.isInteger(q * 10));
    const ticks = f.compared.uln ? [[0, "0"], [Number(f.compared.uln), `ULN ${f.compared.uln}`], [threshold, trimZeros(threshold)], [max, trimZeros(max)]] : clean ? quarters.map((q) => [q, trimZeros(q)]) : [[0, "0"], [threshold, trimZeros(threshold)], [max, trimZeros(max)]];
    if (!ticks.some(([v]) => v === threshold)) ticks.push([threshold, trimZeros(threshold)]);
    return { kind: "scale", min: 0, max, value, threshold, operator: f.operator, ticks: ticks.sort((a, b) => a[0] - b[0]), caption: `${SHORT[f.analyte] ?? f.label}, ${unitText(f.compared.unit)}` };
  }
  if (f.kind === "variant" && f.gene === "EGFR" && f.required_exons.length) {
    return { kind: "boxes", boxes: ["18", "19", "20", "21"], value: f.exon === null ? null : String(f.exon), need: f.required_exons.map(String), caption: "EGFR exons 18–21, schematic" };
  }
  return null;
}

const protocolTherapy = (f, section) => `${section === "exclusion" ? "No prior" : "Prior"} ${f.class}${f.except.length ? ` other than ${f.except.join(", ")}` : ""}`;
const criterionText = (entry) => entry ? quoted(entry.text).replace(/^(?:[*•○–-]|\(?\d+[.)])\s+/, "") : "";

export function present(entry) {
  const f = entry?.finding;
  const sub = `${SECTION[entry?.section] ?? "Criteria"} · ${SUPPORT[entry?.support] ?? "rule"}`;
  if (!f || f.kind === "review") {
    const report = f ? "Needs review" : "Not in the report";
    const protocol = f?.criterion ?? criterionText(entry);
    return { report: { text: report, sub: "Read with the oncologist" }, protocol: { text: protocol, sub }, ledger: { report, protocol }, ruler: null };
  }
  if (f.kind === "lab") {
    const name = SHORT[f.analyte] ?? f.label;
    const shown = { value: f.compared?.threshold ?? f.threshold, unit: unitText(f.compared?.unit ?? f.unit) };
    const value = f.compared?.value ?? f.value;
    const unit = unitText(f.compared?.unit ?? f.value_unit);
    const protocol = { big: `${OP[f.operator]} ${shown.value}`, unit: shown.unit, sub: f.compared?.uln ? `${f.threshold} × ULN ${f.compared.uln} · ${sub}` : f.methods.length ? `${[f.methods.map((m) => (m === "cockcroft-gault" && f.weight ? `${METHOD[m]} (${f.weight} weight)` : METHOD[m] ?? m)).join(" or "), f.within_days && `within ${f.within_days} days`].filter(Boolean).join(" · ")} · ${sub}` : sub };
    const report = f.value === null ? { text: "not on file", sub: name } : { big: value, unit, sub: [name, METHOD[f.method] ?? f.method, f.date, CONCERN[f.concern]].filter(Boolean).join(" · ") };
    return {
      report,
      protocol,
      ledger: { report: f.value === null ? `${name}: not on file` : `${name} ${value}${unit ? ` ${unit}` : ""}${f.concern ? ` (${CONCERN[f.concern].toLowerCase()})` : ""}`, protocol: `${protocol.big}${protocol.unit ? ` ${protocol.unit}` : ""}` },
      ruler: rulerOf(f),
    };
  }
  if (f.kind === "variant") {
    const found = f.excluded ? `${f.excluded.map(alt).join(", ")} not detected` : f.found.length ? f.found.map(alt).join(", ")
      : f.unconfirmed ? "not confirmed" : f.tested ? "no alteration reported" : "Not in this report";
    const status = f.excluded ? "targeted test" : f.found.length ? "documented" : f.unconfirmed ? "result not confirmed" : f.tested ? "tested" : null;
    const wanted = f.required.map(alt).join(" or ");
    return {
      report: { text: found, sub: status ? `${f.gene} · ${status}` : f.gene },
      protocol: { text: wanted, sub },
      ledger: { report: f.excluded || f.found.length ? `${f.gene} ${found}` : `${f.gene}: ${found}`, protocol: `${f.gene} ${wanted}` },
      ruler: rulerOf(f),
    };
  }
  if (f.kind === "therapy") {
    const had = f.agents.length ? f.agents.join(", ") : f.history_complete ? "none on file" : "history not confirmed";
    const rule = protocolTherapy(f, entry.section);
    return { report: { text: had, sub: `Prior ${f.class}` }, protocol: { text: rule, sub }, ledger: { report: f.agents.length ? `Prior ${had}` : had, protocol: rule }, ruler: null };
  }
  if (f.kind === "progression") {
    const rule = `Progression on ${f.generation ? `generation-${f.generation} ` : ""}${f.class}`;
    const had = `Prior ${f.agent}${f.outcome ? ` (${f.outcome})` : ""}`;
    return { report: { text: had, sub: "Most recent line" }, protocol: { text: rule, sub }, ledger: { report: had, protocol: rule }, ruler: null };
  }
  if (f.kind === "tumor") {
    const wanted = [...new Set(f.required.map((r) => r.label))].join(" or ") || "no tumor type named";
    return { report: { text: f.value, sub: "Tumor type" }, protocol: { text: wanted, sub }, ledger: { report: f.value, protocol: wanted }, ruler: null };
  }
  return present({ ...entry, finding: undefined });
}

function gist(criterion) {
  const progression = /^Progressive disease on a (\S+)-generation (?:\([^)]+\) )?(\S+)-based\b/.exec(criterion);
  if (progression) return `Progression on ${progression[1]}-gen ${progression[2]}`;
  const first = /^(.+?)(?:[(;,]|\.(?:\s|$))/.exec(criterion)?.[1].trim();
  return first && first.length >= 12 ? first : criterion.replace(/[.;]$/, "");
}

export function rowReason(run) {
  if (!run) return "No rules on file";
  const lead = leadOf(run);
  if (run.verdict === "clear" || !lead) return run.verdict === "clear" ? `No conflict in ${plural(checksRun(run), "check")}` : `${plural(run.unchecked.length, "clause")} to read`;
  const f = lead.finding;
  const view = present(lead);
  if (!f) return view.ledger.report;
  if (f.kind === "review") return lead.outcome === "unchecked" ? lead.why : gist(f.criterion);
  if (f.kind === "lab") {
    const name = view.report.sub.split(" · ")[0];
    if (f.value === null) return `${name} not on file`;
    if (!f.compared && f.unit === "xULN") return `${name} reference limit needed`;
    if (f.concern || !f.compared) return view.ledger.report;
    const value = Number(f.compared.value);
    const limit = Number(f.compared.threshold);
    return `${name} ${f.compared.value} ${value < limit ? "<" : value > limit ? ">" : "="} ${f.compared.threshold}`;
  }
  if (f.kind === "variant") {
    const wanted = f.required.map(alt).join(" or ");
    if (!f.unconfirmed && !f.tested && !f.found.length) return `${f.gene} not in report`;
    if (lead.outcome === "unknown") {
      if (f.missing?.length) return `${f.gene} ${f.missing.map(alt).join(" or ")} not confirmed`;
      if (f.unconfirmed && !f.found.length) return `${f.gene} result not confirmed`;
      if (lead.why.includes("specimen type is not on file")) return `Specimen type needed for ${f.gene}`;
      if (lead.why.includes("needs copy number")) return `Copy number needed for ${f.gene}`;
      return `${f.gene} ${wanted} not confirmed`;
    }
    if (f.excluded) return view.ledger.report;
    if (f.exon !== null && f.required_exons.length) return `${f.gene} exon ${f.exon}, needs exon ${f.required_exons.join(" or ")}`;
    if (f.found.length) return `${f.gene} ${f.found.map(alt).join(", ")}, needs ${wanted}`;
    return f.unconfirmed ? `${f.gene} result not confirmed` : `No ${f.gene} ${wanted}`;
  }
  if (f.kind === "therapy") return f.agents.length ? `Prior ${f.agents.join(", ")}` : f.history_complete ? `No prior ${f.class} on file` : "Treatment history not confirmed";
  return view.ledger.report;
}
