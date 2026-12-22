import { checkRuleset } from "../criteria-kit/index.js";
import { CASES } from "./cases.js";
import { MANUAL, extractFacts, extractReportFromText, kindOf, manualDraft, manualOption, manualText, profileFrom, readPdf, sourceLocation } from "./intake.js";
import { SAMPLES } from "./samples.js";
import { dossierView, factView, humanDates, humanDay, identifierNote, intakeStop, pagesNote } from "./dossier-text.js";
import { SECTION, SUPPORT, checksRun, leadOf, present, quoted, retestNote, rowReason, screenOffers, summarize, supersededNote } from "./screening.js";

const PLANNER = "TRIALMATCH_ORIGIN";
const SVG = "http://www.w3.org/2000/svg";
const $ = (id) => document.getElementById(id);
const SITE_STATUS = { paused: "Paused at this site", closed: "Closed at this site", expired: "Site records expired" };
const SITE_SHORT = { paused: "Paused", closed: "Closed", expired: "Records expired" };
const PILL = { conflict: "Documented conflict", borderline: "Borderline lab", unknown: "Needs oncologist check", clear: "No conflict in checks run", pending: "Not screened" };
const TONE = { conflict: "conflict", borderline: "review", unknown: "review", clear: "clear", pending: "none" };
const GROUPS = [["discuss", "Discuss with oncologist"], ["conflict", "Ruled out"], ["notOpen", "Not open at site"], ["pending", "Not screened"]];
const OUTCOME = { conflict: "Conflict", borderline: "Borderline", clear: "No conflict", unknown: "Oncologist" };
const SECTION_NOUN = { [SECTION.inclusion]: "Inclusion criterion", [SECTION.exclusion]: "Exclusion criterion" };
const SUPPORTS = new Set([...Object.values(SUPPORT), "rule"]);
const PASTED = "Pasted report";
const FIELDS = {
  age: ["Age", "65", "Whole years"],
  ecog: ["ECOG", "1", "0 to 4"],
  crcl: ["CrCl", "54 mL/min (Cockcroft-Gault)", "Value with units, and the method if the report names one"],
  creatinine: ["Creatinine", "0.92 mg/dL (0.6-1.1)", "Value with units, and the reference range if the report gives one"],
  hemoglobin: ["Hemoglobin", "11.8 g/dL", "Value with units"],
  anc: ["ANC", "3.4 K/uL", "Value with units"],
  platelets: ["Platelets", "212 K/uL", "Value with units"],
  bilirubin: ["Bilirubin", "0.6 mg/dL (0.2-1.2)", "Value with units, and the reference range if the report gives one"],
  gene: ["Gene result", "EGFR L858R", "Gene and result, such as “KRAS not detected”"],
  therapy: ["Prior therapy", "osimertinib or progressed on osimertinib", "Drug name, or “progressed on osimertinib” if it stopped working"],
  specimen: ["Specimen", "tissue", "tissue or plasma"],
  diagnosis: ["Diagnosis", "NSCLC", "Tumor type"],
  egfr_rate: ["eGFR", "68 mL/min/1.73 m² (CKD-EPI 2021)", "Value with units, and the method if the report names one"],
  weight: ["Weight", "68 kg", "Value with units"],
  sex: ["Sex", "female", "female or male"],
};
const state = { caseId: null, title: "", imported: null, offers: [], rulesets: new Map(), receipt: null, intake: null, pasted: false, confirmed: new Map(), applied: null, selected: null, allFacts: false, checksOpen: false, unreadOpen: false, problem: null, entry: null };
window.vault = { state, ready: true, intakeResults: [], rendered: { view: "drop", caseId: null, verdicts: {}, lead: "", next: null, selected: null } };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

const icon = (d, box = 16) => svg("svg", { class: "i", viewBox: `0 0 ${box} ${box}`, "aria-hidden": "true" }, svg("path", { d }));
const chevron = () => icon("M6 3.5 10.5 8 6 12.5");
const tick = () => svg("svg", { viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "aria-hidden": "true" }, svg("path", { d: "M2 6.5l2.8 2.8L10 3.5" }));

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const caption = (sub) => sub.split(" · ").filter((part) => !SUPPORTS.has(part)).map((part) => SECTION_NOUN[part] ?? humanDates(part)).join(", ");
const nameOf = (offer) => offer.short.split(" · ")[0];
const aboutOf = (offer) => offer.short.split(" · ").slice(1).join(", ");
const cohortOf = (offer) => offer.cohort.label.replaceAll(" · ", ", ");
const currentCase = () => (state.caseId === "imported" ? state.imported : CASES[state.caseId] ?? null);
const phone = () => matchMedia("(max-width: 760px)").matches;
const today = () => new Date().toISOString().slice(0, 10);

// WHY: the control that opened a view is hidden or redrawn with it, so focus moves to the new view's heading instead of falling back to the page.
const HEADING = { chart: () => $("work-title"), drop: () => $("start-title"), paste: () => $("paste-text"), review: () => $("intake-result").querySelector(".review-title") };

function show(view, step) {
  document.body.dataset.view = view;
  $("start").hidden = view !== "start";
  $("work").hidden = view !== "chart";
  if (step) $("start").dataset.step = step;
  if (view === "chart") $("work").dataset.pane = "list";
  for (const scroller of document.querySelectorAll("[data-scroll]")) scroller.scrollTop = 0;
  window.vault.rendered.view = view === "start" ? $("start").dataset.step : view;
  HEADING[window.vault.rendered.view]()?.focus({ preventScroll: true });
}

function reveal(scroller, node) {
  const frame = scroller.getBoundingClientRect();
  const box = node.getBoundingClientRect();
  const head = scroller.querySelector(".group-head")?.offsetHeight ?? 0;
  if (box.top < frame.top + head) scroller.scrollTop -= frame.top + head - box.top;
  else if (box.bottom > frame.bottom) scroller.scrollTop += box.bottom - frame.bottom;
}

function usedFact(entry) {
  const f = entry?.finding;
  if (!f) return null;
  if (f.kind === "lab") return f.analyte;
  if (f.kind === "variant") return f.found.length ? f.gene.toLowerCase() : "panel";
  if (f.kind === "therapy" || f.kind === "progression") return "therapy";
  return null;
}

