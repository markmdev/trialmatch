import { runHybrid } from "../benchmark/hybrid.js";
import { STATES, caught, clusterIntervals, confusion, figures, fraction, percent, rates, scoreRows } from "../benchmark/metrics.js";
import { VERDICTS } from "../benchmark/protocol.js";
import { fullDate, fullDates, fullMinute } from "./dates.js";

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

const $ = (id) => document.getElementById(id);
const NAMES = { hybrid: "TrialMatch rule compiler", raw: "Raw model" };
const ARMS = ["hybrid", "raw"];
const SHORT = { conflict: "Conflict", unknown: "Oncologist check", clear: "No conflict" };
const interval = (i) => (i ? `${(i.low * 100).toFixed(0)}–${(i.high * 100).toFixed(0)}%` : "n/a");
const chip = (state) => el("span", { className: `chip chip-${state}` }, el("i", { className: "mk", ariaHidden: "true" }), SHORT[state]);
const count = (rows, state) => rows.filter((r) => r.oracle === state).length;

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

const DIFFICULT = [
  ["synthetic-scan-image-only.pdf", "Scanned report", "An image with no text layer"],
  ["synthetic-protected.pdf", "Password-protected PDF", "Opens only with a password"],
  ["synthetic-corrupt.pdf", "Damaged PDF", "Cut off partway through"],
];

async function difficultFiles() {
  const { SAMPLES } = await import("../vault/samples.js");
  $("difficult").replaceChildren(...DIFFICULT.map(([file, label, what]) => {
    const bytes = Uint8Array.from(atob(SAMPLES[file]), (c) => c.charCodeAt(0));
    const href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    return el("li", {}, el("a", { className: "file", href, download: file }, el("span", { className: "file-name", textContent: label }), el("span", { className: "file-what", textContent: what })));
  }));
}

function drawFigures(main) {
  for (const node of document.querySelectorAll("[data-figure]")) {
    const mine = main.rates.hybrid[node.dataset.figure];
    const raw = main.rates.raw[node.dataset.figure];
    node.querySelector(".figure-value b").textContent = fraction(mine);
    node.querySelector(".figure-value span").textContent = percent(mine);
    node.querySelector(".figure-raw").replaceChildren(`${NAMES.raw} `, el("b", { textContent: fraction(raw) }), ` · ${percent(raw)}`);
  }
}

function cost(f, pairs) {
  return ["The cost: it found ", el("strong", { textContent: f.conflicts_found }), " of the key’s conflicts and made ", el("strong", { textContent: `${f.clear_calls} clear calls` }), ` on ${pairs} pairs.`];
}

function caughtNote(main) {
  const c = main.caught;
  if (!c.denominator) return "The raw model made no false clears on the main set.";
  const how = c.blocked === 0 && c.abstained > 0 ? " It caught these by abstaining, not by finding the conflict." : "";
  return `Of the raw model's ${c.denominator} false clears, the rule compiler sent ${c.abstained} to oncologist review, called ${c.blocked} a conflict and still cleared ${c.still_false_cleared}.${how} It made ${main.rates.hybrid.clear_precision.den} clear calls on the main set.`;
}

