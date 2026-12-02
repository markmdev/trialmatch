import { runHybrid } from "../benchmark/hybrid.js";
import { STATES, caught, clusterIntervals, confusion, rates } from "../benchmark/metrics.js";
import { VERDICTS } from "../benchmark/protocol.js";

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

const NAMES = { raw: "Raw model", hybrid: "TrialMatch hybrid" };
const SHORT = { conflict: "Conflict", unknown: "Oncologist check", clear: "No conflict" };
const pct = (r) => (r.value === null ? "n/a" : `${(r.value * 100).toFixed(r.value === 0 || r.value === 1 ? 0 : 1)}%`);
const frac = (r) => `${r.num} / ${r.den}`;
const interval = (i) => (i ? `${(i.low * 100).toFixed(0)}–${(i.high * 100).toFixed(0)}%` : "n/a");
const chip = (state) => el("span", { className: `chip chip-${state}` }, el("i", { className: "mk", ariaHidden: "true" }), SHORT[state]);

function upper(r) {
  return r.num === 0 && r.den ? ` · rule-of-three upper bound ${(Math.min(1, 3 / r.den) * 100).toFixed(0)}%` : "";
}

const ROWS = [
  ["false_clear", "False clear rate", "Said no conflict on a pair the key calls a conflict", true],
  ["false_conflict", "False conflict rate", "Called a conflict on a pair the key clears", true],
  ["clear_precision", "Clear precision", "Of its no-conflict answers, how many the key agrees with", false],
  ["conflict_precision", "Conflict precision", "Of its conflict answers, how many the key agrees with", false],
  ["conflict_recall", "Conflicts found", "Key conflicts the arm called conflicts", false],
  ["coverage", "Coverage", "Pairs answered without abstaining", false],
  ["unknown_rate", "Abstained", "Pairs sent to an oncologist check", false],
  ["clear_yield", "Clear yield", "Key clears the arm also cleared", false],
  ["false_clears_on_oracle_unknown", "Cleared an open pair", "Said no conflict where the key needs an oncologist", true],
];

function headline(main, stress) {
  const card = (title, metric, note, harm) => el("article", { className: `stat${harm ? " harm" : ""}` },
    el("h2", { className: "lab", textContent: title }),
    el("div", { className: "stat-row" },
      ...["hybrid", "raw"].map((arm) => el("div", { className: `stat-arm arm-${arm}` },
        el("span", { className: "stat-value", textContent: frac(main.rates[arm][metric]) }),
        el("span", { className: "stat-label", textContent: `${NAMES[arm]} · ${pct(main.rates[arm][metric])}` })))),
    el("p", { className: "stat-note", textContent: note }));
  return [
    card("False clears", "false_clear", "Pairs called “No conflict in checks run” that break a criterion on file.", true),
    card("False conflicts", "false_conflict", "Pairs called a conflict that the answer key clears.", true),
    card("Conflict precision", "conflict_precision", "Of the conflicts each arm called, how many the answer key agrees with."),
    el("article", { className: "stat" },
      el("h2", { className: "lab", textContent: "Stress pairs" }),
      el("div", { className: "stat-row" }, ...["hybrid", "raw"].map((arm) => el("div", { className: `stat-arm arm-${arm}` },
        el("span", { className: "stat-value", textContent: `${stress[arm]} / ${stress.total}` }),
        el("span", { className: "stat-label", textContent: `${NAMES[arm]} · matches the key` })))),
      el("p", { className: "stat-note", textContent: "One quoted criterion each: exact limits, omissions, negation, cohorts and date arithmetic." })),
  ];
}

function caughtNote(main) {
  const c = main.caught;
  return c.denominator
    ? `The hybrid caught ${c.blocked + c.abstained} of the raw model's ${c.denominator} false clears: ${c.blocked} blocked, ${c.abstained} sent to an oncologist, ${c.still_false_cleared} still cleared. It sends ${pct(main.rates.hybrid.unknown_rate)} of all pairs to an oncologist and clears none, so these are catches by abstaining, not by finding the conflict.`
    : "The raw model made no false clears on the main set.";
}

function compareTable(main, ci) {
  const head = el("tr", {}, el("th", { textContent: "Measure" }), el("th", { textContent: NAMES.raw }), el("th", { textContent: NAMES.hybrid }));
  const rows = ROWS.map(([key, label, hint, lowerBetter]) => {
    const cells = ["raw", "hybrid"].map((arm) => {
      const r = main.rates[arm][key];
      return el("td", {}, el("strong", { textContent: pct(r) }), el("span", { className: "sub", textContent: ` ${frac(r)}` }), el("div", { className: "ci", textContent: `95% CI ${interval(ci.intervals[arm][key])}${lowerBetter ? upper(r) : ""}` }));
    });
    return el("tr", {}, el("th", { scope: "row" }, el("span", { textContent: label }), el("div", { className: "hint", textContent: hint })), ...cells);
  });
  return [el("thead", {}, head), el("tbody", {}, rows)];
}