function renderFacts(profile, selected) {
  const imported = state.caseId === "imported";
  const facts = factView(profile, { all: imported });
  const verdict = selected?.run?.verdict;
  const used = verdict && verdict !== "clear" ? usedFact(leadOf(selected.run)) : null;
  const limit = phone() ? 4 : 7;
  const noted = (f) => f.key === "panel" && Boolean(f.detail);
  const shown = state.allFacts ? facts : facts.filter((f, i) => i < limit || noted(f));
  const items = shown.map((f) => {
    const value = el("b", {}, f.value, f.unit ? el("small", { textContent: ` ${f.unit}` }) : null);
    value.dataset.clinicalValue = "";
    const by = f.source === MANUAL ? MANUAL : null;
    const detail = f.detail ? [humanDates(f.detail), by?.toLowerCase()].filter(Boolean).join(", ") : by;
    return el("li", { className: `fact k-${f.key}${f.key === used ? ` used t-${TONE[verdict]}` : ""}${noted(f) ? " has-note" : ""}`, title: `Source: ${f.source}` },
      el("span", { className: "lab", textContent: f.label }), value, detail ? el("em", { textContent: detail }) : null);
  });
  const controls = [];
  if (facts.length > shown.length || state.allFacts && facts.length > limit) {
    const more = el("button", { className: "link", id: "facts-more", type: "button", textContent: state.allFacts ? "Show fewer" : `Show all ${facts.length}`, ariaExpanded: String(state.allFacts) });
    more.onclick = () => { state.allFacts = !state.allFacts; renderFacts(profile, selected); };
    controls.push(more);
  }
  if (imported) {
    const edit = el("button", { className: "link", id: "edit-values", type: "button", textContent: "Edit values" });
    edit.onclick = () => { renderIntake(); show("start", "review"); };
    controls.push(edit);
  }
  $("facts").replaceChildren(...items, controls.length ? el("li", { className: "fact-controls" }, controls) : "");
  $("work-count").textContent = imported ? profile.summary : plural(facts.length, "value");
}

function rowView(entry, group, twins) {
  const { offer, run } = entry;
  const verdict = run?.verdict ?? "pending";
  const tone = group === "notOpen" ? "none" : TONE[verdict];
  const where = twins.has(`${offer.nct}|${offer.center.name}`) ? `${offer.center.name}, ${offer.cohort.label.split(" · ")[0]}` : offer.center.name;
  const row = el("button", { className: "row", type: "button" },
    el("i", { className: `dot t-${tone}`, ariaHidden: "true" }),
    el("span", { className: "row-in" },
      el("span", { className: "name", textContent: nameOf(offer) }),
      el("span", { className: "meta" }, el("span", { className: "center", textContent: where }), el("span", { className: `why t-${tone}`, textContent: group === "notOpen" ? SITE_SHORT[offer.cohort.status] : rowReason(run) })),
      offer.superseded ? el("span", { className: "superseded", textContent: "Superseded cohort" }) : null));
  row.dataset.offer = offer.offer_id;
  row.dataset.verdict = verdict;
  row.setAttribute("aria-current", String(offer.offer_id === state.selected));
  return row;
}

function listView(s) {
  if (!s.total) return [el("p", { className: "list-empty", id: "list-empty", textContent: s.lead })];
  const seen = new Map();
  for (const { offer } of s.ordered) seen.set(`${offer.nct}|${offer.center.name}`, (seen.get(`${offer.nct}|${offer.center.name}`) ?? 0) + 1);
  const twins = new Set([...seen].filter(([, n]) => n > 1).map(([key]) => key));
  const nodes = s.superseded ? [el("p", { className: "sum-superseded", id: "sum-superseded", textContent: s.superseded })] : [];
  for (const [key, label] of GROUPS) {
    const rows = s.groups[key];
    if (key === "pending" && !rows.length) continue;
    const head = el("h2", { className: "group-head" }, label, el("b", { textContent: rows.length }));
    head.dataset.group = key;
    nodes.push(head, ...rows.map((entry) => rowView(entry, key, twins)));
  }
  return nodes;
}

function pill(tone, label) {
  return el("span", { className: `pill t-${tone}` }, el("i", { ariaHidden: "true" }), label);
}

function side(label, part, tone) {
  const big = part.big !== undefined
    ? el("div", { className: `num${part.big.length > 6 ? " long" : ""}` }, el("span", { textContent: part.big }), part.unit ? el("small", { textContent: ` ${part.unit}` }) : null)
    : el("div", { className: "num text", textContent: part.text });
  big.dataset.clinicalValue = "";
  return el("div", { className: `side${tone ? ` t-${tone}` : ""}` }, el("span", { className: "lab", textContent: label }), big, el("span", { className: "sub", textContent: caption(part.sub) }));
}

function rangeView(ruler, tone) {
  const at = (v) => `${((Math.min(Math.max(v, ruler.min), ruler.max) - ruler.min) / (ruler.max - ruler.min)) * 100}%`;
  const low = !ruler.operator.startsWith(">");
  const place = (node, left, right) => {
    node.style.setProperty("left", left);
    if (right !== undefined) node.style.setProperty("right", right);
    return node;
  };
  const band = place(el("div", { className: `band${low ? " low" : ""}` }, el("span", { textContent: "Accepted" })), low ? "0%" : at(ruler.threshold), low ? `calc(100% - ${at(ruler.threshold)})` : "0%");
  const figure = el("figure", { className: "range" },
    el("div", { className: "range-plot" }, band, el("div", { className: "axis" }), place(el("div", { className: "limit" }), at(ruler.threshold)),
      place(el("div", { className: `value t-${tone}` }, el("b", { textContent: ruler.value })), at(ruler.value))),
    el("div", { className: "range-ticks" }, ...ruler.ticks.map(([v, label], i) => place(el("span", { className: i === 0 ? "first" : i === ruler.ticks.length - 1 ? "last" : "", textContent: label }), at(v)))));
  figure.setAttribute("role", "img");
  figure.setAttribute("aria-label", `${ruler.caption}: report value ${ruler.value}, protocol accepts ${low ? "up to" : "from"} ${ruler.threshold}`);
  return figure;
}

