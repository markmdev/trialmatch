import { checkRuleset, screen } from "../criteria-kit/index.js";
import { describe } from "../criteria-kit/variants.js";
import { CASES } from "./cases.js";
import { extractFacts, profileFrom, readPdf } from "./intake.js";
import { SAMPLES } from "./samples.js";

const PLANNER = "TRIALMATCH_ORIGIN";
const $ = (id) => document.getElementById(id);
const METHOD = { "cockcroft-gault": "Cockcroft-Gault", "measured-24h": "24-hour urine", "ckd-epi-2021": "CKD-EPI 2021" };
const state = { caseId: "TM-0412", imported: null, offers: [], rulesets: new Map(), receipt: null, intake: null, confirmed: new Map() };
window.vault = { state, ready: true, intakeResults: [] };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function currentCase() {
  if (state.caseId === "imported") return state.imported;
  return CASES[state.caseId];
}

function factView(profile) {
  const f = profile.facts ?? {};
  const out = [];
  const src = profile.source ?? "imported report";
  const push = (display, key) => out.push({ display, source: f[key]?.source ?? src, key });
  for (const d of profile.genomics?.detected ?? []) out.push({ display: `${describe(d.gene, d.alteration)}${d.copy_number ? ` · CN ${d.copy_number}` : ""}${d.detail ? ` (${d.detail})` : ""}`, source: src, key: "genomics" });
  if (f.crcl) push(`CrCl ${f.crcl.value} mL/min · ${METHOD[f.crcl.method] ?? f.crcl.method}`, "crcl");
  if (f.age) push(`Age ${f.age.value}`, "age");
  if (f.ecog) push(`ECOG ${f.ecog.value}`, "ecog");
  if (f.egfr_rate) push(`eGFR ${f.egfr_rate.value} mL/min/1.73 m² · ${METHOD[f.egfr_rate.method] ?? f.egfr_rate.method}`, "egfr_rate");
  if (f.creatinine) push(`Creatinine ${f.creatinine.value} mg/dL${f.creatinine.uln ? ` · ULN ${f.creatinine.uln}` : ""}`, "creatinine");
  for (const t of profile.therapies?.items ?? []) out.push({ display: `${t.agent} → ${t.outcome} ${t.end ?? ""}`.trim(), source: src, key: "therapies" });
  if (f.anc) push(`ANC ${f.anc.value} ×10⁹/L`, "anc");
  if (f.platelets) push(`Platelets ${f.platelets.value} ×10⁹/L`, "platelets");
  if (f.hemoglobin) push(`Hb ${f.hemoglobin.value} g/dL`, "hemoglobin");
  if (profile.genomics?.tested_genes?.length) out.push({ display: `Panel: ${profile.genomics.tested_genes.join(", ")}`, source: src, key: "panel" });
  if (profile.therapies) out.push({ display: `History complete: ${profile.therapies.history_complete ? "yes" : "not confirmed"}`, source: src, key: "history" });
  return out;
}

function anchorFor(cohort) {
  return /^\d{4}-\d{2}-\d{2}$/.test(cohort.first_visit) ? cohort.first_visit : undefined;
}

function screenOffer(offer, profile) {
  const ruleset = state.rulesets.get(offer.nct);
  if (!ruleset) return null;
  return screen(ruleset, profile, { cohort: offer.cohort.protocol_cohort, anchor: anchorFor(offer.cohort), current_version: offer.registry_version });
}

const SITE_STATUS = { open: "Open", paused: "Paused at this site", closed: "Closed at this site" };
const shortDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : d;

const shownCards = new Set();
let newIndex = 0;

