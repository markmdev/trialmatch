import { checkRuleset } from "../criteria-kit/index.js";
import { ALTERATION_LABELS } from "../criteria-kit/variants.js";
import { CASES } from "./cases.js";
import { extractFacts, profileFrom, readPdf } from "./intake.js";
import { SAMPLES } from "./samples.js";
import { caseTag, dossierView, factView, intakeStop, pagesNote } from "./dossier-text.js";
import { LABELS, SECTION, SUPPORT, checksRun, leadOf, present, quoted, retestNote, screenOffers, summarize, supersededNote } from "./screening.js";

const PLANNER = "TRIALMATCH_ORIGIN";
const SVG = "http://www.w3.org/2000/svg";
const $ = (id) => document.getElementById(id);
const SITE_STATUS = { open: "Open", paused: "Paused at this site", closed: "Closed at this site", expired: "Historical · site records expired" };
const OUTCOME = { conflict: "Conflict", clear: "No conflict", unknown: "Oncologist" };
const state = { caseId: "TM-0412", imported: null, offers: [], rulesets: new Map(), receipt: null, intake: null, confirmed: new Map(), applied: null, selected: null };
window.vault = { state, ready: true, intakeResults: [] };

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

const pad = (n) => String(n).padStart(2, "0");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const currentCase = () => (state.caseId === "imported" ? state.imported : CASES[state.caseId]);

const WIDTH = { egfr: 7, met: 6, crcl: 6, creatinine: 6, therapy: 7, age: 3, ecog: 3, anc: 4, platelets: 5, hemoglobin: 4, history: 6, panel: 7 };

function usedFact(entry) {
  const f = entry?.finding;
  if (!f) return null;
  if (f.kind === "lab") return f.analyte;
  if (f.kind === "variant") return f.found.length ? f.gene.toLowerCase() : "panel";
  if (f.kind === "therapy" || f.kind === "progression") return "therapy";
  return null;
}

function renderCase(profile, selected) {
  $("case-select").value = state.caseId;
  $("case-summary").textContent = profile ? (profile.summary ?? profile.label) : "No report imported yet";
  $("case-tag").textContent = caseTag(profile ?? { id: "imported" });
  $("keep-note").hidden = state.caseId !== "imported";
  const lead = leadOf(selected?.run);
  const used = usedFact(lead);
  const conflict = ["conflict", "borderline"].includes(selected?.run?.verdict);
  $("facts").replaceChildren(...(profile ? factView(profile, { imported: state.caseId === "imported" }) : []).map((f) => {
    const li = el("li", { className: `fact k-${f.key}${f.key === used ? ` used${conflict ? " is-conflict" : ""}` : ""}${f.key === "panel" && f.detail ? " has-note" : ""}`, title: `Source: ${f.source}` },
      el("span", { className: "lab", textContent: f.label }),
      el("b", {}, f.value, f.unit ? el("small", { textContent: f.unit }) : null),
      el("em", { textContent: f.detail ?? " " }));
    li.style.setProperty("--w", WIDTH[f.key] ?? 4);
    return li;
  }));
}

function summaryView(s) {
  const box = el("section", { id: "summary", className: "summary" }, el("h2", { id: "sum-lead" }, s.lead, s.breakdown ? el("span", { className: "breakdown", textContent: s.breakdown }) : null));
  if (!s.total) return box;
  const next = s.next ? el("button", { className: "next", id: "next", type: "button", textContent: `Next: ${s.next.offer.nct} ${s.next.offer.cohort.label.split(" · ")[0]} at ${s.next.offer.center.name}` }) : null;
  if (next) next.onclick = () => select(s.next.offer.offer_id, true);
  box.append(el("div", { className: "sum-row" }, el("ul", { className: "counts", id: "counts" }, ...s.counts.map((c) => el("li", { textContent: c }))), next));
  if (s.superseded) box.append(el("p", { className: "sum-superseded", id: "sum-superseded", textContent: s.superseded }));
  return box;
}

function verdictMark(verdict, label = LABELS[verdict]) {
  return el("span", { className: `verdict v-${verdict}` }, el("i", { className: "mk", ariaHidden: "true" }), label);
}