function boxesView(ruler, tone) {
  const figure = el("figure", { className: "boxes" },
    el("div", { className: "box-row" }, ...ruler.boxes.map((b) => el("span", { className: `box${b === ruler.value ? ` mine t-${tone}` : ""}${ruler.need.includes(b) ? " need" : ""}`, textContent: b }))),
    el("figcaption", { textContent: `${ruler.caption}. Filled is the report, outlined is what the protocol accepts.` }));
  figure.setAttribute("role", "img");
  figure.setAttribute("aria-label", `${ruler.caption}: report ${ruler.value ?? "not on file"}, protocol accepts ${ruler.need.join(", ")}`);
  return figure;
}

function clauseView(entry, run) {
  const quote = el("blockquote", { textContent: quoted(entry.text) });
  quote.dataset.protocolQuote = "";
  return el("figure", { className: "clause" }, quote,
    el("figcaption", {}, el("span", { textContent: SECTION_NOUN[SECTION[entry.section]] ?? SECTION[entry.section] ?? "Eligibility criteria" }), el("span", { textContent: `ClinicalTrials.gov record, ${humanDay(run.version_date)}` })));
}

function checksView(run) {
  // WHY: a borderline verdict means every conflict is a lab value near its limit, so its row carries the pill's word, not "Conflict".
  const near = run.verdict === "borderline";
  const checks = [...run.conflicts.map((c) => (near ? { ...c, outcome: "borderline" } : c)), ...run.unknowns, ...run.clears];
  const n = checksRun(run);
  const unchecked = el("ul", { className: "unchecked" }, ...run.unchecked.map((u) => el("li", { textContent: quoted(u.text) })));
  unchecked.dataset.protocolQuote = "";
  const details = el("details", { className: "checks", open: state.checksOpen },
    el("summary", {}, chevron(), el("b", { className: n === 1 ? "thin" : "", textContent: `${plural(n, "check")} run` }), el("span", { className: "muted", textContent: `${plural(run.unchecked.length, "clause")} to read with the oncologist` })),
    el("ul", { className: "checked" }, ...checks.map((c) => {
      const q = el("q", { textContent: quoted(c.text) });
      q.dataset.protocolQuote = "";
      return el("li", { className: `o-${c.outcome}` }, el("b", { textContent: OUTCOME[c.outcome] }), el("span", {}, c.why, q));
    })),
    run.unchecked.length ? el("h3", { className: "lab", textContent: "Not checked, read these with the oncologist" }) : null,
    run.unchecked.length ? unchecked : null);
  details.addEventListener("toggle", () => { state.checksOpen = details.open; });
  return details;
}

function nextAfter(s, offerId) {
  const walk = s.groups.discuss.filter((r) => !r.offer.superseded);
  const at = walk.findIndex((r) => r.offer.offer_id === offerId);
  return at === -1 ? walk[0] ?? null : walk[at + 1] ?? null;
}

function findingView({ offer, run }, s) {
  const verdict = run?.verdict ?? "pending";
  const tone = TONE[verdict];
  const open = offer.cohort.status === "open";
  const box = el("article", { id: "finding", className: "finding" });
  box.dataset.verdict = verdict;
  box.dataset.offer = offer.offer_id;
  const back = el("button", { className: "back", id: "back", type: "button" }, chevron(), `All ${plural(s.total, "cohort")}`);
  back.onclick = () => pane("list");
  box.append(back,
    el("div", { className: "d-top" }, open ? pill(tone, PILL[verdict]) : pill("none", SITE_STATUS[offer.cohort.status]), el("span", { className: "nct", textContent: offer.nct })),
    el("h2", { className: "d-title", textContent: nameOf(offer), tabIndex: -1 }),
    aboutOf(offer) ? el("p", { className: "d-sub", textContent: aboutOf(offer) }) : null,
    el("p", { className: "d-site" }, el("span", { textContent: offer.center.name }), el("span", { textContent: cohortOf(offer) }), open || !run ? null : el("span", { className: `t-${tone}`, textContent: PILL[verdict] })));
  if (offer.superseded) box.append(el("p", { className: "f-note v-superseded", role: "note", textContent: supersededNote(offer) }));
  if (!run) {
    box.append(el("p", { className: "note", textContent: "The eligibility rules for this study were not on file, so nothing was checked." }));
    return box;
  }
  const lead = leadOf(run);
  if (verdict === "clear") {
    box.append(el("div", { className: "verdict-text t-clear" }, el("div", { className: "num text", textContent: `No conflict in the ${plural(checksRun(run), "check")} run` }), el("span", { className: "sub", textContent: `${plural(run.unchecked.length, "clause")} could not be checked from the report.` })));
  } else if (!lead) {
    box.append(el("p", { className: "note", textContent: "No supported checks for this record. Every clause is listed for the oncologist." }));
  } else if (lead.outcome === "unchecked") {
    box.append(el("p", { className: "note", textContent: lead.why }));
  } else if (lead.finding?.kind === "review") {
    box.append(el("p", { className: `review-lab t-${tone}`, textContent: "Criterion to read with the oncologist" }), clauseView(lead, run),
      el("p", { className: "note", textContent: lead.why }));
  } else {
    const view = present(lead);
    box.append(el("div", { className: "pair" }, side("Report", view.report, tone), side("Protocol", view.protocol)));
    if (view.ruler) box.append(view.ruler.kind === "scale" ? rangeView(view.ruler, tone) : boxesView(view.ruler, tone));
    const note = verdict === "borderline" ? retestNote(run) : lead.finding?.kind === "lab" || lead.outcome !== "conflict" ? lead.why : null;
    if (note) box.append(el("p", { className: "note", textContent: note }));
    if (run.conflicts.length > 1) box.append(el("p", { className: "note more", textContent: `${plural(run.conflicts.length - 1, "more conflict")} listed under the checks below.` }));
    box.append(clauseView(lead, run));
  }
  box.append(checksView(run));
  const next = nextAfter(s, offer.offer_id);
  if (next) {
    const link = el("button", { className: "next", id: "next", type: "button" }, `Next: ${nameOf(next.offer)} at ${next.offer.center.name}`, chevron());
    link.onclick = () => {
      select(next.offer.offer_id);
      focusFinding();
    };
    box.append(link);
  }
  return box;
}

let last = null;
let listTop = 0;