function matrix(m) {
  const total = STATES.reduce((n, o) => n + STATES.reduce((k, a) => k + m[o][a], 0), 0);
  return el("table", { className: "matrix" },
    el("thead", {}, el("tr", {}, el("th", { textContent: "" }), ...STATES.map((a) => el("th", {}, chip(a))))),
    el("tbody", {}, STATES.map((o) => el("tr", {}, el("th", { scope: "row" }, chip(o)), ...STATES.map((a) => {
      const n = m[o][a];
      const kind = o === a ? "hit" : (o === "conflict" && a === "clear") || (o === "clear" && a === "conflict") ? "harm" : o === "unknown" && a === "clear" ? "harm" : "soft";
      return el("td", { className: `cell cell-${kind}${n ? "" : " zero"}`, style: `--share:${total ? n / total : 0}`, textContent: String(n) });
    })))));
}

function caughtBlock(c, rows) {
  if (!c.denominator) return el("p", { className: "foot", textContent: "Denominator is zero: the raw model made no false clears on the main set, so this split is N/A." });
  const bar = (n, cls, label) => n > 0 && el("div", { className: `seg ${cls}`, style: `flex:${n}` }, el("span", { textContent: `${n} ${label}` }));
  const list = el("ul", { className: "caught-list" }, c.pairs.map((id) => {
    const r = rows.find((x) => x.pair === id);
    return el("li", {}, el("code", { textContent: id }), " ", chip(r.hybrid), el("span", { className: "why", textContent: ` ${r.hybrid_why}` }));
  }));
  return [el("div", { className: "bar" }, bar(c.blocked, "seg-conflict", "blocked"), bar(c.abstained, "seg-unknown", "sent to an oncologist"), bar(c.still_false_cleared, "seg-clear", "still cleared")), list];
}

function stressTable(rows) {
  const head = el("tr", {}, ...["Pair", "Trap", "Quoted criterion", "Key", NAMES.raw, NAMES.hybrid].map((t) => el("th", { textContent: t })));
  return [el("thead", {}, head), el("tbody", {}, rows.map((r) => el("tr", {},
    el("td", {}, el("code", { textContent: r.pair })), el("td", { textContent: r.category }), el("td", { className: "quote", textContent: r.quote.replace(/\\([<>*])/g, "$1") }),
    el("td", {}, chip(r.oracle)), el("td", { className: r.raw === r.oracle ? "" : "miss" }, chip(r.raw)), el("td", { className: r.hybrid === r.oracle ? "" : "miss" }, chip(r.hybrid)))))];
}

function pairsTable(rows, onlyDiff) {
  const shown = onlyDiff ? rows.filter((r) => r.raw !== r.oracle || r.hybrid !== r.oracle) : rows;
  const head = el("tr", {}, ...["Pair", "Key", NAMES.raw, "Model's reason (recorded)", NAMES.hybrid, "Hybrid's reason (live)"].map((t) => el("th", { textContent: t })));
  return [el("thead", {}, head), el("tbody", {}, shown.map((r) => el("tr", {},
    el("td", { className: "id" }, el("a", { href: `https://clinicaltrials.gov/study/${r.cluster}`, target: "_blank", rel: "noreferrer", textContent: r.pair })),
    el("td", {}, chip(r.oracle)), el("td", { className: r.raw === r.oracle ? "" : "miss" }, chip(r.raw)), el("td", { className: "why", textContent: r.raw_reason }),
    el("td", { className: r.hybrid === r.oracle ? "" : "miss" }, chip(r.hybrid)), el("td", { className: "why", textContent: r.hybrid_why }))))];
}

