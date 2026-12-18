import { Engine } from "../runtime/engine.js";
import { OtariConnect } from "../runtime/otari-connect.js";
import { PUBLIC_BRIEF, askCenter, host, openCenter, splitLink } from "./centers.js";
import { finishConnect, forgetKey, keepKey, tabKey } from "./key.js";
import { STRATA, readJson, searchUrl, summaryRow } from "./registry.js";
import { FIELDS, NOT_SENT, requestArgs, requestSlot } from "./request.js";
import { readStudy, rulesetFromStudy } from "./rules.js";
import { liveChanges, offersFrom, slotRequestPlan } from "./offers.js";
import { createSeam } from "./seam.js";
import { clearJudge, judgeRouter, judgeSession, judgeStatus } from "./judge.js";
import { EnterKey } from "../runtime/enter-key.js";
import { describeSetup } from "./providers.js";
import { outcomeOf, partnerContact, stepOf, wirePartnerConsent } from "./planner.js";

const $ = (id) => document.getElementById(id);
const ADDED = "trialmatch-added-centers";
const judge = judgeSession(location.href, sessionStorage);
if (judge.address !== null) history.replaceState(history.state, "", judge.address);
const params = new URLSearchParams(location.search);
const MODEL = params.get("model") ?? "";

const state = {
  centers: new Map(),
  rulesets: new Map(),
  registry: new Map(),
  prepared: null,
  mode: "prepared",
  liveBusy: false,
  plannerBusy: false,
  engine: null,
};
const log = { registryReads: [], runs: [], requests: [], planner: [] };
const seam = createSeam(() => document.getElementById("vault")?.contentWindow);
const numbers = new Map();
window.trialmatch = { state, log, seam: seam.counts };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const SITE = { open: "Open", paused: "Paused at this site", closed: "Closed at this site" };
const shortDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : d;
const CHANGE = {
  status: (c) => `${SITE[c.from] ?? c.from} → ${SITE[c.to] ?? c.to}`,
  slots_open: (c) => `${c.from} → ${c.to} slot${c.to === 1 ? "" : "s"}`,
  first_visit: (c) => `first visit ${shortDate(c.from)} → ${shortDate(c.to)}`,
  stipend: (c) => `stipend now: ${c.to}`,
};
const changeText = (update) => (update.added ? "New cohort" : update.removed ? "No longer offered" : update.changes.map((c) => CHANGE[c.field](c)).join(" · "));
const title = (s) => s.charAt(0) + s.slice(1).toLowerCase().replaceAll("_", " ");

function numberOf(offer) {
  if (!numbers.has(offer.offer_id)) numbers.set(offer.offer_id, numbers.size + 1);
  return numbers.get(offer.offer_id);
}

function vaultOffer(offer) {
  const live = state.registry.get(offer.trial.nct);
  return {
    n: numberOf(offer),
    offer_id: offer.offer_id,
    center: { id: offer.center.id, name: offer.center.name, label: offer.center.label },
    nct: offer.trial.nct,
    short: offer.trial.short,
    title: offer.trial.title,
    cohort: { ...offer.cohort, status: offer.historical ? "expired" : offer.cohort.status },
    registry_version: live?.version ?? offer.trial.registry_version,
    requestable: offer.requestable,
  };
}