// WHY: opening a cohort hides its row on a phone, and Next redraws the article that held the link, so focus moves to the new heading instead of falling back to the page.
const focusFinding = () => $("finding").querySelector(".d-title").focus({ preventScroll: true });

function pane(to) {
  const work = $("work");
  if (to === "detail" && work.dataset.pane === "list") listTop = work.scrollTop;
  work.dataset.pane = to;
  if (!phone()) return;
  work.scrollTop = to === "detail" ? $("split").offsetTop : listTop;
  if (to === "list") $("cohorts").querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
}

function renderSelection({ swap = false, scroll = true } = {}) {
  const selected = last.runs.find((r) => r.offer.offer_id === state.selected) ?? null;
  renderFacts(last.profile, selected);
  const view = selected ? findingView(selected, last.s) : el("article", { id: "finding", className: "finding empty" });
  if (swap) view.classList.add("swap");
  $("finding").replaceWith(view);
  for (const row of $("cohorts").querySelectorAll(".row")) row.setAttribute("aria-current", String(row.dataset.offer === state.selected));
  $("detail").scrollTop = 0;
  const current = $("cohorts").querySelector('[aria-current="true"]');
  if (scroll && current && !phone()) reveal($("cohorts"), current);
  window.vault.rendered.selected = state.selected;
}

function clearChart() {
  $("work-title").textContent = "";
  $("work-count").textContent = "";
  $("export-note").textContent = "";
  $("facts").replaceChildren();
  $("cohorts").replaceChildren();
  $("finding").replaceWith(el("article", { id: "finding", className: "finding empty" }));
}

function render(runs = screenOffers(state.offers, state.rulesets, currentCase())) {
  const profile = currentCase();
  const outside = profile?.tumor && profile.tumor.site !== "lung" && runs.length && runs.every(({ run }) =>
    run?.tumor?.outcome === "conflict" && run.tumor.finding.required.every((target) => target.site === "lung"));
  const canExport = runs.length > 0;
  if (outside) runs = [];
  const s = summarize(runs);
  if (outside) s.lead = "TrialMatch covers lung cancer only.";
  $("split").classList.toggle("outside", Boolean(outside));
  const first = s.groups.discuss.includes(s.hero) ? s.hero : s.groups.discuss[0] ?? s.hero;
  if (!runs.some((r) => r.offer.offer_id === state.selected)) state.selected = first?.offer.offer_id ?? null;
  last = { runs, s, profile };
  window.vault.rendered = { view: window.vault.rendered.view, caseId: state.caseId, verdicts: Object.fromEntries(runs.map(({ offer, run }) => [offer.offer_id, run?.verdict ?? "pending"])), lead: s.lead, next: s.next?.offer.offer_id ?? null, selected: state.selected };
  if (!profile) return clearChart();
  const focused = document.activeElement?.closest?.(".row")?.dataset.offer;
  $("work-title").textContent = state.title;
  $("cohorts").replaceChildren(...listView(s));
  $("receipt").textContent = state.receipt?.label ?? "";
  $("receipt").hidden = !state.receipt || !s.total;
  $("export").disabled = !canExport;
  renderSelection();
  if (focused) [...$("cohorts").querySelectorAll(".row")].find((row) => row.dataset.offer === focused)?.focus({ preventScroll: true });
}

function select(offerId, { open = true, scroll = true } = {}) {
  if (!last?.runs.some((r) => r.offer.offer_id === offerId)) return;
  state.selected = offerId;
  if (!last.profile) return;
  renderSelection({ swap: true, scroll });
  if (open) pane("detail");
}

// WHY: a chart being replaced stays restorable until another one has screened, so neither a stray Replace nor an unreadable file loses values entered by hand.
const CHART = ["caseId", "title", "imported", "intake", "pasted", "confirmed", "applied", "selected", "unreadOpen"];
let replaced = null;

function keepReplaced(chart) {
  replaced = chart;
  $("resume").hidden = !chart;
}

function resumeChart() {
  Object.assign(state, replaced);
  keepReplaced(null);
  render();
  show("chart");
}

function openCase(caseId, title, runs) {
  keepReplaced(null);
  if (state.caseId !== caseId) state.selected = null;
  state.caseId = caseId;
  state.title = title;
  state.allFacts = false;
  state.checksOpen = false;
  $("export-note").textContent = "";
  render(runs);
  show("chart");
}

function beginIntake(pasted) {
  if (state.caseId) keepReplaced(Object.fromEntries(CHART.map((key) => [key, state[key]])));
  state.caseId = null;
  state.imported = null;
  state.pasted = pasted;
  state.confirmed = new Map();
  state.applied = null;
  state.unreadOpen = false;
  state.problem = null;
  state.entry = null;
  render();
}

function closeCase() {
  beginIntake(false);
  state.intake = null;
  $("paste-text").value = "";
  showPasteEmpty(null);
  $("intake-result").replaceChildren();
  show("start", "drop");
}

const OFFER_KEYS = ["n", "offer_id", "center", "nct", "short", "title", "cohort", "registry_version", "requestable", "superseded"];
const STATUSES = ["open", "paused", "closed", "expired"];
const validCohortNow = (c) => c === null || (STATUSES.includes(c?.status) && Number.isInteger(c.slots_open) && typeof c.first_visit === "string");
const validSuperseded = (s) => s === undefined || (typeof s?.offered === "string" && typeof s.published === "string" && validCohortNow(s.cohort));
function validOffer(o) {
  if (!o || typeof o !== "object") return false;
  if (Object.keys(o).some((k) => !OFFER_KEYS.includes(k))) return false;
  if (!Number.isInteger(o.n) || o.n < 1 || o.n > 999) return false;
  if (!/^NCT\d{8}$/.test(o.nct) || typeof o.offer_id !== "string" || typeof o.short !== "string") return false;
  if (!validSuperseded(o.superseded)) return false;
  const c = o.cohort;
  return c && STATUSES.includes(c.status) && Number.isInteger(c.slots_open) && typeof c.label === "string" && typeof o.center?.name === "string";
}