function rulerSvg(ruler, verdict) {
  const tone = verdict === "conflict" ? "conflict" : verdict === "clear" ? "clear" : "unknown";
  if (ruler.kind === "scale") {
    const x = (v) => 6 + ((v - ruler.min) / (ruler.max - ruler.min)) * 388;
    const zone = ruler.operator.startsWith(">") ? [x(ruler.threshold), 394] : [6, x(ruler.threshold)];
    return svg("svg", { viewBox: "0 0 400 34", role: "img", "aria-label": ruler.caption },
      svg("line", { x1: 6, y1: 12, x2: 394, y2: 12, class: "r-base" }),
      svg("line", { x1: zone[0], y1: 12, x2: zone[1], y2: 12, class: "r-zone" }),
      svg("line", { x1: x(ruler.threshold), y1: 4, x2: x(ruler.threshold), y2: 20, class: "r-limit" }),
      ...ruler.ticks.flatMap(([v, label]) => [
        svg("line", { x1: x(v), y1: 12, x2: x(v), y2: 17, class: "r-tick" }),
        Object.assign(svg("text", { x: x(v), y: 30, "text-anchor": v === ruler.min ? "start" : v === ruler.max ? "end" : "middle" }), { textContent: label }),
      ]),
      svg("circle", { cx: x(Math.min(Math.max(ruler.value, ruler.min), ruler.max)), cy: 12, r: 5, class: `r-dot t-${tone}` }));
  }
  return svg("svg", { viewBox: "0 0 400 34", role: "img", "aria-label": ruler.caption }, ...ruler.boxes.flatMap((b, i) => {
    const mine = b === ruler.value;
    const need = ruler.need.includes(b);
    return [
      svg("rect", { x: 6 + i * 50, y: 5, width: 44, height: 22, rx: 2, class: `r-box${mine ? ` mine t-${tone}` : ""}${need ? " need" : ""}` }),
      Object.assign(svg("text", { x: 28 + i * 50, y: 20, "text-anchor": "middle", class: `r-box-label${mine ? " mine" : ""}` }), { textContent: b }),
    ];
  }));
}

function side(label, part, tone) {
  const big = part.big !== undefined
    ? el("div", { className: "big" }, part.big, part.unit ? el("small", { textContent: part.unit }) : null)
    : el("div", { className: "big text", textContent: part.text });
  return el("div", { className: `side${tone ? ` v-${tone}-side` : ""}` }, el("span", { className: "lab", textContent: label }), big, el("span", { className: "sub", textContent: part.sub }));
}

function citation(entry, offer, run) {
  return `${SECTION[entry.section] ?? "Criteria"} · ${offer.nct} · ClinicalTrials.gov record ${run.version_date} · ${SUPPORT[entry.support] ?? "rule"}`;
}