function receiptLabel() {
  const centers = [...state.centers.values()];
  const live = centers.filter((c) => c.source === "live");
  if (!live.length) return `Prepared receipt · records published ${shortDate(state.prepared?.published ?? "")} · no agent called`;
  return `Live · ${live.length} of ${centers.length} centers answered · ${new Date(Math.max(...live.map((c) => c.at))).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

const vault = () => $("vault").contentWindow;
let vaultLoaded = false;
function postVault() {
  if (!vaultLoaded) return;
  const offers = [...state.centers.values()].filter((c) => c.shown).flatMap((c) => c.offers.map(vaultOffer));
  const needed = new Set(offers.map((o) => o.nct));
  const rulesets = [...state.rulesets.values()].filter((r) => needed.has(r.nct));
  const payload = { type: "trialmatch-public/v1", rulesets, offers, receipt: { label: receiptLabel() } };
  // WHY: a sandboxed frame has an opaque origin, so "*" is the only target that reaches it; the payload is public.
  vault().postMessage(payload, "*");
  seam.post(payload);
  renderSeam(true);
}

function renderSeam(pulse = false) {
  const { bytes, offers } = seam.counts;
  for (const node of document.querySelectorAll("[data-bytes-sent]")) node.textContent = bytes.toLocaleString("en-GB");
  $("meter").classList.toggle("breach", bytes > 0);
  for (const node of document.querySelectorAll("[data-offers-in]")) node.textContent = offers;
  if (!pulse || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const stacked = matchMedia("(max-width: 1180px)").matches;
  const frames = stacked
    ? [{ transform: "translateY(12px)", opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.7 }, { transform: "translateY(-16px)", opacity: 0 }]
    : [{ transform: "translateX(34px)", opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.7 }, { transform: "translateX(-38px)", opacity: 0 }];
  $("packet").animate(frames, { duration: 620, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
  for (const [id, cls] of [["meter", "watch"], ["valve-in", "tick"]]) {
    $(id).classList.remove(cls);
    void $(id).offsetWidth;
    $(id).classList.add(cls);
  }
}

function setMode(mode, text) {
  state.mode = mode;
  $("mode").dataset.mode = mode;
  $("mode-text").textContent = text;
}

function statusPill(status) {
  return el("span", { className: `pill pill-${status}`, textContent: SITE[status] ?? status });
}

const shownCenters = new Set();
const pad = (n) => String(n).padStart(2, "0");
const SLIP_STATE = { prepared: "prepared", waiting: "prepared", asking: "asking", live: "live", partial: "partial", unavailable: "unavailable", added: "prepared" };

function slipRecord(center) {
  const records = center.records;
  if (!records) return host(center.origin);
  const parts = [center.earlier && center.earlier !== records.records_version ? `Records ${center.earlier} → ${records.records_version}` : `Records ${records.records_version}`];
  if (center.source === "live") parts.push(`asked live · ${(center.ms / 1000).toFixed(1)} s${center.evidence ? ` · ${center.evidence} memo quotes checked` : ""}`);
  else if (center.status === "asking") parts.push("asking its agent");
  else parts.push(center.source === "added" ? "added · not asked" : "prepared");
  return parts.join(" · ");
}

function centerCard(center) {
  const records = center.records;
  const fresh = !shownCenters.has(`${center.id}:${center.shown}`);
  shownCenters.add(`${center.id}:${center.shown}`);
  const head = el("header", { className: "slip-head" },
    el("div", {}, el("strong", { textContent: records?.center.name ?? host(center.origin) }), el("span", { className: "tag", textContent: "Test center" })),
    el("span", { className: "slip-state", textContent: center.statusText }),
    el("span", { className: "slip-rec", textContent: slipRecord(center) }));
  const card = el("article", { className: `slip center-${center.status}${fresh ? " is-new" : ""}${fresh && center.source === "live" ? " answered" : ""}` }, head);
  card.dataset.center = center.id;
  card.dataset.state = SLIP_STATE[center.status] ?? "prepared";
  if (center.reason) card.append(el("p", { className: "slip-reason", textContent: center.reason }));
  if (!center.shown) return card;
  const rows = center.offers.map((offer) => {
    const reg = state.registry.get(offer.trial.nct);
    const delta = reg && reg.status === "RECRUITING" && offer.cohort.status !== "open";
    const open = offer.cohort.status === "open";
    const button = offer.requestable || (offer.historical && open) ? el("button", { className: "btn quiet request", type: "button", textContent: "Preview demo slot request", disabled: offer.historical || Boolean(reg?.status && reg.status !== "RECRUITING"), title: offer.historical ? "Records expired" : "" }) : null;
    if (button) button.onclick = () => startRequest(center, offer);
    const update = center.updates?.find((u) => u.offer_id === offer.offer_id);
    const row = el("li", { className: `offer${update ? " updated" : ""}` },
      el("span", { className: "num", textContent: pad(numberOf(offer)) }),
      el("div", { className: "offer-main" },
        el("span", { className: "offer-t", title: offer.trial.short }, el("span", { className: "nct", textContent: offer.trial.nct }), offer.trial.short),
        el("span", { className: "offer-c", textContent: offer.cohort.label }),
        el("div", { className: "cells" },
          el("span", { className: `st st-${offer.cohort.status}` }, el("i", { ariaHidden: "true" }), SITE[offer.cohort.status] ?? offer.cohort.status),
          el("span", { className: "sl", textContent: open ? `${offer.cohort.slots_open} slot${offer.cohort.slots_open === 1 ? "" : "s"}` : "" }),
          el("span", { className: "visit", textContent: open ? `first visit ${shortDate(offer.cohort.first_visit)}` : "" }))),
      button,
      offer.cohort.stipend !== "none" ? el("span", { className: "stipend", textContent: offer.cohort.stipend }) : null,
      delta ? el("p", { className: "delta", textContent: `Registry still lists this study as recruiting; this site says ${offer.cohort.status}.` }) : null,
      update ? el("div", { className: "live-update" },
        el("strong", { textContent: "Updated live from center agent" }),
        el("span", { className: "change", textContent: changeText(update) }),
        update.quote ? el("q", { textContent: update.quote.quote }) : null,
        update.quote ? el("span", { className: "quote-check", textContent: `Memo ${update.quote.memo_id}, quoted word for word and checked against ${records.records_version}` }) : null) : null);
    row.dataset.offer = offer.offer_id;
    return row;
  });
  card.append(el("ul", { className: "offers" }, ...rows));
  return card;
}

function renderCenters() {
  $("centers").replaceChildren(...[...state.centers.values()].map(centerCard));
  const all = [...state.centers.values()];
  $("run-meta").textContent = `${all.length} test centers · simulated slots`;
  const note = state.mode === "prepared"
    ? "Prepared receipt from the centers' published records. Ask live to have each center's own agent answer."
    : state.mode === "running" ? "Each center's own agent is answering the public request. Offers are checked against the center's published records here."
    : "Each center's own agent answered. Every proposal was checked against the center's published records before it was shown.";
  $("run-note").textContent = note;
  $("run-note").hidden = !note;
}

function renderRegistry() {
  const ncts = [...new Set([...state.centers.values()].filter((c) => c.shown).flatMap((c) => c.offers.map((o) => o.trial.nct)))];
  $("registry").tBodies[0].replaceChildren(...ncts.map((nct) => {
    const r = state.registry.get(nct);
    return el("tr", {},
      el("td", {}, el("a", { className: "nct", href: `https://clinicaltrials.gov/study/${nct}`, target: "_blank", rel: "noopener noreferrer", textContent: nct })),
      el("td", { textContent: r ? (r.error ? "Unavailable" : title(r.status)) : "Reading…" }),
      el("td", { textContent: r?.version ? shortDate(r.version) : "" }));
  }));
  const done = [...state.registry.values()].filter((r) => !r.error);
  $("registry-meta").textContent = done.length ? `Live · ${done.length} records read` : "Live public registry";
}