function receivePublic(data) {
  const rejected = [];
  for (const ruleset of data.rulesets ?? []) {
    try {
      state.rulesets.set(ruleset.nct, checkRuleset(structuredClone(ruleset)));
    } catch (error) {
      rejected.push(`${ruleset?.nct ?? "?"}: ${error.message}`);
    }
  }
  if (Array.isArray(data.offers)) state.offers = data.offers.filter(validOffer).map((o) => structuredClone(o));
  if (data.receipt && typeof data.receipt.label === "string") state.receipt = { label: data.receipt.label.slice(0, 200), availability: typeof data.receipt.availability === "string" ? data.receipt.availability.slice(0, 200) : null };
  window.vault.rejected = rejected;
  render();
}

window.addEventListener("message", (event) => {
  if (event.source !== window.parent || event.origin !== PLANNER) return;
  const data = event.data;
  if (data?.type === "trialmatch-public/v1") receivePublic(data);
  else if (data?.type === "select" && typeof (data.offerId ?? data.offer_id) === "string") select(data.offerId ?? data.offer_id);
  else if (data?.type === "sample" && Object.hasOwn(SAMPLES, data.name)) readSample(data.name);
});

let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  globalThis.pdfjsWorker = await import("../vendor/pdf.worker.mjs");
  pdfjs = await import("../vendor/pdf.mjs");
  return pdfjs;
}

const dropTitle = [...$("drop-title").childNodes];
let reading = false;

function busy(on) {
  reading = on;
  $("start").setAttribute("aria-busy", String(on));
  $("drop-title").replaceChildren(...(on ? ["Reading the report…"] : dropTitle));
  for (const button of $("start").querySelectorAll("button")) button.disabled = on;
}

function stopIntake(name, status, message, pages) {
  const paste = el("button", { className: "btn", type: "button", textContent: "Paste report text" });
  paste.dataset.paste = "";
  state.intake = { name, status };
  $("intake-result").replaceChildren(el("p", { className: "intake-stop", role: "alert", textContent: message }), pagesWarning(pages), paste);
  window.vault.intakeResults.push({ name, status, candidates: 0, pages });
  show("start", "drop");
}

const canReview = (found) => found.candidates.length || found.ambiguities.length || found.unreadClinical.length;

async function intake(name, bytes, { fixture = false } = {}) {
  if (reading) return;
  beginIntake(false);
  $("intake-result").replaceChildren();
  show("start", "drop");
  busy(true);
  let read;
  try {
    read = await readPdf(bytes, await loadPdfjs());
  } catch (error) {
    console.error(error);
    read = { ok: false, kind: "unreadable", reason: "The PDF reader could not start in this browser. Paste the report text instead." };
  } finally {
    busy(false);
  }
  const pages = read.ok ? { read: read.pages.length, total: read.pagesTotal } : null;
  const stop = !read.ok ? read.kind : read.textItems ? null : "no-text";
  if (stop) return stopIntake(name, stop, intakeStop(stop, read.reason, pages), pages);
  const found = extractFacts(read.pages, name, read.pagesTotal, { asOf: today() });
  if (!canReview(found)) return stopIntake(name, "text", `No report values were found in ${name}. If it is the right file, paste the report text instead.`, pages);
  state.intake = { name, fixture, status: "text", ...found };
  state.unreadOpen = found.unreadClinical.length > 0;
  window.vault.intakeResults.push({ name, status: "text", candidates: found.candidates.length, ambiguities: found.ambiguities.length, pages });
  renderIntake(true);
  show("start", "review");
}

function readPasted() {
  const text = $("paste-text");
  if (!text.value.trim()) return text.focus();
  const name = PASTED;
  const found = extractReportFromText(text.value, name, { asOf: today() });
  beginIntake(true);
  state.confirmed = new Map();
  state.applied = null;
  state.intake = { name, fixture: false, status: "text", ...found };
  state.unreadOpen = found.unreadClinical.length > 0;
  window.vault.intakeResults.push({ name, status: "text", candidates: found.candidates.length, ambiguities: found.ambiguities.length, pages: found.pages });
  const empty = !canReview(found);
  showPasteEmpty(empty ? found : null);
  if (empty) return text.focus();
  renderIntake(true);
  show("start", "review");
}

function unreadView({ unread, unreadClinical }, open) {
  const clinical = new Set(unreadClinical);
  const first = unread.filter((line) => clinical.has(line));
  const rest = unread.filter((line) => !clinical.has(line));
  const list = (lines) => el("ul", {}, ...lines.map((text, i) => {
    if (!clinical.has(text)) return el("li", { textContent: text });
    const draft = manualDraft(text);
    const quote = el("span", { textContent: text });
    if (!draft) return el("li", {}, quote, el("div", { className: "s", textContent: "Not auto-screened — discuss with oncologist" }));
    const add = el("button", { className: "btn quiet", type: "button", textContent: "Add", ariaLabel: `Add from “${text}”` });
    add.dataset.key = `unread:${i}`;
    add.onclick = () => openEntry({ adding: true, from: add.dataset.key, quote: text, ...draft });
    return el("li", {}, quote, add);
  }));
  const total = `${plural(unread.length, "line")} not read as ${unread.length === 1 ? "a value" : "values"}`;
  const details = el("details", { className: "unread", open },
    el("summary", {}, chevron(), first.length ? `${total} · ${first.length} ${first.length === 1 ? "looks like a clinical value" : "look like clinical values"}` : total),
    first.length ? el("p", { className: "s", textContent: `Check ${first.length === 1 ? "this line" : `these ${first.length} lines`} first. Screening does not automatically evaluate ${first.length === 1 ? "it" : "them"}.` }) : el("p", { className: "s", textContent: "Nothing on these lines is used in the screening." }),
    first.length ? list(first) : null,
    first.length && rest.length ? el("p", { className: "s", textContent: "Other lines" }) : null,
    rest.length ? list(rest) : null);
  if (first.length) details.dataset.clinical = first.length;
  details.addEventListener("toggle", () => { state.unreadOpen = details.open; });
  return details;
}

function showPasteEmpty(found) {
  $("paste-empty").hidden = !found;
  $("paste-unread").replaceChildren(found?.unread.length ? unreadView(found, found.unreadClinical.length > 0) : "");
}

const readSample = (name) => intake(name, Uint8Array.from(atob(SAMPLES[name]), (c) => c.charCodeAt(0)), { fixture: true });
async function readFile(file) {
  if (reading) return;
  if (file.type === "text/plain" || /\.txt$/i.test(file.name)) {
    beginIntake(false);
    return stopIntake(file.name, "not-pdf", "Upload a PDF, or paste plain text directly into the box.", null);
  }
  return intake(file.name, new Uint8Array(await file.arrayBuffer()));
}