function findingView({ offer, run }, open) {
  const box = el("article", { id: "finding", className: "finding", ariaLive: "polite" });
  const verdict = run?.verdict ?? "pending";
  box.dataset.verdict = verdict;
  box.dataset.offer = offer.offer_id;
  box.append(
    el("div", { className: "f-head" }, verdictMark(verdict), el("span", { className: "f-ref", textContent: `Dispatch ${pad(offer.n)} · ${offer.center.name} · ${offer.cohort.label}${offer.cohort.status === "open" ? "" : ` · ${SITE_STATUS[offer.cohort.status]}`}` })),
    el("h3", { className: "f-title" }, el("span", { className: "nct", textContent: offer.nct }), offer.short));
  if (offer.superseded) box.append(el("p", { className: "f-note v-superseded", role: "note", textContent: supersededNote(offer) }));
  if (!run) return box;
  const lead = leadOf(run);
  if (!lead) {
    box.append(el("p", { className: "f-why", textContent: "No supported checks for this record. Every clause is listed for the oncologist." }));
  } else {
    const view = present(lead);
    const why = run.conflicts.length || run.verdict === "unknown" && run.unknowns.length ? lead.why : run.clears.filter((c) => c.section !== "conditions").map((c) => c.why).join(" · ") || lead.why;
    if (!view.ruler) box.append(el("p", { className: "f-why", textContent: why }));
    const collate = el("div", { className: `collate${view.ruler ? " has-scale" : ""}` },
      side("Report", view.report, lead.outcome),
      side("Protocol", view.protocol));
    collate.append(el("figure", { className: "source" },
      el("span", { className: "lab", textContent: lead.section === "conditions" ? "Conditions studied, verbatim" : "Source, verbatim" }),
      el("blockquote", { className: "quote", textContent: quoted(lead.text) }),
      el("figcaption", {}, el("sup", { textContent: pad(offer.n) }), citation(lead, offer, run))));
    if (view.ruler) {
      collate.append(el("figure", { className: "scale" }, rulerSvg(view.ruler, lead.outcome),
        el("figcaption", {}, why, view.ruler.kind === "boxes" ? el("span", { className: "lab", textContent: `${view.ruler.caption} · filled: report · outlined: protocol accepts` }) : null)));
    }
    collate.querySelector("blockquote").dataset.protocolQuote = "";
    box.append(collate);
  }
  if (run.verdict === "borderline") box.append(el("p", { className: "f-note v-borderline", textContent: retestNote(run) }));
  if (run.verdict === "conflict") box.append(el("p", { className: "f-note", textContent: "Demo slot requests are made from the center panel and never include this screening result." }));
  const checks = [...run.conflicts, ...run.unknowns, ...run.clears];
  const n = checksRun(run);
  const details = el("details", { className: "checks", open },
    el("summary", {}, chevron(), el("b", { className: n === 1 ? "thin" : "", textContent: `${plural(n, "check")} run` }), el("span", { textContent: "·" }), el("b", { textContent: `${plural(run.unchecked.length, "clause")} not checked` }), el("span", { textContent: "read these with the oncologist" })),
    el("div", { className: "checks-grid" },
      el("div", {}, el("span", { className: "lab", textContent: "Checks run" }), el("ul", { className: "checked" }, ...checks.map((c) => {
        const q = el("q", { textContent: quoted(c.text) });
        q.dataset.protocolQuote = "";
        return el("li", { className: `o-${c.outcome}` }, el("span", { className: `o o-${c.outcome}`, textContent: OUTCOME[c.outcome] }), el("span", {}, c.why, q));
      }))),
      el("div", {}, el("span", { className: "lab", textContent: "Not checked — read these with the oncologist" }), el("ul", { className: "unchecked" }, ...run.unchecked.map((u) => el("li", { textContent: quoted(u.text) }))))));
  details.querySelector(".unchecked").dataset.protocolQuote = "";
  details.addEventListener("toggle", () => { state.checksOpen = details.open; });
  box.append(details);
  return box;
}

function chevron() {
  return svg("svg", { viewBox: "0 0 9 9", fill: "none", stroke: "currentColor", "stroke-width": 1.6, "aria-hidden": "true" }, svg("path", { d: "M3 1l3.5 3.5L3 8" }));
}