async function readRegistry(ncts) {
  await Promise.all(ncts.filter((nct) => !state.registry.has(nct)).map(async (nct) => {
    try {
      const { study, record, ms } = await readStudy(nct);
      log.registryReads.push({ kind: "detail", nct, ms, ok: true });
      state.registry.set(nct, { status: record.status, version: record.version_date, ms });
      const current = state.rulesets.get(nct);
      if (!current || current.version_date !== record.version_date) state.rulesets.set(nct, await rulesetFromStudy(study));
    } catch (error) {
      log.registryReads.push({ kind: "detail", nct, ok: false, error: error.message });
      state.registry.set(nct, { error: error.message });
    }
  }));
  renderRegistry();
  renderCenters();
  postVault();
}

async function sweep() {
  const button = $("sweep");
  button.disabled = true;
  const out = $("sweep-result");
  out.replaceChildren(el("p", { className: "w-small", textContent: "Reading 2 pages for each cancer…" }));
  const seen = new Set();
  const rows = [];
  for (const stratum of STRATA) {
    const row = { stratum: stratum.label, total: null, rows: 0, pages: 0, error: null };
    let token = "";
    for (let page = 0; page < 2; page += 1) {
      try {
        const { data, ms } = await readJson(fetch, searchUrl(stratum, { pageToken: token }));
        log.registryReads.push({ kind: "search", stratum: stratum.id, page: page + 1, ms, ok: true, rows: data.studies.length, token: Boolean(token) });
        row.total ??= data.totalCount;
        row.pages += 1;
        for (const study of data.studies) {
          const s = summaryRow(study);
          row.rows += 1;
          seen.add(s.nct);
        }
        token = data.nextPageToken ?? "";
        if (!token) break;
      } catch (error) {
        log.registryReads.push({ kind: "search", stratum: stratum.id, page: page + 1, ok: false, error: error.message });
        row.error = error.message;
        break;
      }
    }
    rows.push(row);
  }
  log.sweep = { unique: seen.size, rows };
  out.replaceChildren(
    el("table", { className: "registry sweep-table" },
      el("thead", {}, el("tr", {}, el("th", { textContent: "Cancer" }), el("th", { textContent: "Recruiting" }), el("th", { textContent: "Read" }))),
      el("tbody", {}, ...rows.map((r) => el("tr", {}, el("td", { textContent: r.stratum }), el("td", { textContent: r.error ? "Unavailable" : r.total?.toLocaleString("en-GB") ?? "" }), el("td", { textContent: `${r.rows} rows · ${r.pages} pages` }))))),
    el("p", { className: "w-small", textContent: `${seen.size} different interventional studies read from ClinicalTrials.gov just now. None of them is screened until a center offers it.` }));
  button.disabled = false;
}