function pagesWarning(pages) {
  const note = pages && pagesNote(pages);
  return note ? el("p", { className: "intake-warn", role: "alert", textContent: note }) : "";
}

const sameChoices = (a, b) => a.size === b.size && [...a].every(([id, option]) => b.get(id) === option);
const choicesPending = () => state.applied !== null && !sameChoices(state.applied, state.confirmed);

const SCREEN_PROBLEM = "These values could not be screened, so nothing was changed. Un-confirm any value that looks misread (a date should read like 2027-01-08), then screen again.";

// WHY: the report and its confirmed choices replace the chart only once they have screened, so a failed screening never leaves a chart that belongs to other values.
function applyConfirmed() {
  const x = state.intake;
  const n = state.confirmed.size;
  const pages = pagesNote(x.pages) ? ` · first ${x.pages.read} of ${x.pages.total} pages read` : "";
  let profile, runs;
  try {
    profile = { ...profileFrom(x, state.confirmed, { asOf: today() }), id: "imported", label: "Imported report", summary: `${plural(n, "confirmed value")}${pages}`, source: x.name, fixture: x.fixture, pasted: state.pasted, pages: x.pages };
    runs = screenOffers(state.offers, state.rulesets, profile);
  } catch (error) {
    console.warn(error);
    state.problem = error instanceof RangeError ? error.message : SCREEN_PROBLEM;
    renderIntake();
    $("intake-result").querySelector(".intake-problem").focus({ preventScroll: true });
    return;
  }
  state.problem = null;
  state.imported = profile;
  state.applied = new Map(state.confirmed);
  openCase("imported", x.name, runs);
}

const enterable = (option) => Object.hasOwn(FIELDS, kindOf(option));

// WHY: a correction keeps the date of the report line it replaces, but only when every reading of that value carries the same date.
function readingDate(options, kind) {
  const dates = new Set(options.map((o) => o.facts?.[kind]?.date ?? null));
  return dates.size === 1 ? [...dates][0] : null;
}

const focusKeyed = (key) => [...$("intake-result").querySelectorAll("[data-key]")].find((node) => node.dataset.key === key)?.focus({ preventScroll: true });
const showEntry = () => $("intake-result").querySelector(".entry").scrollIntoView({ block: "nearest" });

function openEntry(entry) {
  if (!settleEntry()) return;
  state.entry = { problem: null, original: entry.text, ...entry };
  renderIntake();
  focusKeyed(entry.adding ? "kind" : "entry");
  showEntry();
}

function closeEntry(focus = state.entry.from ?? (state.entry.adding ? "add" : `edit:${state.entry.key}`)) {
  state.entry = null;
  renderIntake();
  focusKeyed(focus);
}

function entryProblem(problem) {
  state.entry = { ...state.entry, problem };
  renderIntake();
  focusKeyed("entry");
  showEntry();
  return false;
}

const UNREAD_ENTRY = {
  therapy: "TrialMatch does not know that drug. It checks EGFR and KRAS G12C inhibitors, PD-1 and PD-L1 antibodies, carboplatin and cisplatin.",
};

function saveEntry() {
  const entry = state.entry;
  const text = entry.text.trim();
  if (!entry.adding && text && text === entry.original) {
    closeEntry();
    return true;
  }
  const option = text ? manualOption(entry.kind, entry.date ? { value: text, date: entry.date } : text) : null;
  if (!option) return entryProblem((/^[a-z]+$/i.test(text) && UNREAD_ENTRY[entry.kind]) || `TrialMatch could not read that. Try ${FIELDS[entry.kind][1]}.`);
  const key = entry.replaces ?? option.id;
  const next = new Map(state.confirmed);
  if (entry.added) next.delete(entry.added);
  next.set(key, option);
  try {
    profileFrom(state.intake, next, { asOf: today() });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return entryProblem(error.message);
  }
  state.confirmed = next;
  state.problem = null;
  closeEntry(entry.adding ? "add" : `edit:${key}`);
  return true;
}

// WHY: a value typed but not yet saved must not be left out of the screening without a word.
function settleEntry() {
  if (!state.entry) return true;
  if (state.entry.text.trim() && state.entry.text.trim() !== state.entry.original) {
    if (state.entry.kind === "gene") return entryProblem("Save this gene result or cancel the edit before continuing.");
    return saveEntry();
  }
  state.entry = null;
  return true;
}

function entryRow(keyed) {
  const entry = state.entry;
  const [label, example, hint] = FIELDS[entry.kind];
  const input = keyed(el("input", { id: "entry-text", type: "text", value: entry.text, placeholder: `e.g. ${example}`, autocomplete: "off", spellcheck: false }), "entry");
  input.setAttribute("aria-describedby", "entry-hint");
  input.oninput = () => { entry.text = input.value; };
  let name = el("label", { className: "entry-name", htmlFor: "entry-text", textContent: label });
  if (entry.adding) {
    name = keyed(el("select", { id: "entry-kind", ariaLabel: "Value to add" },
      ...Object.entries(FIELDS).map(([kind, [title]]) => el("option", { value: kind, textContent: title, selected: kind === entry.kind }))), "kind");
    name.onchange = () => {
      state.entry = { ...entry, kind: name.value, problem: null };
      renderIntake();
    };
    input.ariaLabel = label;
  }
  const cancel = keyed(el("button", { className: "link", type: "button", textContent: "Cancel" }), "entry-cancel");
  cancel.onclick = () => closeEntry();
  const save = keyed(el("button", { className: "btn", type: "button", textContent: entry.adding ? "Add" : "Save" }), "entry-save");
  save.onclick = saveEntry;
  // WHY: saving moves focus to the row's Edit button, and an Enter left to run would press it and open the entry again.
  input.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    saveEntry();
  };
  // WHY: the sealed frame's sandbox blocks form submission, so this is a group with a button, not a <form>.
  const group = el("div", { className: "entry-form", role: "group", ariaLabel: entry.adding ? "Add a value" : `Edit ${label}` }, name, input,
    el("div", { className: "s", id: "entry-hint" }, entry.quote ?? hint),
    entry.problem ? el("p", { className: "entry-problem", role: "alert", textContent: entry.problem }) : null,
    el("span", { className: "acts" }, cancel, save));
  group.onkeydown = (event) => { if (event.key === "Escape") closeEntry(); };
  return el("li", { className: "entry" }, group);
}