function compareTable(main, ci) {
  const head = el("tr", {}, el("th", { textContent: "Measure" }), ...ARMS.map((arm) => el("th", { textContent: NAMES[arm] })));
  const rows = ROWS.map(([key, label, hint, lowerBetter]) => {
    const cells = ARMS.map((arm) => {
      const r = main.rates[arm][key];
      return el("td", {}, el("strong", { textContent: percent(r) }), el("span", { className: "sub", textContent: ` ${fraction(r)}` }), el("div", { className: "ci", textContent: `95% CI ${interval(ci.intervals[arm][key])}${lowerBetter ? upper(r) : ""}` }));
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
    return el("li", {}, el("code", { textContent: id }), chip(r.hybrid), el("span", { className: "why", textContent: r.hybrid_why }));
  }));
  return [el("div", { className: "bar" }, bar(c.blocked, "seg-conflict", "blocked"), bar(c.abstained, "seg-unknown", "sent to an oncologist"), bar(c.still_false_cleared, "seg-clear", "still cleared")), list];
}

function stressTable(rows) {
  const head = el("tr", {}, ...["Pair", "Trap", "Quoted criterion", "Key", NAMES.hybrid, NAMES.raw].map((t) => el("th", { textContent: t })));
  return [el("thead", {}, head), el("tbody", {}, rows.map((r) => el("tr", {},
    el("td", {}, el("code", { textContent: r.pair })), el("td", { textContent: r.category }), el("td", { className: "quote", textContent: r.quote.replace(/\\([<>*])/g, "$1") }),
    el("td", {}, chip(r.oracle)), el("td", { className: r.hybrid === r.oracle ? "" : "miss" }, chip(r.hybrid)), el("td", { className: r.raw === r.oracle ? "" : "miss" }, chip(r.raw)))))];
}

const missed = (r) => r.raw !== r.oracle || r.hybrid !== r.oracle;

function pairsTable(rows, onlyDiff) {
  const shown = onlyDiff ? rows.filter(missed) : rows;
  const head = el("tr", {}, ...["Pair", "Key", NAMES.hybrid, "Rule compiler’s reason (live)", NAMES.raw, "Model's reason (recorded)"].map((t) => el("th", { textContent: t })));
  return [el("thead", {}, head), el("tbody", {}, shown.map((r) => el("tr", {},
    el("td", { className: "id" }, el("a", { href: `https://clinicaltrials.gov/study/${r.cluster}`, target: "_blank", rel: "noreferrer", textContent: r.pair })),
    el("td", {}, chip(r.oracle)),
    el("td", { className: r.hybrid === r.oracle ? "" : "miss" }, chip(r.hybrid)), el("td", { className: "why", textContent: r.hybrid_why }),
    el("td", { className: r.raw === r.oracle ? "" : "miss" }, chip(r.raw)), el("td", { className: "why", textContent: r.raw_reason }))))];
}

function method(data, ms) {
  const lock = data.lock;
  const item = (term, ...desc) => [el("dt", { textContent: term }), el("dd", {}, ...desc)];
  return el("dl", { className: "facts" },
    item("Holdout", `50 recruiting interventional treatment trials, 10 per tumor stratum (prostate and ovarian 5 each), drawn by seed and frozen ${fullMinute(data.holdout.frozen_at)} before any compiler change. Manifest SHA-256 `, el("code", { textContent: lock.holdout_manifest_sha256.slice(0, 16) }), "…"),
    item("Profiles", `3 seeded synthetic profiles per trial (seed “${data.profiles_seed}”), fields sampled independently, so some combinations are not physiological. SHA-256 `, el("code", { textContent: lock.profiles_sha256.slice(0, 16) }), "…"),
    item("Stress pairs", "15 clause-level pairs (boundaries, omissions, negation, cohorts, date arithmetic), labelled before any model call. SHA-256 ", el("code", { textContent: lock.stress_sha256.slice(0, 16) }), "…"),
    item("Answer key", fullDates(data.oracle.method)),
    item("Raw model", `${lock.model.model} via Otari, reasoning_effort “${lock.model.reasoning_effort}”, temperature ${lock.model.temperature}. Prompt SHA-256 `, el("code", { textContent: lock.system_prompt_sha256.slice(0, 16) }), `… ${data.raw.receipts.length} recorded answers, ${data.raw.unparsed} unparseable (counted as an oncologist check). Settled spend $${data.raw.settled_usd.toFixed(4)}.`),
    item("Rule compiler", `Deterministic code, no model calls. criteria-kit compiles each trial's public text once and screens each profile locally, in this tab, in ${ms} ms. A whole-trial answer is “No conflict in checks run” only when every rule it ran cleared and no unchecked line bears on a field on file.`),
    item("Vocabulary", `${VERDICTS.conflict} · ${VERDICTS.unknown} · ${VERDICTS.clear}. This tests matching against recorded rules, not clinical eligibility or outcomes.`));
}

async function main() {
  const started = performance.now();
  const data = await (await fetch("./results/benchmark.json", { cache: "no-store" })).json();
  const rows = scoreRows(data, runHybrid(data.pairs.map((p) => ({ ...p, record: data.records[p.cluster] }))));
  const mainRows = rows.filter((r) => r.kind === "main");
  const stressRows = rows.filter((r) => r.kind === "stress");
  const main = { rates: { raw: rates(mainRows, "raw"), hybrid: rates(mainRows, "hybrid") }, caught: caught(mainRows) };
  const ci = await clusterIntervals(mainRows, ARMS);
  const ms = Math.round(performance.now() - started);
  const right = (arm) => stressRows.filter((r) => r[arm] === r.oracle).length;

  drawFigures(main);
  $("counterweight").replaceChildren(...cost(figures(main.rates.hybrid), mainRows.length));
  $("caught-note").textContent = caughtNote(main);
  $("compare").replaceChildren(...compareTable(main, ci));
  $("compare-meta").textContent = `${ci.clusters} trials · ${mainRows.length} pairs · key: ${count(mainRows, "conflict")} conflict, ${count(mainRows, "unknown")} oncologist check, ${count(mainRows, "clear")} no conflict`;
  $("matrix-raw").replaceChildren(matrix(confusion(mainRows, "raw")));
  $("matrix-hybrid").replaceChildren(matrix(confusion(mainRows, "hybrid")));
  $("caught").replaceChildren(...[caughtBlock(main.caught, mainRows)].flat());
  $("caught-meta").textContent = `${main.caught.denominator} pairs the key calls a conflict`;
  $("stress").replaceChildren(...stressTable(stressRows));
  $("stress-meta").textContent = `${stressRows.length} clause-level pairs · rule compiler ${right("hybrid")}/${stressRows.length} · raw model ${right("raw")}/${stressRows.length}`;
  const a2 = data.compiler;
  $("compiler").replaceChildren(el("div", { className: "a2" },
    el("div", { className: "a2-stat" }, el("strong", { textContent: `${a2.records_with_actionable_rule}/${a2.records}` }), el("span", { textContent: "trials with at least one actionable compiled rule" })),
    el("div", { className: "a2-stat" }, el("strong", { textContent: `${a2.accounted}/${a2.records}` }), el("span", { textContent: "trials with every line accounted for" })),
    el("div", { className: "a2-stat" }, el("strong", { textContent: `${a2.correct}/${a2.rules}` }), el("span", { textContent: `rules correct on a line-by-line audit; ${a2.wrong} wrong in ${a2.records_with_wrong_rules.join(", ")}, fixed after the blind run` }))));
  $("compiler-meta").textContent = `Historical blind run, ${fullMinute(a2.blind_run_at)}`;
  $("compiler-foot").textContent = `One non-clinical reviewer audited this run. ${a2.records_with_actionable_rule}/${a2.records} counts trials with at least one actionable compiler rule. It is not whole-trial accuracy.`;
  const toggle = $("only-diff");
  const drawPairs = () => $("pairs").replaceChildren(...pairsTable(mainRows, toggle.checked));
  toggle.addEventListener("change", drawPairs);
  drawPairs();
  $("pairs-meta").textContent = `${mainRows.length} pairs · ${mainRows.filter(missed).length} where an arm missed the key`;
  $("method-detail").replaceChildren(method(data, ms));
  const recorded = [...new Set([data.raw.recorded_on, a2.blind_run_at.slice(0, 10)])].map(fullDate).join(" and ");
  $("recomputed").replaceChildren(`Rule-compiler verdicts and comparison metrics were recomputed in this browser in ${ms} ms. Raw-model answers, the compiler audit and spend are recorded receipts from `, el("span", { className: "nowrap", textContent: recorded }), "; this page calls no model.");
  $("results").setAttribute("aria-busy", "false");
}

difficultFiles().catch((error) => {
  $("difficult").replaceChildren(el("li", { className: "failed", textContent: `The test files could not be loaded: ${error.message}` }));
});

main().catch((error) => {
  $("recomputed").dataset.state = "failed";
  $("recomputed").textContent = `The page could not load its frozen inputs: ${error.message}`;
  $("results").setAttribute("aria-busy", "false");
});