function ledgerRows(s) {
  return s.ordered.map(({ offer, run }, i) => {
    const verdict = run?.verdict ?? "pending";
    const lead = leadOf(run);
    const view = lead ? present(lead) : null;
    const prev = s.ordered[i - 1];
    const firstConflict = verdict === "conflict" && offer.cohort.status === "open" && prev?.run?.verdict !== "conflict";
    const firstClosed = offer.cohort.status !== "open" && prev && prev.offer.cohort.status === "open";
    const row = el("tr", { tabIndex: 0, className: [firstConflict ? "first-conflict" : "", firstClosed ? "first-closed" : "", `verdict-${verdict}`].filter(Boolean).join(" ") },
      el("td", { className: "num", textContent: pad(offer.n) }),
      el("td", { className: "w-verdict" }, verdictMark(verdict)),
      el("td", { className: "study" }, el("span", { className: "nct", textContent: offer.nct }), offer.short.split(" · ")[0], offer.cohort.status === "open" ? null : el("span", { className: "site", textContent: SITE_STATUS[offer.cohort.status] }), offer.superseded ? el("span", { className: "superseded", textContent: "Superseded offer" }) : null),
      el("td", { className: `w-r${run?.conflicts.length ? " r-conflict" : ""}`, textContent: view?.ledger.report ?? "" }),
      el("td", { className: "w-p", textContent: view?.ledger.protocol ?? "" }),
      el("td", { className: `w-n${run && checksRun(run) === 1 ? " thin" : ""}`, textContent: run ? checksRun(run) : "" }),
      el("td", { className: "w-u", textContent: run ? run.unchecked.length : "" }));
    row.dataset.offer = offer.offer_id;
    row.setAttribute("aria-label", `Show finding ${pad(offer.n)}: ${offer.nct} ${offer.short.split(" · ")[0]}, ${offer.center.name}, ${offer.cohort.status === "open" ? LABELS[verdict] : SITE_STATUS[offer.cohort.status]}${offer.superseded ? ", superseded offer" : ""}`);
    row.setAttribute("aria-controls", "finding");
    row.setAttribute("aria-selected", String(offer.offer_id === state.selected));
    row.onclick = () => select(offer.offer_id, matchMedia("(max-width: 699px)").matches);
    row.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(offer.offer_id); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const to = e.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling;
        if (to) { to.focus(); select(to.dataset.offer); }
      }
    };
    return row;
  });
}

let last = null;

function render() {
  const profile = currentCase();
  const runs = screenOffers(state.offers, state.rulesets, profile);
  const s = summarize(runs);
  if (!runs.some((r) => r.offer.offer_id === state.selected)) state.selected = s.hero?.offer.offer_id ?? null;
  const selected = runs.find((r) => r.offer.offer_id === state.selected) ?? null;
  last = { runs, s };
  renderCase(profile, selected);
  $("receipt").textContent = state.receipt ? state.receipt.label : "";
  $("summary").replaceWith(summaryView(s));
  $("finding").replaceWith(selected ? findingView(selected, Boolean(state.checksOpen)) : el("article", { id: "finding", className: "finding empty" }));
  $("ledger").tBodies[0].replaceChildren(...ledgerRows(s));
  $("ledger").hidden = !runs.length;
  $("export").disabled = !profile || !runs.length;
  window.vault.rendered = { caseId: state.caseId, verdicts: Object.fromEntries(runs.map(({ offer, run }) => [offer.offer_id, run?.verdict ?? "pending"])), lead: s.lead, next: s.next?.offer.offer_id ?? null, selected: state.selected };
}

function select(offerId, scroll = false) {
  if (!last) return;
  state.selected = offerId;
  const selected = last.runs.find((r) => r.offer.offer_id === offerId);
  renderCase(currentCase(), selected);
  const view = findingView(selected, Boolean(state.checksOpen));
  view.classList.add("swap");
  $("finding").replaceWith(view);
  for (const tr of $("ledger").tBodies[0].rows) tr.setAttribute("aria-selected", String(tr.dataset.offer === offerId));
  window.vault.rendered.selected = offerId;
  if (scroll) view.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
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

window.addEventListener("message", (event) => {
  if (event.source !== window.parent || event.origin !== PLANNER) return;
  const data = event.data;
  if (data?.type !== "trialmatch-public/v1") return;
  const rejected = [];
  for (const ruleset of data.rulesets ?? []) {
    try {
      state.rulesets.set(ruleset.nct, checkRuleset(structuredClone(ruleset)));
    } catch (error) {
      rejected.push(`${ruleset?.nct ?? "?"}: ${error.message}`);
    }
  }
  if (Array.isArray(data.offers)) state.offers = data.offers.filter(validOffer).map((o) => structuredClone(o));
  if (data.receipt && typeof data.receipt.label === "string") state.receipt = { label: data.receipt.label.slice(0, 200) };
  window.vault.rejected = rejected;
  render();
});

let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  globalThis.pdfjsWorker = await import("../vendor/pdf.worker.mjs");
  pdfjs = await import("../vendor/pdf.mjs");
  return pdfjs;
}