const sourced = (src) => `${sourceLocation(src)} · “${src.text}”`;

function reportQuote(options, sources) {
  if (!options.some((o) => o.detected)) return el("span", { className: "s", textContent: sources.map(sourced).join("  ·  ") });
  const lines = new Set(sources);
  for (const { context } of options) {
    for (const line of Object.values(context ?? {})) if (line) lines.add(line);
  }
  const nearby = [...lines].filter((line) => !sources.includes(line)).sort((a, b) => a.page - b.page || a.line - b.line);
  return el("span", { className: "gene-quote" },
    ...sources.map((line) => el("span", { className: "s", textContent: sourced(line) })),
    nearby.length ? el("strong", { textContent: "Context from nearby lines:" }) : null,
    ...nearby.map((line) => el("span", { className: "neighbor", textContent: sourced(line) })));
}

function renderIntake(fresh = false) {
  const x = state.intake;
  const held = fresh ? null : document.activeElement?.dataset?.key;
  const keyed = (node, key) => { node.dataset.key = key; return node; };
  const set = (id, value) => {
    if (value === undefined || state.confirmed.get(id) === value) state.confirmed.delete(id);
    else state.confirmed.set(id, value);
    state.problem = null;
    renderIntake();
  };
  const hand = (option) => el("span", { className: "hand", textContent: option.source.text });
  const link = (text, key, label, act) => {
    const button = keyed(el("button", { className: "link", type: "button", textContent: text, ariaLabel: label }), key);
    button.onclick = act;
    return button;
  };
  const edit = (key, shown, entry) => link("Edit", `edit:${key}`, `Edit ${shown.display}`, () => openEntry({ key, kind: kindOf(shown), text: manualText(shown), ...entry }));
  const editing = (key) => state.entry && !state.entry.adding && state.entry.key === key;
  const rows = x.candidates.map((c, i) => {
    if (editing(c.id)) return entryRow(keyed);
    const picked = state.confirmed.get(c.id);
    const shown = picked?.manual ? picked : c;
    const done = Boolean(picked);
    const button = keyed(el("button", { className: done ? "chip done" : "chip", type: "button", ariaPressed: String(done) }, done ? tick() : null, done ? "Confirmed" : "Confirm"), `value:${c.id}`);
    button.onclick = () => set(c.id, shown);
    const value = el("span", { className: "v", textContent: shown.display });
    value.dataset.clinicalValue = "";
    const quote = reportQuote([c], [c.source]);
    if (c.detected) {
      quote.id = `gene-source-${i}`;
      button.setAttribute("aria-describedby", quote.id);
      button.ariaLabel = `Confirm ${shown.display}`;
    }
    const source = shown.manual ? el("span", { className: "s" }, hand(shown), ` · replaces ${c.display}`, c.detected ? quote : null) : quote;
    const li = el("li", { className: fresh ? "rise" : "" }, value, source,
      el("span", { className: "acts" }, enterable(c) ? edit(c.id, shown, { replaces: c.id, date: readingDate([c], kindOf(c)), quote }) : null, button));
    if (c.detected) li.dataset.detected = c.detected.gene;
    li.style.setProperty("--i", i);
    return li;
  });
  const ambiguous = x.ambiguities.map((a, i) => {
    if (editing(a.id)) return entryRow(keyed);
    const pick = state.confirmed.get(a.id);
    const quote = reportQuote(a.options, a.sources);
    quote.id = "choice-source-" + i;
    const choice = (label, value, at) => {
      const b = keyed(el("button", { className: pick === value ? "chip done" : "chip", type: "button", ariaPressed: String(pick === value) }, label), `choice:${a.id}:${at}`);
      b.onclick = () => set(a.id, value);
      b.setAttribute("aria-describedby", quote.id);
      return b;
    };
    const kind = kindOf(a.options[0]);
    const enter = !Object.hasOwn(FIELDS, kind) ? null
      : link(pick?.manual ? "Edit" : "Enter a value", `edit:${a.id}`, `${a.label}: enter a value by hand`, () => openEntry({ key: a.id, replaces: a.id, kind, text: pick?.manual ? manualText(pick) : "", date: readingDate(a.options, kind), quote }));
    const li = el("li", { className: "ambiguous" },
      el("span", { className: "v", textContent: a.sources.length > 1 ? `${a.label}: ${a.options.length} different values in this report` : `${a.label}: values are not paired with certainty` }),
      quote,
      el("span", { className: "choices", role: "group", ariaLabel: `${a.label}: choose one value or leave it unset` }, ...a.options.map((o, at) => choice(o.display, o, at)),
        pick?.manual ? choice(el("span", {}, pick.display, " · ", hand(pick)), pick, "hand") : null, choice("Leave unset", undefined, "unset"), enter));
    li.dataset.ambiguity = a.id;
    return li;
  });
  const added = [...state.confirmed].filter(([key, option]) => option.manual && key === option.id).map(([key, option]) => {
    if (editing(key)) return entryRow(keyed);
    const value = el("span", { className: "v", textContent: option.display });
    value.dataset.clinicalValue = "";
    const li = el("li", { className: "added" }, value, el("span", { className: "s" }, hand(option)),
      el("span", { className: "acts" }, edit(key, option, { added: key }),
        link("Remove", `remove:${key}`, `Remove ${option.display}`, () => {
          state.confirmed.delete(key);
          state.problem = null;
          renderIntake();
          focusKeyed("add");
        })));
    li.dataset.added = key;
    return li;
  });
  const add = state.entry?.adding ? entryRow(keyed)
    : el("li", { className: "add" }, link("Add a value", "add", null, () => openEntry({ adding: true, kind: Object.keys(FIELDS)[0], text: "" })));
  const back = keyed(el("button", { className: "btn", id: "review-back", type: "button", textContent: state.applied ? "Back to screening" : "Back" }), "back");
  back.onclick = () => {
    state.problem = null;
    state.entry = null;
    if (!state.applied) {
      $("intake-result").replaceChildren();
      return show("start", state.pasted ? "paste" : "drop");
    }
    state.confirmed = new Map(state.applied);
    show("chart");
  };
  const others = x.candidates.filter((c) => !c.detected);
  const individual = others.length !== x.candidates.length || x.ambiguities.some((a) => a.options.some((o) => o.detected));
  const remaining = others.filter((c) => !state.confirmed.has(c.id));
  const bulk = keyed(el("button", { className: "btn quiet", type: "button", textContent: individual ? "Confirm other values" : "Confirm all listed values",
    disabled: !remaining.length, hidden: !others.length }), "all");
  bulk.onclick = () => {
    for (const c of remaining) state.confirmed.set(c.id, c);
    state.problem = null;
    renderIntake();
  };
  const n = state.confirmed.size;
  const stale = choicesPending();
  const use = keyed(el("button", { className: "btn primary", type: "button", textContent: `${stale ? "Update screening with" : "Screen with"} ${plural(n, "confirmed value")}`, disabled: !n && !stale }), "screen");
  use.onclick = () => { if (settleEntry()) applyConfirmed(); };
  $("intake-result").replaceChildren(
    el("h1", { className: "review-title", textContent: "Confirm the values", tabIndex: -1 }),
    el("p", { className: "intake-head", textContent: `${x.name}: ${plural(x.candidates.length, "value")} found${x.ambiguities.length ? `, ${x.ambiguities.length} need${x.ambiguities.length === 1 ? "s" : ""} a choice` : ""}. Only values you confirm are used, and nothing is kept after you leave this page.` }),
    x.unreadClinical.length ? el("p", { className: "intake-head missed", id: "missed-note", textContent: x.unreadClinical.length === 1 ? "1 line looks like a clinical value but could not be read. Check it below the list." : `${x.unreadClinical.length} lines look like clinical values but could not be read. Check them below the list.` }) : "",
    x.omittedIdentifiers ? el("p", { className: "intake-head", id: "identifier-note", textContent: identifierNote(x.omittedIdentifiers) }) : "",
    pagesWarning(x.pages),
    el("ul", { className: "intake-list" }, ...rows, ...ambiguous, ...added, add),
    x.unread.length ? unreadView(x, state.unreadOpen) : "",
    el("div", { className: "intake-actions" },
      state.problem ? el("p", { className: "intake-problem", role: "alert", tabIndex: -1, textContent: state.problem }) : "",
      stale ? el("p", { className: "intake-stale", role: "status", textContent: "The screening still uses the values confirmed earlier." }) : "",
      individual ? el("p", { className: "gene-hint", textContent: "Confirm each detected gene individually." }) : null,
      back, bulk, use),
  );
  if (held) focusKeyed(held === "all" && bulk.disabled ? "screen" : held);
}