function card(offer, run) {
  const status = offer.cohort.status;
  const verdict = run?.verdict ?? "pending";
  const lead = run?.conflicts[0] ?? run?.unknowns[0] ?? null;
  const fresh = !shownCards.has(offer.offer_id);
  shownCards.add(offer.offer_id);
  const article = el("article", { className: `card verdict-${verdict} site-${status}${fresh ? " is-new" : ""}` });
  article.dataset.offer = offer.offer_id;
  article.style.setProperty("--i", fresh ? newIndex++ : 0);
  const label = run ? run.label : "Waiting for rules";
  const ops = [`${offer.center.name}`, offer.cohort.label, SITE_STATUS[status], status === "open" ? `${offer.cohort.slots_open} slot${offer.cohort.slots_open === 1 ? "" : "s"}` : null, offer.cohort.stipend !== "none" ? offer.cohort.stipend : null].filter(Boolean).join(" · ");
  article.append(
    el("header", { className: "card-head" }, el("span", { className: "verdict" }, el("i", { className: "dot", ariaHidden: "true" }), label), status !== "open" ? el("span", { className: "site-flag", textContent: SITE_STATUS[status] }) : null),
    el("h3", {}, el("span", { className: "nct", textContent: offer.nct }), " ", offer.short),
    el("p", { className: "ops", textContent: ops }),
  );
  if (!run) return article;
  if (lead) {
    article.append(
      el("p", { className: "finding", textContent: lead.why }),
      el("blockquote", { className: "source" }, el("span", { className: "quote", textContent: lead.text.trim() })),
      el("p", { className: "cite", textContent: `${lead.section === "exclusion" ? "Exclusion" : "Inclusion"} · ${offer.nct} · ClinicalTrials.gov record ${run.version_date} · ${lead.support === "reviewed" ? "hand-mapped rule" : "compiled rule"}` }),
    );
  } else {
    article.append(el("p", { className: "finding", textContent: run.clears.length ? run.clears.map((c) => c.why).join(" · ") : "No supported checks for this record." }));
  }
  const checks = el("details", { className: "checks" },
    el("summary", { textContent: `${run.clears.length + run.conflicts.length + run.unknowns.length} checks run · ${run.unchecked.length} clauses not checked` }),
    el("ul", { className: "checked" }, ...[...run.conflicts, ...run.unknowns, ...run.clears].map((c) => el("li", { className: `o-${c.outcome}` }, el("span", { className: "o", textContent: c.outcome === "clear" ? "No conflict" : c.outcome === "conflict" ? "Conflict" : "Oncologist" }), el("span", { textContent: c.why })))),
    el("p", { className: "unchecked-title", textContent: "Not checked — read these with the oncologist:" }),
    el("ul", { className: "unchecked" }, ...run.unchecked.map((u) => el("li", { textContent: u.text.trim() }))),
  );
  article.append(checks);
  return article;
}

function summary(runs) {
  const discuss = runs.filter(({ offer, run }) => run && run.verdict !== "conflict" && offer.cohort.status === "open");
  const conflicts = runs.filter(({ run }) => run?.verdict === "conflict").length;
  const paused = runs.filter(({ offer }) => offer.cohort.status !== "open").length;
  const box = el("section", { className: "summary", ariaLive: "polite" });
  if (!runs.length) {
    box.append(el("p", { className: "lead", textContent: "Waiting for center offers…" }));
    return box;
  }
  box.append(
    el("p", { className: "lead" }, discuss.length ? `${discuss.length} cohort${discuss.length === 1 ? "" : "s"} to discuss with the oncologist` : "No cohort to discuss yet"),
    el("p", { className: "counts", textContent: `${conflicts} documented conflict${conflicts === 1 ? "" : "s"} · ${paused} not open at the site · ${runs.length} offers screened here` }),
  );
  if (discuss[0]) box.append(el("p", { className: "next", textContent: `Next: ${discuss[0].offer.nct} ${discuss[0].offer.cohort.label} at ${discuss[0].offer.center.name}` }));
  return box;
}