async function intake(name, bytes, { fixture = false } = {}) {
  const lib = await loadPdfjs();
  const read = await readPdf(bytes, lib);
  const panel = $("intake-result");
  const pages = read.ok ? { read: read.pages.length, total: read.pagesTotal } : null;
  const stop = !read.ok ? read.kind : read.textItems ? null : "no-text";
  state.confirmed = new Map();
  state.applied = null;
  if (stop) {
    state.intake = { name, status: stop };
    panel.replaceChildren(el("p", { className: "intake-stop", textContent: intakeStop(stop, read.reason, pages) }), pagesWarning(pages));
    window.vault.intakeResults.push({ name, status: stop, candidates: 0, pages });
    return;
  }
  const found = extractFacts(read.pages, name, read.pagesTotal);
  state.intake = { name, fixture, status: "text", ...found };
  window.vault.intakeResults.push({ name, status: "text", candidates: found.candidates.length, ambiguities: found.ambiguities.length, pages });
  renderIntake(true);
}

function pagesWarning(pages) {
  const note = pages && pagesNote(pages);
  return note ? el("p", { className: "intake-warn", role: "alert", textContent: note }) : "";
}

function tick() {
  return svg("svg", { viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "aria-hidden": "true" }, svg("path", { d: "M2 6.5l2.8 2.8L10 3.5" }));
}

const sameChoices = (a, b) => a.size === b.size && [...a].every(([id, option]) => b.get(id) === option);
const choicesPending = () => state.applied !== null && !sameChoices(state.applied, state.confirmed);

function renderIntake(fresh = false) {
  const x = state.intake;
  const panel = $("intake-result");
  const set = (id, value) => {
    if (value === undefined || state.confirmed.get(id) === value) state.confirmed.delete(id);
    else state.confirmed.set(id, value);
    renderIntake();
  };
  const rows = x.candidates.map((c, i) => {
    const done = state.confirmed.has(c.id);
    const button = el("button", { className: done ? "chip done" : "chip", type: "button", ariaPressed: String(done), title: done ? "Press to unconfirm this value" : "" }, done ? tick() : null, done ? "Confirmed" : "Confirm");
    button.onclick = () => set(c.id, c);
    const li = el("li", { className: fresh ? "rise" : "" }, el("span", { className: "v", textContent: c.display }), el("span", { className: "s", textContent: `p${c.source.page} · “${c.source.text}”` }), button);
    li.style.setProperty("--i", i);
    return li;
  });
  const ambiguous = x.ambiguities.map((a) => {
    const pick = state.confirmed.get(a.id);
    const choice = (label, value) => {
      const b = el("button", { className: pick === value ? "chip done" : "chip", type: "button", ariaPressed: String(pick === value), textContent: label });
      b.onclick = () => set(a.id, value);
      return b;
    };
    const li = el("li", { className: "ambiguous" },
      el("span", { className: "v", textContent: a.sources.length > 1 ? `${a.label}: ${a.options.length} different values in this report` : `${a.label}: values are not paired with certainty` }),
      el("span", { className: "s", textContent: a.sources.map((src) => `p${src.page} · “${src.text}”`).join("  ·  ") }),
      el("span", { className: "choices", role: "group", ariaLabel: `${a.label}: choose one value or leave it unset` }, ...a.options.map((o) => choice(o.display, o)), choice("Leave unset", undefined)));
    li.dataset.ambiguity = a.id;
    return li;
  });
  const confirmAll = el("button", { className: "btn quiet", type: "button", textContent: "Confirm all listed values" });
  confirmAll.onclick = () => { for (const c of x.candidates) state.confirmed.set(c.id, c); renderIntake(); };
  const n = state.confirmed.size;
  const stale = choicesPending();
  const use = el("button", { className: "btn primary", type: "button", textContent: `${stale ? "Update screening with" : "Screen with"} ${n} confirmed value${n === 1 ? "" : "s"}`, disabled: !n && !stale });
  use.onclick = () => {
    const pages = pagesNote(x.pages) ? ` · first ${x.pages.read} of ${x.pages.total} pages read` : "";
    state.imported = { ...profileFrom(x, state.confirmed, { asOf: new Date().toISOString().slice(0, 10) }), id: "imported", label: "Imported report", summary: `Imported from ${x.name} · ${n} confirmed value${n === 1 ? "" : "s"}${pages}`, source: x.name, fixture: x.fixture, pages: x.pages };
    state.caseId = "imported";
    state.applied = new Map(state.confirmed);
    $("case-select").querySelector("option[value=imported]").disabled = false;
    render();
    renderIntake();
    $("vault-body").scrollTo({ top: 0, behavior: "smooth" });
  };
  panel.replaceChildren(
    el("p", { className: "intake-head", textContent: `${x.name}: ${x.candidates.length} values found${x.ambiguities.length ? `, ${x.ambiguities.length} need${x.ambiguities.length === 1 ? "s" : ""} a choice` : ""}. Only values you confirm are used; press Confirmed again to undo.` }),
    pagesWarning(x.pages),
    el("ul", { className: "intake-list" }, ...rows, ...ambiguous),
    x.unread.length ? el("p", { className: "s", textContent: `${x.unread.length} lines not read as values.` }) : "",
    stale ? el("p", { className: "intake-stale", role: "status", textContent: "The screening above still uses the values confirmed earlier." }) : "",
    el("div", { className: "intake-actions" }, confirmAll, use),
  );
}