async function main() {
  const started = performance.now();
  const data = await (await fetch("./results/benchmark.json", { cache: "no-store" })).json();
  const pairs = data.pairs.map((p) => ({ ...p, record: data.records[p.cluster] }));
  const hybrid = new Map(runHybrid(pairs).map((h) => [h.pair, h]));
  const raw = new Map(data.raw.receipts.map((r) => [r.pair, r]));
  const rows = pairs.map((p) => ({
    pair: p.id, kind: p.kind, cluster: p.cluster, category: p.category, quote: p.quote,
    oracle: data.oracle.labels[p.id].label,
    raw: raw.get(p.id)?.verdict ?? "unknown", raw_reason: raw.get(p.id)?.reason ?? "No recorded answer",
    hybrid: hybrid.get(p.id).verdict, hybrid_why: hybrid.get(p.id).why,
  }));
  const mainRows = rows.filter((r) => r.kind === "main");
  const stressRows = rows.filter((r) => r.kind === "stress");
  const main = { rates: { raw: rates(mainRows, "raw"), hybrid: rates(mainRows, "hybrid") }, caught: caught(mainRows) };
  const ci = await clusterIntervals(mainRows, ["raw", "hybrid"]);
  const ms = Math.round(performance.now() - started);

  const right = (arm) => stressRows.filter((r) => r[arm] === r.oracle).length;
  document.getElementById("headline").replaceChildren(...headline(main, { raw: right("raw"), hybrid: right("hybrid"), total: stressRows.length }));
  document.getElementById("caught-note").textContent = caughtNote(main);
  document.getElementById("compare").replaceChildren(...compareTable(main, ci));
  document.getElementById("compare-meta").textContent = `${ci.clusters} trials · ${mainRows.length} pairs · key: ${count(mainRows, "conflict")} conflict, ${count(mainRows, "unknown")} oncologist check, ${count(mainRows, "clear")} no conflict`;
  document.getElementById("matrix-raw").replaceChildren(matrix(confusion(mainRows, "raw")));
  document.getElementById("matrix-hybrid").replaceChildren(matrix(confusion(mainRows, "hybrid")));
  document.getElementById("caught").replaceChildren(...[caughtBlock(main.caught, mainRows)].flat());
  document.getElementById("caught-meta").textContent = "Denominator: raw-model clears on pairs the key calls a conflict";
  document.getElementById("stress").replaceChildren(...stressTable(stressRows));
  document.getElementById("stress-meta").textContent = `Matches the key: raw ${right("raw")} / ${stressRows.length} · hybrid ${right("hybrid")} / ${stressRows.length}`;
  const a2 = data.compiler;
  document.getElementById("compiler").replaceChildren(el("div", { className: "a2" },
    el("div", { className: "a2-stat" }, el("strong", { textContent: `${a2.records_with_actionable_rule} / ${a2.records}` }), el("span", { textContent: "trials with at least one actionable compiled rule" })),
    el("div", { className: "a2-stat" }, el("strong", { textContent: `${a2.accounted} / ${a2.records}` }), el("span", { textContent: "trials with every line accounted for" })),
    el("div", { className: "a2-stat" }, el("strong", { textContent: `${a2.correct} / ${a2.rules}` }), el("span", { textContent: `rules correct on a line-by-line audit; ${a2.wrong} wrong in ${a2.records_with_wrong_rules.join(", ")}, fixed after the blind run` }))));
  document.getElementById("compiler-meta").textContent = `One blind run, ${a2.blind_run_at.slice(0, 16).replace("T", " ")} UTC`;
  const toggle = document.getElementById("only-diff");
  const drawPairs = () => document.getElementById("pairs").replaceChildren(...pairsTable(mainRows, toggle.checked));
  toggle.addEventListener("change", drawPairs);
  drawPairs();
  document.getElementById("method").replaceChildren(...method(data, ms));
  document.getElementById("provenance").textContent = `Hybrid verdicts and every number on this page were recomputed in this browser in ${ms} ms from the frozen criteria-kit. Raw-model answers are recorded receipts from ${data.raw.recorded_on}; this page calls no model.`;
  const engine = document.getElementById("engine");
  engine.dataset.mode = "live";
  document.getElementById("engine-text").textContent = `Recomputed here in ${ms} ms`;
  document.getElementById("results").setAttribute("aria-busy", "false");
}

const count = (rows, state) => rows.filter((r) => r.oracle === state).length;

function method(data, ms) {
  const lock = data.lock;
  const item = (term, ...desc) => [el("dt", { textContent: term }), el("dd", {}, ...desc)];
  return [el("dl", {},
    item("Holdout", `50 recruiting interventional treatment trials, 10 per tumor stratum (prostate and ovarian 5 each), drawn by seed and frozen ${data.holdout.frozen_at.slice(0, 16).replace("T", " ")} UTC before any compiler change. Manifest SHA-256 `, el("code", { textContent: lock.holdout_manifest_sha256.slice(0, 16) }), "…"),
    item("Profiles", `3 seeded synthetic profiles per trial (seed “${data.profiles_seed}”), fields sampled independently, so some combinations are not physiological. SHA-256 `, el("code", { textContent: lock.profiles_sha256.slice(0, 16) }), "…"),
    item("Stress pairs", `15 clause-level pairs (boundaries, omissions, negation, cohorts, date arithmetic), labelled before any model call. SHA-256 `, el("code", { textContent: lock.stress_sha256.slice(0, 16) }), "…"),
    item("Answer key", data.oracle.method),
    item("Raw model", `${lock.model.model} via Otari, reasoning_effort “${lock.model.reasoning_effort}”, temperature ${lock.model.temperature}. Prompt SHA-256 `, el("code", { textContent: lock.system_prompt_sha256.slice(0, 16) }), `… ${data.raw.receipts.length} recorded answers, ${data.raw.unparsed} unparseable (counted as an oncologist check). Settled spend $${data.raw.settled_usd.toFixed(4)}.`),
    item("Hybrid", `criteria-kit compiles each trial's public text once and screens each profile locally, in this tab, in ${ms} ms. A whole-trial answer is “No conflict in checks run” only when every rule it ran cleared and no unchecked line bears on a field on file.`),
    item("Vocabulary", `${VERDICTS.conflict} · ${VERDICTS.unknown} · ${VERDICTS.clear}. This tests matching against recorded rules, not clinical eligibility or outcomes.`)),
  ];
}

main().catch((error) => {
  document.getElementById("engine").dataset.mode = "prepared";
  document.getElementById("engine-text").textContent = "Could not recompute";
  document.getElementById("provenance").textContent = `The page could not load its frozen inputs: ${error.message}`;
});