async function exportDossier() {
  const [{ buildDossier }, pdfLib] = await Promise.all([import("./dossier.js"), import("../vendor/pdf-lib.esm.min.js")]);
  const profile = currentCase();
  const generatedAt = new Date().toISOString();
  const view = dossierView({ profile, runs: screenOffers(state.offers, state.rulesets, profile), generatedAt, receipt: state.receipt?.availability });
  const { screenings } = view;
  const bytes = await buildDossier(view, pdfLib);
  window.vault.lastDossier = { bytes: Array.from(bytes), caseId: state.caseId, generatedAt, screenings: screenings.map((s) => ({ nct: s.nct, verdict: s.verdict, conflicts: s.conflicts.length, unknowns: s.unknowns.length, unchecked: s.unchecked.length })) };
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = el("a", { href: url, download: `trialmatch-dossier-${profile.id ?? "case"}.pdf`, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  $("export-note").textContent = `Dossier saved to this device. ${view.cover.screened}.`;
}

$("export").addEventListener("click", exportDossier);
$("replace").addEventListener("click", closeCase);
$("resume").addEventListener("click", resumeChart);
$("choose").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async (e) => {
  const [file] = e.target.files;
  e.target.value = "";
  if (file) await readFile(file);
});
$("start").addEventListener("click", (e) => {
  if (e.target.closest("[data-paste]")) show("start", "paste");
});
$("paste-cancel").addEventListener("click", () => {
  show("start", "drop");
  $("dropzone").querySelector("[data-paste]").focus();
});
$("paste-read").addEventListener("click", readPasted);
$("paste-text").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) readPasted(); });
for (const b of document.querySelectorAll("[data-example]")) b.addEventListener("click", () => openCase(b.dataset.example, b.textContent));
for (const b of document.querySelectorAll("[data-sample]")) b.addEventListener("click", () => readSample(b.dataset.sample));

$("cohorts").addEventListener("click", (e) => {
  const row = e.target.closest(".row");
  if (!row) return;
  // WHY: a pointer is already on the row, so scrolling the list would put a different row under it. A key press reports detail 0.
  select(row.dataset.offer, { scroll: e.detail === 0 });
  if (phone()) focusFinding();
});
$("cohorts").addEventListener("keydown", (e) => {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const rows = [...$("cohorts").querySelectorAll(".row")];
  const at = rows.indexOf(document.activeElement);
  const to = e.key === "Home" ? rows[0] : e.key === "End" ? rows.at(-1) : rows[at + (e.key === "ArrowDown" ? 1 : -1)];
  if (at === -1 || !to) return;
  e.preventDefault();
  to.focus({ preventScroll: true });
  select(to.dataset.offer, { open: false });
});
matchMedia("(max-width: 760px)").addEventListener("change", () => { if (last?.profile) renderSelection(); });

const zone = $("dropzone");
addEventListener("dragover", (e) => {
  e.preventDefault();
  zone.classList.add("over");
});
addEventListener("dragleave", (e) => { if (!e.relatedTarget) zone.classList.remove("over"); });
addEventListener("drop", async (e) => {
  e.preventDefault();
  zone.classList.remove("over");
  const [file] = e.dataTransfer.files;
  if (file) await readFile(file);
});

render();
window.vault.libs = Promise.all([loadPdfjs(), import("./dossier.js"), import("../vendor/pdf-lib.esm.min.js")]).then(() => true, (error) => {
  console.error(error);
  return false;
});

addEventListener("beforeunload", (event) => {
  if (state.caseId === "imported" || replaced?.caseId === "imported") event.preventDefault();
});