async function exportDossier() {
  const [{ buildDossier }, pdfLib] = await Promise.all([import("./dossier.js"), import("../vendor/pdf-lib.esm.min.js")]);
  const profile = currentCase();
  const generatedAt = new Date().toISOString();
  const view = dossierView({ profile, runs: screenOffers(state.offers, state.rulesets, profile), generatedAt, receipt: state.receipt?.label });
  const { screenings } = view;
  const bytes = await buildDossier(view, pdfLib);
  window.vault.lastDossier = { bytes: Array.from(bytes), caseId: state.caseId, generatedAt, screenings: screenings.map((s) => ({ nct: s.nct, verdict: s.verdict, conflicts: s.conflicts.length, unknowns: s.unknowns.length, unchecked: s.unchecked.length })) };
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = el("a", { href: url, download: `trialmatch-dossier-${profile.id ?? "case"}.pdf` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  const behind = state.caseId === "imported" && choicesPending();
  $("export-note").classList.toggle("behind", behind);
  $("export-note").textContent = `Dossier saved to this device · ${view.cover.screened} · nothing uploaded${behind ? " · it uses the values confirmed earlier, not your latest choices" : ""}`;
}

$("case-select").addEventListener("change", (e) => { state.caseId = e.target.value; render(); });
$("export").addEventListener("click", exportDossier);
$("jump-intake").addEventListener("click", () => {
  $("intake").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  $("file").focus({ preventScroll: true });
});
$("more-samples").addEventListener("click", () => {
  const more = $("more");
  more.hidden = !more.hidden;
  $("more-samples").setAttribute("aria-expanded", String(!more.hidden));
});
for (const b of document.querySelectorAll("[data-sample]")) b.addEventListener("click", () => intake(b.dataset.sample, Uint8Array.from(atob(SAMPLES[b.dataset.sample]), (c) => c.charCodeAt(0)), { fixture: true }));
$("file").addEventListener("change", async (e) => { for (const f of e.target.files) await intake(f.name, new Uint8Array(await f.arrayBuffer())); });
const slot = $("slot");
slot.addEventListener("dragover", (e) => { e.preventDefault(); slot.classList.add("over"); });
slot.addEventListener("dragleave", () => slot.classList.remove("over"));
slot.addEventListener("drop", async (e) => {
  e.preventDefault();
  slot.classList.remove("over");
  for (const f of e.dataTransfer.files) await intake(f.name, new Uint8Array(await f.arrayBuffer()));
});
render();
window.vault.libs = Promise.all([loadPdfjs(), import("./dossier.js"), import("../vendor/pdf-lib.esm.min.js")]).then(() => true, (error) => {
  $("intake-result").textContent = `The PDF reader did not load: ${error.message}`;
  return false;
});

addEventListener("beforeunload", (event) => {
  if (state.caseId === "imported") event.preventDefault();
});