function centerFromRecords({ id, link, records, manifest, source }) {
  const { origin, network } = splitLink(link);
  const offers = offersFrom(records, new Date());
  const historical = source !== "live" && offers.some((o) => o.historical);
  return { id, link, origin, network, records, manifest, source, offers, historical, shown: true, status: source === "live" ? "live" : "prepared", statusText: source === "live" ? "Answered" : historical ? "Historical" : "Prepared", reason: historical ? `Records valid until ${shortDate(records.valid_until)} have expired. Shown for reference; slot requests are off.` : null, at: Date.now() };
}

async function loadPrepared() {
  const response = await fetch("./prepared.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`prepared.json answered ${response.status}`);
  const prepared = await response.json();
  state.prepared = prepared;
  for (const r of prepared.rulesets) state.rulesets.set(r.nct, r);
  return prepared;
}

function reveal(prepared) {
  const order = prepared.centers.map((c, i) => ({ c, delay: [250, 900, 1600][i] ?? 1600 + i * 500 }));
  for (const { c } of order) {
    const center = centerFromRecords({ ...c, source: "prepared" });
    center.offers.forEach(numberOf);
    state.centers.set(c.id, { ...center, shown: false, status: "waiting", statusText: "Prepared" });
  }
  renderCenters();
  for (const { c, delay } of order) {
    setTimeout(() => {
      if (state.centers.get(c.id)?.status !== "waiting") return;
      state.centers.set(c.id, centerFromRecords({ ...c, source: "prepared" }));
      renderCenters();
      renderRegistry();
      postVault();
    }, delay);
  }
}

function addedCenters() {
  return JSON.parse(sessionStorage.getItem(ADDED) ?? "[]");
}

async function addCenter(link) {
  const note = $("add-note");
  let center;
  try {
    center = await openCenter(link);
  } catch (error) {
    note.textContent = `Not added: ${error.message}`;
    return;
  }
  const id = `added-${center.records.center.id}`;
  if ([...state.centers.values()].some((c) => c.origin === center.origin)) {
    note.textContent = `${host(center.origin)} is already in the list.`;
    return;
  }
  state.centers.set(id, { ...centerFromRecords({ id, link: center.link, records: center.records, manifest: center.manifest, source: "added" }), shown: false, status: "added", statusText: "Added · not asked", reason: `${center.records.center.label}. Ask centers live to get its cohorts from its own agent.` });
  sessionStorage.setItem(ADDED, JSON.stringify([...new Set([...addedCenters(), center.link])]));
  note.textContent = `Added ${center.records.center.name}. Its manifest and offer contract checked out.`;
  renderCenters();
}

function consentCard(centers) {
  const dialog = $("consent");
  $("consent-brief").textContent = PUBLIC_BRIEF;
  const box = $("consent-centers");
  box.replaceChildren(el("legend", { textContent: "Centers" }), ...centers.map((c) => el("label", { className: "pick" },
    el("input", { type: "checkbox", checked: true, value: c.id }),
    el("span", {}, el("strong", { textContent: c.records?.center.name ?? host(c.origin) }), " ", el("span", { className: "host", textContent: host(c.origin) })))));
  dialog.showModal();
  $("consent-allow").focus();
  return new Promise((resolve) => {
    const finish = (ids) => {
      dialog.removeEventListener("close", onClose);
      $("consent-deny").onclick = null;
      $("consent-form").onsubmit = null;
      if (dialog.open) dialog.close();
      resolve(ids);
    };
    const onClose = () => finish([]);
    dialog.addEventListener("close", onClose);
    $("consent-deny").onclick = () => finish([]);
    $("consent-form").onsubmit = (event) => {
      event.preventDefault();
      finish([...box.querySelectorAll("input:checked")].map((i) => i.value));
    };
  });
}

function keySheet() {
  const dialog = $("key");
  dialog.showModal();
  $("key-note").textContent = "";
  return new Promise((resolve) => {
    const done = (setup) => {
      dialog.removeEventListener("close", onClose);
      if (dialog.open) dialog.close();
      resolve(setup);
    };
    const onClose = () => done(null);
    dialog.addEventListener("close", onClose);
    $("key-connect").onclick = () => OtariConnect.connect((text) => { $("key-note").textContent = text; });
    $("key-form").onsubmit = (event) => {
      event.preventDefault();
      const kept = keepKey($("key-input").value, { siteOrigin: location.origin });
      if (kept.problem) {
        $("key-note").textContent = kept.problem;
        return;
      }
      $("key-input").value = "";
      state.engine = null;
      done(kept.setup);
    };
    $("key-cancel").onclick = () => done(null);
  });
}

const OWN_KEY = $("consent-key").textContent;

function endJudge() {
  clearJudge(sessionStorage);
  judge.token = null;
  state.engine = null;
  $("judge").hidden = true;
  $("consent-key").textContent = OWN_KEY;
  renderKey();
}

async function renderJudge() {
  if (!judge.token && judge.address === null) return;
  const note = $("judge");
  note.hidden = false;
  const status = judge.token ? await judgeStatus(judge.token) : { active: false };
  note.dataset.state = status.active ? "active" : "refused";
  $("judge-text").textContent = status.active ? "Judge live access active" : "Judge link not recognised · Ask centers live uses your own model key";
  $("judge-clear").hidden = !status.active;
  $("judge-clear").onclick = endJudge;
  if (status.active) $("consent-key").textContent = "Each center's own cohort desk runs in this tab on TrialMatch's judge access. It receives only this public request:";
  else {
    clearJudge(sessionStorage);
    judge.token = null;
  }
  renderKey();
}

function activeSetup() {
  if (judge.token) return { key: judge.token, router: judgeRouter(location.origin), model: "" };
  const kept = tabKey();
  return kept.key ? kept : null;
}

function renderKey() {
  const kept = tabKey();
  $("forget").hidden = !kept.key;
  const setup = activeSetup();
  $("planner-key-form").hidden = Boolean(setup);
  $("planner-setup").hidden = !setup;
  $("planner-forget").hidden = Boolean(judge.token);
  if (!setup) return;
  const shown = describeSetup(setup, state.engine?.callerModel() || "the planner's model");
  $("planner-setup-text").textContent = judge.token
    ? "TrialMatch judge access · no key needed"
    : `${shown.provider} · ${MODEL || shown.model} · key ••••${shown.keyEnd} · sent only to ${shown.host}`;
}

async function engineFor(setup) {
  const same = state.engine && state.engine.byokKey === setup.key && state.engine.setupRouter === setup.router && state.engine.setupModel === setup.model;
  if (same) return state.engine;
  const engine = new Engine({ originUrl: location.origin, byokKey: setup.key, routerOverride: setup.router || OtariConnect.routerFor(setup.key), modelOverride: MODEL || setup.model, sandboxWorkerUrl: new URL("../runtime/sandbox-worker.js", import.meta.url).href });
  Object.assign(engine, { setupRouter: setup.router, setupModel: setup.model });
  engine.trace.addEventListener("event", ({ detail }) => {
    if (detail.kind === "model_call" && detail.phase === "end") log.modelCalls.push({ model: detail.respModel ?? detail.model, host: detail.routerHost, usage: detail.usage ?? null, ms: Math.round(detail.durationMs), status: detail.status });
  });
  wirePartnerConsent(engine, partnerSheet);
  await engine.loadTop();
  state.engine = engine;
  renderKey();
  return engine;
}
log.modelCalls = [];

function partnerSheet(info) {
  const dialog = $("partner");
  const contact = partnerContact(info, [...state.centers.values()]);
  $("partner-title").textContent = `Contact ${contact.name}?`;
  $("partner-origin").textContent = contact.origin;
  $("partner-request").textContent = contact.request;
  dialog.showModal();
  $("partner-deny").focus();
  return new Promise((resolve) => {
    const finish = (allowed) => {
      dialog.removeEventListener("close", onClose);
      $("partner-deny").onclick = null;
      $("partner-allow").onclick = null;
      if (dialog.open) dialog.close();
      log.planner.at(-1)?.contacts.push({ origin: contact.origin, allowed });
      resolve(allowed);
    };
    const onClose = () => finish(false);
    dialog.addEventListener("close", onClose);
    $("partner-deny").onclick = () => finish(false);
    $("partner-allow").onclick = () => finish(true);
  });
}

function plannerTurn(text) {
  const steps = el("ul", { className: "turn-steps" });
  const answer = el("div", { className: "turn-a" });
  const meta = el("span", { className: "turn-meta", textContent: "Running in this tab…" });
  const item = el("li", { className: "turn is-new" }, el("p", { className: "turn-q", textContent: text }), steps, answer, meta);
  item.dataset.state = "running";
  $("planner-log").append(item);
  const rows = new Map();
  const started = performance.now();
  const before = log.modelCalls.length;
  const close = (state, said) => {
    item.dataset.state = state;
    const calls = log.modelCalls.slice(before);
    const hosts = [...new Set(calls.map((c) => c.host))].join(", ");
    meta.replaceChildren(`${said} · ${calls.length} model call${calls.length === 1 ? "" : "s"}${hosts ? ` to ${hosts}` : ""} · ${((performance.now() - started) / 1000).toFixed(1)} s · `, el("b", { textContent: seam.counts.bytes.toLocaleString("en-GB") }), " report bytes sent");
  };
  return {
    on(event) {
      if (event.type === "tool.started") {
        const step = stepOf(event);
        const out = el("span", { className: "step-out", textContent: "…" });
        rows.set(step.id, out);
        steps.append(el("li", {}, el("span", { className: "step-who", textContent: `${step.by} →` }), el("span", { className: "mono", textContent: step.name }), el("span", { className: "step-kind", textContent: step.kind }), out));
      } else if (event.type === "tool.completed" || event.type === "tool.failed") {
        const out = rows.get(stepOf(event).id);
        const outcome = outcomeOf(event);
        out.textContent = outcome.text;
        out.dataset.tone = outcome.tone;
      } else if (event.type === "agent.output.delta" && event.visibility === "user") {
        answer.textContent += event.delta;
      } else if (event.type === "turn.completed") {
        answer.textContent = event.result.text || "The planner ran its tools and returned no text.";
        close("done", "Answered");
      }
    },
    fail(message) {
      answer.textContent = message;
      close("failed", "Not answered");
    },
  };
}

async function askPlanner(text) {
  if (state.plannerBusy || !text) return;
  const setup = activeSetup();
  if (!setup) {
    $("planner-note").textContent = "Add your model key above first. Nothing was sent.";
    $("planner-key").focus();
    return;
  }
  state.plannerBusy = true;
  $("planner-send").disabled = true;
  $("planner-note").textContent = "";
  $("planner-input").value = "";
  const entry = { at: new Date().toISOString(), text, contacts: [], outcome: "running" };
  log.planner.push(entry);
  const turn = plannerTurn(text);
  try {
    const engine = await engineFor(setup);
    for await (const event of engine.streamTurn(text)) turn.on(event);
    entry.outcome = "answered";
  } catch (error) {
    entry.outcome = "failed";
    entry.error = error.message;
    turn.fail(error.message);
  } finally {
    entry.bytesOut = seam.counts.bytes;
    state.plannerBusy = false;
    $("planner-send").disabled = false;
  }
}

function startPlanner() {
  $("planner-key-form").onsubmit = (event) => {
    event.preventDefault();
    const kept = keepKey($("planner-key").value, { baseUrl: $("planner-base").value, model: $("planner-model").value, siteOrigin: location.origin });
    $("planner-key-note").textContent = kept.problem ?? "";
    if (kept.problem) return;
    $("planner-key").value = "";
    state.engine = null;
    renderKey();
    $("planner-note").textContent = "";
    engineFor(kept.setup).catch((error) => { $("planner-note").textContent = error.message; });
  };
  $("planner-connect").onclick = () => OtariConnect.connect((said) => { $("planner-key-note").textContent = said; });
  $("planner-forget").onclick = forget;
  $("planner-form").onsubmit = (event) => {
    event.preventDefault();
    askPlanner($("planner-input").value.trim());
  };
  $("planner-input").onkeydown = (event) => {
    if (!EnterKey.sendsMessage(event) || event.shiftKey) return;
    event.preventDefault();
    $("planner-form").requestSubmit();
  };
  $("planner-sample").onclick = () => {
    $("planner-input").value = $("planner-sample").textContent;
    $("planner-form").requestSubmit();
  };
}

function forget() {
  forgetKey();
  state.engine = null;
  renderKey();
}

async function askLive() {
  if (state.liveBusy) return;
  state.liveBusy = true;
  $("live").disabled = true;
  const run = { started: new Date().toISOString(), centers: [], model: MODEL || "site default" };
  try {
    const candidates = [...state.centers.values()];
    const chosen = await consentCard(candidates);
    run.allowed = chosen;
    if (!chosen.length) {
      run.outcome = "declined";
      $("run-note").hidden = false;
      $("run-note").textContent = "No center was asked. Nothing left this tab.";
      return;
    }
    const allowAt = performance.now();
    run.allowAt = allowAt;
    const setup = activeSetup() ?? await keySheet();
    if (!setup?.key) {
      run.outcome = "no key";
      $("run-note").hidden = false;
      $("run-note").textContent = "Add a model key to ask the centers' agents. No center was asked.";
      return;
    }
    run.keyAt = performance.now();
    renderKey();
    const engine = await engineFor(setup);
    setMode("running", "Asking centers…");
    const picked = candidates.filter((c) => chosen.includes(c.id));
    for (const c of picked) {
      state.centers.set(c.id, { ...c, status: "asking", statusText: "Asking…", reason: null });
      engine.runtimeAllowedPeers.add(c.origin);
    }
    renderCenters();
    await Promise.all(picked.map(async (c) => {
      const opened = openCenter(c.link);
      const result = await askCenter({ engine, id: c.id, link: c.link, opened });
      const live = result.status === "unavailable" ? null : await opened;
      if (result.status === "answered") {
        const offers = result.read.offers;
        const complete = result.read.ok && !result.read.missing.length;
        state.centers.set(c.id, { ...c, ...live, source: "live", offers, updates: liveChanges(c.offers, offers), earlier: c.records?.records_version, shown: true, ms: result.ms, at: Date.now(), evidence: offers.reduce((n, o) => n + o.evidence.length, 0), status: complete ? "live" : "partial", statusText: complete ? "Answered" : "Answered in part", reason: [...result.read.refusals, ...(result.read.missing.length ? [`Not offered by the agent: ${result.read.missing.join(", ")}`] : [])].join(" · ") || null });
      } else {
        state.centers.set(c.id, { ...c, ...live, shown: false, offers: [], status: "unavailable", statusText: result.status === "refused" ? "Answer refused" : "Unavailable", reason: result.read ? result.read.refusals.join(" · ") : `${result.reason} No current offer from this center.` });
      }
      renderCenters();
      postVault();
      run.centers.push({ id: c.id, status: result.status, ms: result.ms, paintMs: Math.round(performance.now() - allowAt), offers: result.read?.offers.length ?? 0, refusals: result.read?.refusals ?? [], missing: result.read?.missing ?? [], reason: result.reason ?? null });
      if (result.status === "answered") await readRegistry(result.read.offers.map((o) => o.trial.nct));
    }));
    run.totalMs = Math.round(performance.now() - allowAt);
    run.outcome = "ran";
    const answered = run.centers.filter((c) => c.status === "answered").length;
    const updates = picked.flatMap((c) => (state.centers.get(c.id).updates ?? []).map((u) => ({ center: state.centers.get(c.id), update: u })));
    run.updates = updates.map(({ center, update }) => ({ center: center.id, ...update }));
    setMode(answered ? "live" : "prepared", answered ? `Live · ${answered}/${picked.length} centers · ${(run.totalMs / 1000).toFixed(1)} s${updates.length ? ` · ${updates.length} update${updates.length === 1 ? "" : "s"}` : ""}` : "No live answer");
    renderCenters();
    renderBanner(answered, picked.length, run.totalMs, updates);
  } finally {
    log.runs.push(run);
    state.liveBusy = false;
    $("live").disabled = false;
  }
}

function renderBanner(answered, asked, ms, updates) {
  const banner = $("live-banner");
  banner.hidden = false;
  banner.dataset.state = answered === asked ? "live" : "partial";
  const offerOf = (center, id) => center.offers.find((o) => o.offer_id === id) ?? center.offers[0];
  banner.replaceChildren(...[
    el("strong", { textContent: `${answered} of ${asked} centers answered live · ${(ms / 1000).toFixed(1)} s` }),
    ...updates.map(({ center, update }) => {
      const offer = offerOf(center, update.offer_id);
      return el("span", { className: "banner-update" }, el("b", { textContent: "Updated live" }), ` ${center.records.center.name} · ${update.removed ? update.offer_id : `${offer.trial.nct} ${offer.cohort.label.split(" · ")[0]}`} · ${changeText(update)}`);
    }),
    updates.length ? null : el("span", { textContent: "No change from the prepared receipt" }),
    el("span", { className: "banner-seal" }, el("b", { textContent: seam.counts.bytes.toLocaleString("en-GB") }), " report bytes sent"),
  ].filter(Boolean));
}

function previewRequest(center, offer, args, check) {
  const dialog = $("request");
  const name = center.records.center.name;
  $("request-dest").replaceChildren(el("strong", { textContent: name }), ` · ${host(center.origin)}`, el("br"), `${offer.trial.nct} · ${offer.cohort.label} · first visit ${shortDate(offer.cohort.first_visit)}`);
  $("request-check").textContent = check;
  $("request-demo").textContent = `${name} is a test publisher operated by TrialMatch. Its slots and visit dates are simulated; no hospital receives this request.`;
  $("request-fields").replaceChildren(...FIELDS.map((k) => el("tr", {}, el("th", { textContent: k }), el("td", { className: "mono", textContent: args[k] }))));
  $("request-not-sent").replaceChildren(...NOT_SENT.map((t) => el("li", { textContent: t })));
  $("request-go").textContent = `Continue to ${name}`;
  dialog.showModal();
  return new Promise((resolve) => {
    const finish = (value) => {
      dialog.removeEventListener("close", onClose);
      $("request-go").onclick = null;
      $("request-cancel").onclick = null;
      if (dialog.open) dialog.close();
      resolve(value);
    };
    const onClose = () => finish({ go: false });
    dialog.addEventListener("close", onClose);
    $("request-cancel").onclick = () => finish({ go: false });
    $("request-go").onclick = () => {
      const popup = window.open(center.bridgeUrl, "_blank", "popup,width=560,height=760");
      finish(popup ? { go: true, popup } : { go: false, blocked: true });
    };
  });
}

function showRequestResult(center, offer, result) {
  const card = document.querySelector(`[data-center="${center.id}"]`);
  const tone = result.status === "received" ? "ok" : result.status === "unknown" ? "warn" : "quiet";
  const headline = result.status === "received" ? "Request received" : result.status === "unknown" ? "Outcome unknown" : result.status === "declined" ? "Request not sent" : "Request refused by the center";
  const body = result.status === "received"
    ? `${result.message} Receipt ${result.receipt_id}.`
    : result.status === "unknown" ? `${result.message} It was not sent again. Look up the receipt in the center's window or on its site before trying again.` : result.message;
  card?.querySelector(".request-result")?.remove();
  const next = result.status === "received" ? el("p", { className: "next-steps", textContent: "What happens next: in a real deployment, the center's research coordinator reviews the request and contacts the referring navigator to arrange pre-screening, with the physician dossier in hand. In this demo the test center only records the request in its ledger. Nobody is contacted and no slot is held." }) : null;
  card?.append(el("div", { className: `request-result tone-${tone}`, role: "status" }, el("strong", { textContent: `${headline} · ${offer.trial.nct} ${offer.cohort.label}` }), el("p", { textContent: body }), next));
}

async function startRequest(center, offer) {
  const entry = { offer_id: offer.offer_id, at: new Date().toISOString() };
  log.requests.push(entry);
  let live;
  try {
    live = await openCenter(center.link);
  } catch (error) {
    entry.outcome = "unavailable";
    showRequestResult(center, offer, { status: "refused", message: `${host(center.origin)} could not be reached: ${error.message} Nothing was sent.` });
    return;
  }
  const plan = slotRequestPlan(offer, center, live, new Date());
  if (plan.problem) {
    entry.outcome = "refused-before-preview";
    showRequestResult(center, offer, { status: "refused", message: plan.problem });
    return;
  }
  const target = { ...center, ...live, bridgeUrl: plan.bridgeUrl };
  const args = requestArgs(offer);
  const check = `Offer version ${offer.offer_version} matches what ${live.records.center.name} publishes now, valid until ${shortDate(live.records.valid_until)}.`;
  const choice = await previewRequest(target, offer, args, check);
  entry.args = args;
  if (!choice.go) {
    entry.outcome = choice.blocked ? "popup-blocked" : "cancelled";
    showRequestResult(center, offer, { status: "declined", message: choice.blocked ? "Allow pop-ups for this page: the center confirms in its own window. Nothing was sent." : "Cancelled before anything was sent." });
    return;
  }
  const result = await requestSlot({ center: target, args, preview: async () => choice.popup });
  entry.outcome = result.status;
  entry.result = result;
  showRequestResult(center, offer, result);
}

async function start() {
  window.addEventListener("message", (event) => { if (seam.receive(event)) renderSeam(); });
  renderSeam();
  $("vault").addEventListener("load", () => { vaultLoaded = true; postVault(); });
  $("vault").src = "./vault/";
  $("live").onclick = askLive;
  $("sweep").onclick = sweep;
  $("forget").onclick = forget;
  startPlanner();
  $("add-center").onsubmit = (event) => {
    event.preventDefault();
    const value = $("center-url").value.trim();
    if (value) addCenter(value);
  };
  renderKey();
  renderJudge();
  const connected = await finishConnect();
  if (connected) $("run-note").textContent = connected.message;
  const prepared = await loadPrepared();
  setMode("prepared", "Prepared receipt");
  reveal(prepared);
  for (const link of addedCenters()) await addCenter(link);
  await readRegistry([...new Set(prepared.centers.flatMap((c) => c.records.trials.map((t) => t.nct)))]);
}

start();