function render() {
  const profile = currentCase();
  $("case-select").value = state.caseId;
  $("case-summary").textContent = profile ? (profile.summary ?? profile.label) : "No report imported yet";
  $("facts").replaceChildren(...(profile ? factView(profile) : []).map((f) => el("li", { className: `fact k-${f.key}`, title: `Source: ${f.source}`, textContent: f.display })));
  $("receipt").textContent = state.receipt ? state.receipt.label : "";
  const runs = profile ? state.offers.map((offer) => ({ offer, run: screenOffer(offer, profile) })) : [];
  const order = { conflict: 0, unknown: 1, clear: 1 };
  const sorted = [...runs].sort((a, b) => (a.offer.cohort.status === "open" ? 0 : 2) - (b.offer.cohort.status === "open" ? 0 : 2) || (order[a.run?.verdict] ?? 3) - (order[b.run?.verdict] ?? 3));
  $("summary").replaceWith(Object.assign(summary(runs), { id: "summary" }));
  const open = new Set([...document.querySelectorAll(".card details[open]")].map((d) => d.closest(".card").dataset.offer));
  newIndex = 0;
  $("cards").replaceChildren(...sorted.map(({ offer, run }) => card(offer, run)));
  for (const d of document.querySelectorAll(".card details")) if (open.has(d.closest(".card").dataset.offer)) d.open = true;
  $("export").disabled = !profile || !runs.length;
  window.vault.rendered = { caseId: state.caseId, verdicts: Object.fromEntries(runs.map(({ offer, run }) => [offer.offer_id, run?.verdict ?? "pending"])) };
}

