import { screen } from "../criteria-kit/index.js";
import { ALTERATION_LABELS } from "../criteria-kit/variants.js";

const OP = { ">=": "≥", ">": ">", "<=": "≤", "<": "<" };
const UNIT = { "10^9/L": "×10⁹/L", "/mcL": "/µL", "/mm3": "/mm³", "mL/min/1.73m2": "mL/min/1.73 m²", years: "years", xULN: "× ULN" };
const SHORT = { crcl: "CrCl", egfr_rate: "eGFR", creatinine: "Creatinine", anc: "ANC", platelets: "Platelets", wbc: "WBC", hemoglobin: "Hb", bilirubin: "Bilirubin", ast: "AST", alt: "ALT", ecog: "ECOG", age: "Age" };
const METHOD = { "cockcroft-gault": "Cockcroft-Gault", "measured-24h": "24-hour urine", calculated: "calculated", "ckd-epi-2021": "CKD-EPI 2021", "ckd-epi-2009": "CKD-EPI 2009", "ckd-epi": "CKD-EPI", mdrd: "MDRD", "measured-gfr": "measured GFR" };
const CONCERN = { historical: "Historical, outside the screening window", unqualified: "Not a qualifying reading" };
export const SECTION = { inclusion: "Inclusion", exclusion: "Exclusion", conditions: "Conditions studied", unknown: "Criteria" };
export const SUPPORT = { reviewed: "hand-mapped rule", compiled: "compiled rule", registry: "registry conditions" };

export const quoted = (text) => text.trim().replace(/\\([<>\[\]^*_~#.()=-])/g, "$1");
export const unitText = (u) => UNIT[u] ?? u ?? "";
const alt = (id) => ALTERATION_LABELS[id] ?? id;
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const trimZeros = (n) => String(Number(n.toFixed(3)));

export const anchorFor = (cohort) => (/^\d{4}-\d{2}-\d{2}$/.test(cohort.first_visit) ? cohort.first_visit : undefined);

export function screenOffers(offers, rulesets, profile) {
  return offers.map((offer) => {
    const ruleset = rulesets.get(offer.nct);
    return { offer, run: ruleset && profile ? screen(ruleset, profile, { cohort: offer.cohort.protocol_cohort, anchor: anchorFor(offer.cohort), current_version: offer.registry_version }) : null };
  });
}

const group = ({ offer, run }) => (offer.cohort.status !== "open" ? 2 : !run ? 3 : run.verdict === "conflict" ? 1 : 0);

export function leadOf(run) {
  if (!run) return null;
  return run.conflicts[0] ?? run.unknowns[0] ?? run.clears.find((c) => c.section !== "conditions") ?? run.clears[0] ?? null;
}

export const checksRun = (run) => run.conflicts.length + run.unknowns.length + run.clears.length;

export function summarize(runs) {
  const ordered = [...runs].sort((a, b) => group(a) - group(b) || a.offer.n - b.offer.n);
  const discuss = ordered.filter((r) => group(r) === 0);
  const conflicts = runs.filter((r) => r.run?.verdict === "conflict").length;
  const notOpen = runs.filter((r) => r.offer.cohort.status !== "open").length;
  const lead = discuss.length ? `${plural(discuss.length, "cohort")} to discuss with the oncologist` : runs.length ? "No cohort to discuss yet" : "Waiting for center offers…";
  const counts = runs.length ? [plural(conflicts, "documented conflict"), `${notOpen} not open at the site`, `${plural(runs.length, "offer")} screened here`] : [];
  const byN = [...runs].sort((a, b) => a.offer.n - b.offer.n);
  const drawn = (r) => r.offer.cohort.status === "open" && r.run?.verdict === "conflict" && rulerOf(leadOf(r.run)?.finding);
  const hero = byN.find(drawn) ?? byN.find((r) => r.run?.verdict === "conflict") ?? discuss[0] ?? ordered[0] ?? null;
  return { ordered, discuss: discuss.length, conflicts, notOpen, total: runs.length, next: discuss[0] ?? null, hero, lead, counts };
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

export function present(entry) {
  const f = entry?.finding;
  const sub = `${SECTION[entry?.section] ?? "Criteria"} · ${SUPPORT[entry?.support] ?? "rule"}`;
  if (!f) return { report: { text: "Not in the report", sub: "Read with the oncologist" }, protocol: { text: entry ? entry.text.trim().replace(/^[\s*•○\-–\d.)]+/, "") : "", sub }, ledger: { report: "Not in the report", protocol: entry ? entry.text.trim().replace(/^[\s*•○\-–\d.)]+/, "") : "" }, ruler: null };
  if (f.kind === "lab") {
    const name = SHORT[f.analyte] ?? f.label;
    const shown = f.compared?.uln ? { value: f.compared.threshold, unit: unitText(f.compared.unit) } : { value: f.threshold, unit: unitText(f.unit) };
    const protocol = { big: `${OP[f.operator]} ${shown.value}`, unit: shown.unit, sub: f.compared?.uln ? `${f.threshold} × ULN ${f.compared.uln} · ${sub}` : f.methods.length ? `${[f.methods.map((m) => (m === "cockcroft-gault" && f.weight ? `${METHOD[m]} (${f.weight} weight)` : METHOD[m] ?? m)).join(" or "), f.within_days && `within ${f.within_days} days`].filter(Boolean).join(" · ")} · ${sub}` : sub };
    const report = f.value === null ? { text: "not on file", sub: name } : { big: f.value, unit: unitText(f.value_unit), sub: [name, METHOD[f.method] ?? f.method, f.date, CONCERN[f.concern]].filter(Boolean).join(" · ") };
    return {
      report,
      protocol,
      ledger: { report: f.value === null ? `${name}: not on file` : `${name} ${f.value}${f.value_unit ? ` ${unitText(f.value_unit)}` : ""}${f.concern ? ` (${CONCERN[f.concern].toLowerCase()})` : ""}`, protocol: `${protocol.big}${protocol.unit ? ` ${protocol.unit}` : ""}` },
      ruler: rulerOf(f),
    };
  }
  if (f.kind === "variant") {
    const found = f.found.length ? f.found.map(alt).join(", ") : f.tested ? "no alteration reported" : "not tested";
    const wanted = f.required.map(alt).join(" or ");
    return {
      report: { text: found, sub: `${f.gene} · ${f.found.length ? "documented" : f.tested ? "tested" : "not on the panel"}` },
      protocol: { text: wanted, sub },
      ledger: { report: f.found.length ? `${f.gene} ${found}` : `${f.gene}: ${found}`, protocol: `${f.gene} ${wanted}` },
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
    const had = `${f.agent}${f.outcome ? ` → ${f.outcome}` : ""}`;
    return { report: { text: had, sub: "Most recent line" }, protocol: { text: rule, sub }, ledger: { report: had, protocol: rule }, ruler: null };
  }
  if (f.kind === "tumor") {
    const wanted = [...new Set(f.required.map((r) => r.label))].join(" or ") || "no tumor type named";
    return { report: { text: f.value, sub: "Tumor type" }, protocol: { text: wanted, sub }, ledger: { report: f.value, protocol: wanted }, ruler: null };
  }
  return present({ ...entry, finding: undefined });
}