const OFFER_KEYS = ["offer_id", "center", "nct", "short", "title", "cohort", "registry_version", "requestable"];
function validOffer(o) {
  if (!o || typeof o !== "object") return false;
  if (Object.keys(o).some((k) => !OFFER_KEYS.includes(k))) return false;
  if (!/^NCT\d{8}$/.test(o.nct) || typeof o.offer_id !== "string" || typeof o.short !== "string") return false;
  const c = o.cohort;
  return c && ["open", "paused", "closed"].includes(c.status) && Number.isInteger(c.slots_open) && typeof c.label === "string" && typeof o.center?.name === "string";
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

async function intake(name, bytes) {
  const lib = await loadPdfjs();
  const read = await readPdf(bytes, lib);
  const panel = $("intake-result");
  if (!read.ok) {
    state.intake = { name, status: read.kind };
    panel.replaceChildren(el("p", { className: "intake-stop", textContent: `${read.reason} Nothing was filled in. Enter values by hand or ask for a text-based export.` }));
    window.vault.intakeResults.push({ name, status: read.kind, candidates: 0 });
    return;
  }
  if (!read.textItems) {
    state.intake = { name, status: "no-text" };
    panel.replaceChildren(el("p", { className: "intake-stop", textContent: "This PDF has no text layer (a scan or photo). Nothing was filled in. Enter values by hand." }));
    window.vault.intakeResults.push({ name, status: "no-text", candidates: 0 });
    return;
  }
  const found = extractFacts(read.pages, name);
  state.intake = { name, status: "text", ...found };
  state.confirmed = new Map();
  window.vault.intakeResults.push({ name, status: "text", candidates: found.candidates.length, ambiguities: found.ambiguities.length });
  renderIntake();
}

function renderIntake() {
  const x = state.intake;
  const panel = $("intake-result");
  const rows = x.candidates.map((c) => {
    const done = state.confirmed.has(c.id);
    const button = el("button", { className: done ? "chip-btn done" : "chip-btn", textContent: done ? "Confirmed" : "Confirm", disabled: done });
    button.onclick = () => { state.confirmed.set(c.id, c); renderIntake(); };
    return el("li", {}, el("span", { className: "fact-val", textContent: c.display }), el("span", { className: "fact-src", textContent: `p${c.source.page} · “${c.source.text}”` }), button);
  });
  const ambiguous = x.ambiguities.map((a) => {
    const pick = state.confirmed.get(a.id);
    return el("li", { className: "ambiguous" },
      el("span", { className: "fact-val", textContent: `${a.label}: values are not paired with certainty` }),
      el("span", { className: "fact-src", textContent: `p${a.source.page} · “${a.source.text}”` }),
      el("span", { className: "choices" }, ...a.options.map((o) => {
        const b = el("button", { className: pick?.display === o.display ? "chip-btn done" : "chip-btn", textContent: o.display });
        b.onclick = () => { state.confirmed.set(a.id, o); renderIntake(); };
        return b;
      }), el("span", { className: "fact-src", textContent: "or leave unset" })));
  });
  const confirmAll = el("button", { className: "quiet", textContent: "Confirm all listed values" });
  confirmAll.onclick = () => { for (const c of x.candidates) state.confirmed.set(c.id, c); renderIntake(); };
  const use = el("button", { className: "primary", textContent: `Screen with ${state.confirmed.size} confirmed value${state.confirmed.size === 1 ? "" : "s"}`, disabled: !state.confirmed.size });
  use.onclick = () => {
    state.imported = { ...profileFrom([...state.confirmed.values()], { asOf: new Date().toISOString().slice(0, 10) }), id: "imported", label: `Imported: ${x.name}`, summary: `Imported from ${x.name} · ${state.confirmed.size} confirmed values`, source: x.name };
    state.caseId = "imported";
    $("case-select").querySelector("option[value=imported]").disabled = false;
    render();
    window.scrollTo({ top: document.querySelector(".screening").offsetTop - 48 });
  };
  panel.replaceChildren(
    el("p", { className: "intake-head", textContent: `${x.name}: ${x.candidates.length} values found${x.ambiguities.length ? `, ${x.ambiguities.length} need a choice` : ""}. Only values you confirm are used.` }),
    el("ul", { className: "intake-list" }, ...rows, ...ambiguous),
    x.unread.length ? el("p", { className: "fact-src", textContent: `${x.unread.length} lines not read as values.` }) : null,
    el("div", { className: "intake-actions" }, confirmAll, use),
  );
}

async function exportDossier() {
  const { buildDossier } = await import("./dossier.js");
  const profile = currentCase();
  const screenings = state.offers.map((offer) => ({ offer, run: screenOffer(offer, profile) })).filter((s) => s.run).map(({ offer, run }) => ({
    nct: offer.nct, title: offer.short, center: offer.center.name, cohort: offer.cohort.label, status: offer.cohort.status, slots: offer.cohort.slots_open, version: run.version_date,
    verdict: run.verdict, label: run.label, conflicts: run.conflicts, clears: run.clears, unknowns: run.unknowns, unchecked: run.unchecked,
  }));
  const generatedAt = new Date().toISOString();
  const bytes = await buildDossier({ caseView: { label: profile.label, facts: factView(profile) }, screenings, generatedAt });
  window.vault.lastDossier = { bytes: Array.from(bytes), caseId: state.caseId, generatedAt, screenings: screenings.map((s) => ({ nct: s.nct, verdict: s.verdict, conflicts: s.conflicts.length, unknowns: s.unknowns.length, unchecked: s.unchecked.length })) };
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = el("a", { href: url, download: `trialmatch-dossier-${profile.id ?? "case"}.pdf` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  $("export-note").textContent = `Dossier saved to this device · ${screenings.length} offers · nothing uploaded`;
}

$("case-select").addEventListener("change", (e) => { state.caseId = e.target.value; render(); });
$("export").addEventListener("click", exportDossier);
for (const b of document.querySelectorAll("[data-sample]")) b.addEventListener("click", () => intake(b.dataset.sample, Uint8Array.from(atob(SAMPLES[b.dataset.sample]), (c) => c.charCodeAt(0))));
$("file").addEventListener("change", async (e) => { for (const f of e.target.files) await intake(f.name, new Uint8Array(await f.arrayBuffer())); });
const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", async (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  for (const f of e.dataTransfer.files) await intake(f.name, new Uint8Array(await f.arrayBuffer()));
});
render();
window.vault.libs = Promise.all([loadPdfjs(), import("./dossier.js")]).then(() => true, (error) => {
  $("intake-result").textContent = `The PDF reader did not load: ${error.message}`;
  return false;
});
