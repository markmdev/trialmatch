import { Engine } from "../runtime/engine.js";
import { OtariConnect } from "../runtime/otari-connect.js";
import { PUBLIC_BRIEF, asFailure, askCenter, failureText, forgetCenter, host, openCenter, splitLink } from "./centers.js";
import { fullDate } from "./dates.js";
import { finishConnect, forgetKey, keepKey, startConnect, tabKey } from "./key.js";
import { FIELDS, NOT_SENT, requestArgs, requestSlot } from "./request.js";
import { readStudy, rulesetFromStudy } from "./rules.js";
import { liveChanges, liveTally, offerAction, offersFrom, receiptLabel, resultApplies, slotRequestPlan, staleness, supersededBy, unchangedText } from "./offers.js";
import { createSeam } from "./seam.js";
import { clearJudge, judgeRouter, judgeSession, judgeStatus } from "./judge.js";
import { EnterKey } from "../runtime/enter-key.js";
import { describeSetup } from "./providers.js";
import { outcomeOf, partnerContact, plannerAnswer, plannerProblem, stepOf, wirePartnerConsent } from "./planner.js";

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
  notice: null,
  selected: null,
  opened: null,
  results: new Map(),
  receipts: [],
  check: null,
  asked: new Set(),
  lastAskMs: 0,
  liveBusy: false,
  awaitingKey: null,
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
const CHANGE = {
  status: (c) => `${SITE[c.from] ?? c.from} → ${SITE[c.to] ?? c.to}`,
  slots_open: (c) => `${c.from} → ${c.to} slot${c.to === 1 ? "" : "s"}`,
  first_visit: (c) => `first visit ${fullDate(c.from)} → ${fullDate(c.to)}`,
  stipend: (c) => `stipend now: ${c.to}`,
};
const changeText = (update) => (update.added ? "New cohort" : update.removed ? "No longer offered" : update.changes.map((c) => CHANGE[c.field](c)).join(" · "));
const title = (s) => s.charAt(0) + s.slice(1).toLowerCase().replaceAll("_", " ");

function numberOf(offer) {
  if (!numbers.has(offer.offer_id)) numbers.set(offer.offer_id, numbers.size + 1);
  return numbers.get(offer.offer_id);
}

function vaultOffer(center, offer) {
  const live = state.registry.get(offer.trial.nct);
  return {
    ...(center.superseded ? { superseded: supersededBy(offer, center.superseded) } : {}),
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

function setCenter(id, center) {
  state.centers.set(id, center);
  if (state.check?.centerId === id) state.check = null;
}

const vault = () => $("vault").contentWindow;
let vaultLoaded = false;
function postVault() {
  if (!vaultLoaded) return;
  const offers = [...state.centers.values()].filter((c) => c.shown).flatMap((c) => c.offers.map((offer) => vaultOffer(c, offer)));
  const needed = new Set(offers.map((o) => o.nct));
  const rulesets = [...state.rulesets.values()].filter((r) => needed.has(r.nct));
  const payload = { type: "trialmatch-public/v1", rulesets, offers, receipt: { label: receiptLabel([...state.centers.values()], state.asked, state.prepared?.published ?? "") } };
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
const nameOf = (center) => center.records?.center.name ?? host(center.origin);
const ours = (center) => Boolean(state.prepared?.centers.some((c) => c.id === center.id));
const SVG = "http://www.w3.org/2000/svg";
function chevron() {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ class: "chev", viewBox: "0 0 10 10", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", "M3.5 1.5 7 5 3.5 8.5");
  svg.append(path);
  return svg;
}
const RESULT = {
  received: { tone: "ok", headline: "Receipt recorded" },
  unknown: { tone: "warn", headline: "Outcome unknown" },
  declined: { tone: "quiet", headline: "Request not sent" },
  unconfirmed: { tone: "warn", headline: "Offer not confirmed" },
  refused: { tone: "quiet", headline: "Request refused" },
};

function slipRecord(center) {
  const records = center.records;
  if (!records) return "added earlier · not loaded";
  const parts = [center.earlier && center.earlier !== records.records_version ? `Records ${center.earlier} → ${records.records_version}` : `Records ${records.records_version}`];
  if (center.status === "unavailable") parts.push(`${host(center.origin)} · no live answer`);
  else if (center.source === "live") parts.push(`asked live · ${(center.ms / 1000).toFixed(1)} s${center.evidence ? ` · ${center.evidence} memo quotes checked` : ""}`);
  else if (center.status === "asking") parts.push("asking its agent");
  else parts.push(center.source === "added" ? "added · not asked" : "prepared");
  return parts.join(" · ");
}

function actionFor(center, offer) {
  return offerAction(offer, { records: center.records, superseded: center.superseded?.records_version ?? null, registryStatus: state.registry.get(offer.trial.nct)?.status ?? null });
}

function select(offerId) {
  state.check = null;
  state.selected = state.selected === offerId ? null : offerId;
  state.opened = state.selected;
  renderCenters();
}

const SENT = new Set(["received", "unknown"]);
const receiptsFor = (offerId) => state.receipts.filter((r) => r.about.offer_id === offerId);

function resultBlock(result) {
  const { about } = result;
  const { tone, headline } = RESULT[result.status];
  const { own } = about;
  const body = result.status === "received"
    ? `${result.message} Receipt ${result.receipt_id}.`
    : result.status === "unknown" ? `${result.message} It was not sent again. Look up the receipt in the center's window or on its site before trying again.` : result.message;
  const next = result.status === "received" ? el("p", { className: "next-steps", textContent: own
    ? "TrialMatch operates this test center. It only recorded the request in its ledger: nobody is contacted, no slot is held and no clinical visit is booked."
    : `TrialMatch does not operate ${host(about.origin)} and cannot say what it does with the request. The statement above is its own.` }) : null;
  const sent = SENT.has(result.status) ? el("p", { className: "mono sent-for", textContent: `${about.offer_version} · ${about.slot_id}` }) : null;
  return el("div", { className: `request-result tone-${tone}`, role: "status" }, el("strong", { textContent: `${result.status === "received" && own ? "Simulated receipt recorded" : headline} · ${about.nct} ${about.label}` }), el("p", { textContent: body }), sent, next);
}

function offerDetail(center, offer, action, update, id) {
  const reg = state.registry.get(offer.trial.nct);
  const records = center.records;
  const noted = state.results.get(offer.offer_id);
  const result = noted && resultApplies(noted, offer) ? noted : null;
  const checking = state.check?.offerId === offer.offer_id && state.check.phase === "checking";
  const study = el("a", { href: `https://clinicaltrials.gov/study/${offer.trial.nct}`, target: "_blank", rel: "noopener noreferrer", textContent: "open record" });
  const registry = !reg ? "Reading the registry…" : reg.error ? "Registry unavailable just now" : `${title(reg.status)} · updated ${fullDate(reg.version)}`;
  const facts = el("dl", { className: "facts" },
    el("dt", { textContent: "Stipend" }), el("dd", { textContent: offer.cohort.stipend === "none" ? "None published" : offer.cohort.stipend }),
    el("dt", { textContent: "Offer" }), el("dd", {}, el("span", { className: "mono", textContent: offer.offer_version }), ` · valid until ${fullDate(records.valid_until)}`),
    el("dt", { textContent: "Registry" }), el("dd", {}, `${registry} · `, study));
  let act;
  if (action.can) {
    const button = el("button", { className: "btn quiet request", type: "button", disabled: checking, textContent: checking ? "Checking the offer is current…" : result?.status === "unconfirmed" ? "Try again" : ours(center) ? "Preview demo slot request" : "Preview slot request" });
    button.dataset.focusKey = `request:${offer.offer_id}`;
    button.onclick = () => startRequest(center.id, offer.offer_id);
    act = el("div", { className: "offer-act" }, button, el("span", { className: "act-note", textContent: ours(center) ? "Simulated slot · sends 4 public fields, nothing from the report" : `Sends 4 public fields to ${host(center.origin)} · nothing from the report` }));
  } else {
    const ask = action.kind === "superseded" ? el("button", { className: "btn quiet", type: "button", disabled: state.liveBusy, textContent: `Ask ${nameOf(center)} live` }) : null;
    if (ask) {
      ask.dataset.focusKey = `ask:${center.id}`;
      ask.onclick = () => askLive([center.id]);
    }
    act = el("div", { className: "offer-act" }, result?.status === "refused" ? null : el("p", { className: "offer-why", textContent: action.why }), ask);
  }
  const live = update ? el("div", { className: "live-update" },
    el("strong", { textContent: "Updated live from center agent" }),
    el("span", { className: "change", textContent: changeText(update) }),
    update.quote ? el("q", { textContent: update.quote.quote }) : null,
    update.quote ? el("span", { className: "quote-check", textContent: `Memo ${update.quote.memo_id}, quoted word for word and checked against ${records.records_version}` }) : null) : null;
  return el("div", { className: `offer-detail${state.opened === offer.offer_id ? " is-new" : ""}`, id, role: "region", ariaLabel: `Offer ${pad(numberOf(offer))} details` }, live, facts, act, result ? resultBlock(result) : null, ...receiptsFor(offer.offer_id).map(resultBlock));
}

function offerRow(center, offer) {
  const reg = state.registry.get(offer.trial.nct);
  const open = offer.cohort.status === "open";
  const action = actionFor(center, offer);
  const update = center.updates?.find((u) => u.offer_id === offer.offer_id);
  const received = receiptsFor(offer.offer_id).some((r) => r.status === "received");
  const selected = state.selected === offer.offer_id;
  const id = `offer-detail-${pad(numberOf(offer))}`;
  const flag = action.kind === "expired" ? "Records expired" : action.kind === "superseded" ? "Superseded · ask live" : action.kind === "visit-passed" ? "Visit passed" : reg?.status === "RECRUITING" && !open ? "registry says recruiting" : "";
  const pick = el("button", { className: "offer-pick", type: "button", ariaExpanded: String(selected) },
    el("span", { className: "num", textContent: pad(numberOf(offer)) }),
    el("span", { className: "offer-main" },
      el("span", { className: "offer-t", title: offer.trial.short }, el("span", { className: "nct", textContent: offer.trial.nct }), offer.trial.short),
      el("span", { className: "offer-c", textContent: offer.cohort.label }),
      el("span", { className: "cells" },
        el("span", { className: `st st-${offer.cohort.status}` }, el("i", { ariaHidden: "true" }), SITE[offer.cohort.status] ?? offer.cohort.status),
        el("span", { className: "sl", textContent: open ? `${offer.cohort.slots_open} slot${offer.cohort.slots_open === 1 ? "" : "s"}` : "" }),
        el("span", { className: "visit", textContent: open ? `first visit ${fullDate(offer.cohort.first_visit)}` : "" }),
        flag ? el("span", { className: "flag", textContent: flag }) : null),
      update && !selected ? el("span", { className: "row-note live", textContent: `Updated live · ${changeText(update)}` }) : null,
      received ? el("span", { className: "row-note ok", textContent: ours(center) ? "Simulated receipt recorded" : "Receipt recorded" }) : null));
  pick.append(chevron());
  pick.setAttribute("aria-controls", id);
  pick.dataset.focusKey = `pick:${offer.offer_id}`;
  pick.onclick = () => select(offer.offer_id);
  const row = el("li", { className: `offer${update ? " updated" : ""}${selected ? " selected" : ""}` }, pick, selected ? offerDetail(center, offer, action, update, id) : null);
  row.dataset.offer = offer.offer_id;
  row.dataset.action = action.kind;
  return row;
}

function centerCard(center) {
  const fresh = !shownCenters.has(`${center.id}:${center.shown}`);
  shownCenters.add(`${center.id}:${center.shown}`);
  const head = el("header", { className: "slip-head" },
    el("div", {}, el("strong", { textContent: nameOf(center) }), el("span", { className: ours(center) ? "tag" : "tag added", textContent: ours(center) ? "Test center" : "Added by you" })),
    el("span", { className: "slip-state", textContent: center.statusText }),
    el("span", { className: "slip-rec", textContent: slipRecord(center) }));
  const card = el("article", { className: `slip center-${center.status}${fresh ? " is-new" : ""}${fresh && center.source === "live" ? " answered" : ""}` }, head);
  card.dataset.center = center.id;
  card.dataset.state = SLIP_STATE[center.status] ?? "prepared";
  if (center.reason) card.append(el("p", { className: "slip-reason", textContent: center.reason }));
  if (center.status === "unavailable") {
    const retry = el("button", { className: "btn quiet retry", type: "button", disabled: state.liveBusy, textContent: `Retry ${nameOf(center)}` });
    retry.dataset.focusKey = `retry:${center.id}`;
    retry.onclick = () => retryCenter(center.id);
    card.append(el("div", { className: "slip-retry" }, retry, el("span", { className: "act-note", textContent: state.liveBusy ? "Retry is ready as soon as the current ask finishes" : `Sends the same public request to ${host(center.origin)} · nothing from the report` })));
  }
  if (center.status === "remembered") {
    const load = el("button", { className: "btn quiet", type: "button", disabled: Boolean(center.loading), textContent: `Load ${host(center.origin)}` });
    load.dataset.focusKey = `load:${center.id}`;
    load.onclick = () => reloadCenter(center);
    const drop = el("button", { className: "link", type: "button", textContent: "Remove" });
    drop.dataset.focusKey = `drop:${center.id}`;
    drop.onclick = () => dropCenter(center);
    card.append(el("div", { className: "slip-retry" }, load, drop));
  }
  const listed = center.shown ? center.offers : [];
  const unlisted = state.receipts.filter((r) => r.about.center === center.id && !listed.some((o) => o.offer_id === r.about.offer_id));
  if (unlisted.length) card.append(el("div", { className: "slip-receipts" }, ...unlisted.map(resultBlock)));
  if (listed.length) card.append(el("ul", { className: "offers" }, ...listed.map((offer) => offerRow(center, offer))));
  return card;
}

function renderCenters() {
  const focused = document.activeElement?.dataset?.focusKey;
  const all = [...state.centers.values()];
  $("centers").replaceChildren(...all.map(centerCard));
  state.opened = null;
  if (focused) document.querySelector(`[data-focus-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  const added = all.filter((c) => !ours(c));
  $("run-meta").textContent = `${all.length - added.length} test centers · simulated slots${added.length ? ` · ${added.length} added by you` : ""}`;
  $("added-note").hidden = !added.length;
  $("added-note").textContent = added.length ? ` Added by you: ${[...new Set(added.map((c) => host(c.origin)))].join(", ")}. Not run or verified by TrialMatch.` : "";
  const note = state.mode === "prepared"
    ? "Prepared receipt from the centers' published records. Select an offer for its details, or ask live to have each center's own agent answer."
    : state.mode === "running" ? "Each center's own agent is answering the public request. Offers are checked against the center's published records here."
    : liveTally(all, state.asked).down.length ? "Every offer shown was checked against its center's published records. A center that did not answer says why on its card."
    : "Each center you asked answered through its own agent. Every proposal was checked against the center's published records before it was shown.";
  $("run-note").textContent = state.notice ?? note;
  $("run-note").hidden = false;
}

function renderRegistry() {
  const ncts = [...new Set([...state.centers.values()].filter((c) => c.shown).flatMap((c) => c.offers.map((o) => o.trial.nct)))];
  $("registry").tBodies[0].replaceChildren(...ncts.map((nct) => {
    const r = state.registry.get(nct);
    return el("tr", {},
      el("td", {}, el("a", { className: "nct", href: `https://clinicaltrials.gov/study/${nct}`, target: "_blank", rel: "noopener noreferrer", textContent: nct })),
      el("td", { textContent: r ? (r.error ? "Unavailable" : title(r.status)) : "Reading…" }),
      el("td", { textContent: r?.version ? fullDate(r.version) : "" }));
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

function centerFromRecords({ id, link, records, manifest, source }) {
  const { origin, network } = splitLink(link);
  const offers = offersFrom(records, new Date());
  const historical = source !== "live" && offers.some((o) => o.historical);
  return { id, link, origin, network, records, manifest, source, offers, historical, shown: true, status: source === "live" ? "live" : "prepared", statusText: source === "live" ? "Answered" : historical ? "Historical" : "Prepared", reason: historical ? `Records valid until ${fullDate(records.valid_until)} have expired. Shown for reference; slot requests are off.` : null, superseded: null, at: Date.now() };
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
    setCenter(c.id, { ...center, shown: false, status: "waiting", statusText: "Prepared" });
  }
  renderCenters();
  return Promise.all(order.map(({ c, delay }) => new Promise((resolve) => {
    setTimeout(() => {
      if (state.centers.get(c.id)?.status === "waiting") {
        setCenter(c.id, centerFromRecords({ ...c, source: "prepared" }));
        renderCenters();
        renderRegistry();
        postVault();
      }
      resolve();
    }, delay);
  })));
}

function addedCenters() {
  return JSON.parse(sessionStorage.getItem(ADDED) ?? "[]").filter((link) => typeof link === "string" && URL.canParse(link));
}

const keepAdded = (links) => sessionStorage.setItem(ADDED, JSON.stringify([...new Set(links)]));
const linkHost = (link) => (URL.canParse(link) ? host(link) : "That address");

function rememberedCenter(link) {
  const { origin, network } = splitLink(link);
  return { id: `remembered-${origin}`, link, origin, network, records: null, manifest: null, source: "added", offers: [], shown: false, status: "remembered", statusText: "Not contacted", reason: `You added ${host(origin)} earlier in this tab. It has not been contacted since this page loaded.`, superseded: null };
}

async function readCenter(link) {
  try {
    return { center: await openCenter(link) };
  } catch (error) {
    return { problem: failureText(asFailure(error), linkHost(link)) };
  }
}

function listCenter(center) {
  const all = [...state.centers.values()];
  const listed = all.find((c) => c.origin === center.origin);
  if (listed?.records) return { added: false, said: `${host(center.origin)} is already in the list.` };
  const sameId = all.find((c) => c.records?.center.id === center.records.center.id);
  if (sameId) return { added: false, said: `${host(center.origin)} publishes center ID “${center.records.center.id}”, which ${host(sameId.origin)} already uses in this list. It was not added, because two centers with one ID cannot be told apart.` };
  if (listed) state.centers.delete(listed.id);
  const id = `added-${center.records.center.id}`;
  setCenter(id, { ...centerFromRecords({ id, link: center.link, records: center.records, manifest: center.manifest, source: "added" }), shown: false, status: "added", statusText: "Added · not asked", reason: `${host(center.origin)} describes itself as “${center.records.center.label}”. TrialMatch does not run it. Ask centers live to get its cohorts from its own agent.` });
  keepAdded([...addedCenters(), center.link]);
  renderCenters();
  return { added: true, said: `Added ${center.records.center.name} from ${host(center.origin)}. Its manifest and offer contract checked out.` };
}

async function addCenter(link) {
  const read = await readCenter(link);
  return read.center ? listCenter(read.center) : { added: false, said: `Not added. ${read.problem}` };
}

async function reloadCenter(center) {
  const loading = { ...center, loading: true, statusText: "Loading…", reason: `Reading what ${host(center.origin)} publishes now.` };
  setCenter(center.id, loading);
  renderCenters();
  const read = await readCenter(center.link);
  if (state.centers.get(center.id) !== loading) return;
  const outcome = read.center ? listCenter(read.center) : { added: false, said: read.problem };
  if (outcome.added) return;
  setCenter(center.id, { ...center, statusText: read.center ? "Not loaded" : "Load failed", reason: outcome.said });
  renderCenters();
}

function dropCenter(center) {
  state.centers.delete(center.id);
  keepAdded(addedCenters().filter((link) => link !== center.link));
  renderCenters();
}

// WHY: a dialog's close event arrives after close() returns; answering only on that event keeps it from reaching the next prompt.
function answerOf(dialog, unanswered, wire) {
  return new Promise((resolve) => {
    let chosen = unanswered;
    wire((value) => {
      if (!dialog.open) return;
      chosen = value;
      dialog.close();
    });
    dialog.addEventListener("close", () => resolve(chosen), { once: true });
  });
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
  return answerOf(dialog, [], (answer) => {
    $("consent-deny").onclick = () => answer([]);
    $("consent-form").onsubmit = (event) => {
      event.preventDefault();
      answer([...box.querySelectorAll("input:checked")].map((i) => i.value));
    };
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

async function partnerSheet(info) {
  const dialog = $("partner");
  const contact = partnerContact(info, [...state.centers.values()]);
  $("partner-title").textContent = `Contact ${contact.name}?`;
  $("partner-origin").textContent = contact.origin;
  $("partner-request").textContent = contact.request;
  dialog.showModal();
  $("partner-deny").focus();
  const allowed = await answerOf(dialog, false, (answer) => {
    $("partner-deny").onclick = () => answer(false);
    $("partner-allow").onclick = () => answer(true);
  });
  log.planner.at(-1)?.contacts.push({ origin: contact.origin, allowed });
  return allowed;
}

const centerOfTool = (tool) => [...state.centers.values()].find((c) => tool.startsWith(`${c.id}_`)) ?? null;

async function showPublished(step, center, entry) {
  let live;
  try {
    live = await openCenter(center.link);
  } catch (error) {
    entry.published.push({ center: center.id, failure: asFailure(error).kind });
    return;
  }
  const { records } = live;
  entry.published.push({ center: center.id, version: records.records_version });
  step.append(el("ul", { className: "step-facts", ariaLabel: `Published by ${records.center.name}` },
    el("li", { className: "facts-from", textContent: `From ${records.center.name}'s published records, read by this page · ${records.records_version} · valid until ${fullDate(records.valid_until)}` }),
    ...offersFrom(records, new Date()).map((offer) => {
      const open = offer.cohort.status === "open" && !offer.historical;
      return el("li", {},
        el("span", { className: "nct", textContent: offer.trial.nct }),
        el("span", { textContent: offer.cohort.label }),
        el("span", { className: `st st-${offer.cohort.status}` }, el("i", { ariaHidden: "true" }), offer.historical ? "Records expired" : SITE[offer.cohort.status] ?? offer.cohort.status),
        open ? el("span", { textContent: `${offer.cohort.slots_open} slot${offer.cohort.slots_open === 1 ? "" : "s"} · first visit ${fullDate(offer.cohort.first_visit)}` }) : null);
    })));
}

function plannerTurn(text, entry) {
  const steps = el("ul", { className: "turn-steps" });
  const answer = el("div", { className: "turn-a" });
  const meta = el("span", { className: "turn-meta", textContent: "Running in this tab…" });
  const item = el("li", { className: "turn is-new" }, el("p", { className: "turn-q", textContent: text }), steps, answer, meta);
  item.dataset.state = "running";
  $("planner-log").append(item);
  const rows = new Map();
  const failed = [];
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
        const row = el("li", {}, el("span", { className: "step-who", textContent: `${step.by} →` }), el("span", { className: "mono", textContent: step.name }), el("span", { className: "step-kind", textContent: step.kind }), out);
        rows.set(step.id, { out, row });
        steps.append(row);
      } else if (event.type === "tool.completed" || event.type === "tool.failed") {
        const { out, row } = rows.get(stepOf(event).id);
        const center = centerOfTool(event.tool.name);
        const outcome = outcomeOf(event, center ? nameOf(center) : "This center");
        out.textContent = outcome.text;
        out.dataset.tone = outcome.tone;
        if (center && outcome.tone === "warn") failed.push({ raw: event.error ?? event.resultPreview, plain: outcome.text });
        if (center && outcome.tone === "ok") showPublished(row, center, entry);
      } else if (event.type === "agent.output.delta" && event.visibility === "user") {
        if (!failed.length) answer.textContent += event.delta;
      } else if (event.type === "turn.completed") {
        answer.textContent = plannerAnswer(event.result.text, failed) || "The planner ran its tools and returned no text.";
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
  const entry = { at: new Date().toISOString(), text, contacts: [], published: [], outcome: "running" };
  log.planner.push(entry);
  const turn = plannerTurn(text, entry);
  try {
    const engine = await engineFor(setup);
    for await (const event of engine.streamTurn(text)) turn.on(event);
    entry.outcome = "answered";
  } catch (error) {
    entry.outcome = "failed";
    entry.error = String(error?.message ?? error);
    turn.fail(plannerProblem(error));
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
    const waiting = state.awaitingKey;
    state.awaitingKey = null;
    if (waiting) askLive(waiting.ids);
    else engineFor(kept.setup).catch((error) => { $("planner-note").textContent = plannerProblem(error); });
  };
  $("planner-connect").onclick = () => startConnect((said) => { $("planner-key-note").textContent = said; }, state.awaitingKey);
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

const WITHHELD = "Its offers are withheld until it answers. The other centers are unaffected.";

function settleCenter(c, result, live) {
  if (result.status === "answered") {
    const offers = result.read.offers;
    const complete = result.read.ok && !result.read.missing.length;
    return { ...c, ...live, source: "live", offers, updates: liveChanges(c.shown ? c.offers : c.withheld ?? [], offers), comparedWith: c.source === "live" ? "live" : "prepared", withheld: null, earlier: c.records?.records_version, shown: true, superseded: null, ms: result.ms, at: Date.now(), evidence: offers.reduce((n, o) => n + o.evidence.length, 0), status: complete ? "live" : "partial", statusText: complete ? "Answered" : "Answered in part", reason: [...result.read.refusals, ...(result.read.missing.length ? [`Not offered by the agent: ${result.read.missing.join(", ")}`] : [])].join(" · ") || null };
  }
  const reason = result.status === "refused"
    ? `${nameOf(c)}'s answer was refused: ${result.read.refusals.join(" · ")}. ${WITHHELD}`
    : `${failureText(result.failure, nameOf(c))} ${WITHHELD}`;
  return { ...c, ...live, shown: false, offers: [], withheld: c.shown ? c.offers : c.withheld, updates: [], status: "unavailable", statusText: result.status === "refused" ? "Answer refused" : "Unavailable", reason };
}

async function askOne(engine, c, allowAt, run) {
  forgetCenter(engine, c.link);
  const opened = openCenter(c.link);
  const result = await askCenter({ engine, id: c.id, link: c.link, opened });
  const live = result.status === "unavailable" ? null : await opened;
  const settled = settleCenter(c, result, live);
  setCenter(c.id, settled);
  if (c.offers.some((o) => o.offer_id === state.selected) && !settled.offers.some((o) => o.offer_id === state.selected)) state.selected = null;
  renderCenters();
  postVault();
  run.centers.push({ id: c.id, status: result.status, ms: result.ms, paintMs: Math.round(performance.now() - allowAt), offers: result.read?.offers.length ?? 0, refusals: result.read?.refusals ?? [], missing: result.read?.missing ?? [], failure: result.failure?.kind ?? null, detail: result.failure?.facts.detail ?? null });
  if (result.status === "answered") await readRegistry(result.read.offers.map((o) => o.trial.nct));
}

async function runAsk(ids, { consent }) {
  if (state.liveBusy) return;
  state.liveBusy = true;
  state.notice = null;
  $("live").disabled = true;
  const run = { started: new Date().toISOString(), centers: [], model: MODEL || "site default", retry: !consent };
  const before = new Map(state.centers);
  try {
    const setup = activeSetup();
    if (!setup) {
      run.outcome = "no key";
      state.awaitingKey = { ids };
      state.notice = "Add a model key to ask the centers' agents. No center was asked.";
      $("planner-key-note").textContent = "Ask centers live runs each center's agent on your model key. Add one here and the ask continues.";
      $("planner-key-form").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      $("planner-key").focus({ preventScroll: true });
      renderCenters();
      return;
    }
    const candidates = [...state.centers.values()].filter((c) => c.records && (!ids || ids.includes(c.id)));
    const chosen = consent ? await consentCard(candidates) : candidates.map((c) => c.id);
    run.allowed = chosen;
    if (!chosen.length) {
      run.outcome = "declined";
      state.notice = "No center was asked. Nothing left this tab.";
      renderCenters();
      return;
    }
    const allowAt = performance.now();
    run.allowAt = allowAt;
    const picked = candidates.filter((c) => chosen.includes(c.id));
    for (const c of picked) setCenter(c.id, { ...c, status: "asking", statusText: "Asking…", reason: null });
    setMode("running", "Asking centers…");
    renderCenters();
    let engine;
    try {
      engine = await engineFor(setup);
    } catch (error) {
      run.outcome = "not started";
      run.detail = String(error?.message ?? error);
      for (const c of picked) setCenter(c.id, before.get(c.id));
      state.notice = "The live ask could not start, so no center was contacted. Try again.";
      if (state.asked.size) renderLive();
      else {
        setMode("prepared", "Prepared receipt");
        renderCenters();
      }
      return;
    }
    for (const c of picked) {
      engine.runtimeAllowedPeers.add(c.origin);
      state.asked.add(c.id);
    }
    await Promise.all(picked.map((c) => askOne(engine, c, allowAt, run)));
    run.totalMs = Math.round(performance.now() - allowAt);
    state.lastAskMs = run.totalMs;
    run.outcome = "ran";
    const updates = picked.flatMap((c) => (state.centers.get(c.id).updates ?? []).map((u) => ({ center: state.centers.get(c.id), update: u })));
    run.updates = updates.map(({ center, update }) => ({ center: center.id, ...update }));
    if (!state.selected && updates.length) state.selected = updates[0].update.offer_id;
    renderLive();
  } finally {
    log.runs.push(run);
    state.liveBusy = false;
    $("live").disabled = false;
    renderCenters();
  }
}

const askLive = (ids = null) => runAsk(ids, { consent: true });
const retryCenter = (id) => runAsk([id], { consent: false });

function renderLive() {
  const { asked, answered, down } = liveTally([...state.centers.values()], state.asked);
  const updates = answered.flatMap((center) => (center.updates ?? []).map((update) => ({ center, update })));
  const took = `${(state.lastAskMs / 1000).toFixed(1)} s`;
  setMode(answered.length ? "live" : "prepared", answered.length ? `Live · ${answered.length}/${asked.length} centers · ${took}${updates.length ? ` · ${updates.length} update${updates.length === 1 ? "" : "s"}` : ""}` : "No live answer");
  renderCenters();
  const banner = $("live-banner");
  banner.hidden = false;
  banner.dataset.state = down.length ? "partial" : "live";
  const offerOf = (center, id) => center.offers.find((o) => o.offer_id === id) ?? center.offers[0];
  banner.replaceChildren(...[
    el("strong", { textContent: `${answered.length} of ${asked.length} centers answered live · ${took}` }),
    ...down.map((center) => el("span", { className: "banner-down" }, el("b", { textContent: nameOf(center) }), " unavailable · retry on its card")),
    ...updates.map(({ center, update }) => {
      const offer = offerOf(center, update.offer_id);
      return el("span", { className: "banner-update" }, el("b", { textContent: "Updated live" }), ` ${center.records.center.name} · ${update.removed ? update.offer_id : `${offer.trial.nct} ${offer.cohort.label.split(" · ")[0]}`} · ${changeText(update)}`);
    }),
    updates.length || down.length ? null : el("span", { textContent: unchangedText(answered) }),
    el("span", { className: "banner-seal" }, el("b", { textContent: seam.counts.bytes.toLocaleString("en-GB") }), " report bytes sent"),
  ].filter(Boolean));
}

function previewRequest(center, offer, args, check, current) {
  const dialog = $("request");
  const name = center.records.center.name;
  $("request-dest").replaceChildren(el("strong", { textContent: name }), ` · ${host(center.origin)}`, el("br"), `${offer.trial.nct} · ${offer.cohort.label} · first visit ${fullDate(offer.cohort.first_visit)}`);
  $("request-check").textContent = check;
  $("request-title").textContent = ours(center) ? "Preview a demo slot request" : `Preview a slot request to ${host(center.origin)}`;
  $("request-demo").textContent = ours(center)
    ? `${name} is a test center operated by TrialMatch. Its slots and visit dates are simulated. No hospital receives this request and no clinical visit is booked.`
    : `You added ${host(center.origin)}. TrialMatch does not operate it and has not verified who does. It describes itself as “${center.records.center.label}”.`;
  $("request-fields").replaceChildren(...FIELDS.map((k) => el("tr", {}, el("th", { textContent: k }), el("td", { className: "mono", textContent: args[k] }))));
  $("request-not-sent").replaceChildren(...NOT_SENT.map((t) => el("li", { textContent: t })));
  $("request-go").textContent = `Continue to ${name}`;
  dialog.showModal();
  return answerOf(dialog, { go: false }, (answer) => {
    $("request-cancel").onclick = () => answer({ go: false });
    $("request-go").onclick = () => {
      if (!current()) {
        answer({ go: false, changed: true });
        return;
      }
      const popup = window.open(center.bridgeUrl, "_blank", "popup,width=560,height=760");
      answer(popup ? { go: true, popup } : { go: false, blocked: true });
    };
  });
}

function noteRequest(about, result) {
  if (SENT.has(result.status)) state.receipts.push({ ...result, about });
  else state.results.set(about.offer_id, { ...result, about });
  renderCenters();
}

// WHY: whatever reason a center gives for refusing, the records it publishes now say whether the offers shown are still its own.
function markStale(center, live) {
  const stale = staleness(center, live.records);
  if (stale === "superseded") setCenter(center.id, { ...center, superseded: live.records });
  else if (stale === "expired") setCenter(center.id, { ...center, records: live.records, historical: true, statusText: "Historical", offers: center.offers.map((o) => ({ ...o, historical: true, requestable: false })), reason: `Records valid until ${fullDate(live.records.valid_until)} have expired. Shown for reference; slot requests are off.` });
  else return;
  postVault();
}

async function startRequest(centerId, offerId) {
  const center = state.centers.get(centerId);
  const offer = center?.shown ? center.offers.find((o) => o.offer_id === offerId) : null;
  if (!offer || state.check?.offerId === offerId || !actionFor(center, offer).can) {
    renderCenters();
    return;
  }
  const about = { center: centerId, origin: center.origin, own: ours(center), offer_id: offer.offer_id, offer_version: offer.offer_version, slot_id: offer.slot_id, nct: offer.trial.nct, label: offer.cohort.label };
  const entry = { offer_id: offer.offer_id, at: new Date().toISOString() };
  log.requests.push(entry);
  const check = { offerId, centerId, phase: "checking" };
  state.check = check;
  state.results.delete(offer.offer_id);
  renderCenters();
  const current = () => state.check === check && state.selected === offerId && state.centers.get(centerId) === center && actionFor(center, offer).can;
  const finish = () => {
    if (state.check === check) state.check = null;
  };
  let live = null;
  let failure = null;
  try {
    live = await openCenter(center.link);
  } catch (error) {
    failure = asFailure(error);
  }
  if (!current()) {
    entry.outcome = "abandoned";
    finish();
    renderCenters();
    return;
  }
  if (failure) {
    entry.outcome = "unavailable";
    entry.failure = failure.kind;
    finish();
    noteRequest(about, { status: "unconfirmed", message: `${failureText(failure, nameOf(center))} The offer could not be confirmed current, so no preview was opened and nothing was sent.` });
    return;
  }
  const plan = slotRequestPlan(offer, center, live, new Date());
  if (plan.problem) {
    entry.outcome = "refused-before-preview";
    entry.refusal = plan.kind;
    finish();
    markStale(center, live);
    noteRequest(about, { status: "refused", message: plan.problem });
    return;
  }
  check.phase = "preview";
  renderCenters();
  const target = { ...center, ...live, bridgeUrl: plan.bridgeUrl };
  const args = requestArgs(offer);
  const confirmed = `Offer version ${offer.offer_version} matches what ${live.records.center.name} publishes now, valid until ${fullDate(live.records.valid_until)}.`;
  const choice = await previewRequest(target, offer, args, confirmed, current);
  finish();
  entry.args = args;
  if (!choice.go) {
    entry.outcome = choice.changed ? "changed-during-preview" : choice.blocked ? "popup-blocked" : "cancelled";
    noteRequest(about, { status: "declined", message: choice.changed ? `${nameOf(center)} was asked again while this preview was open, so the preview closed. Nothing was sent.` : choice.blocked ? "Allow pop-ups for this page: the center confirms in its own window. Nothing was sent." : "Cancelled before anything was sent." });
    return;
  }
  let result;
  try {
    result = await requestSlot({ center: target, args, preview: async () => choice.popup });
  } catch (error) {
    entry.detail = String(error?.message ?? error);
    result = { status: "unknown", message: `${nameOf(center)}'s confirmation window did not report an outcome.` };
  }
  entry.outcome = result.status;
  entry.result = result;
  if (result.status === "refused") {
    try {
      const now = await openCenter(center.link);
      if (state.centers.get(centerId) === center) markStale(center, now);
    } catch (error) {
      entry.reread = asFailure(error).kind;
    }
  }
  noteRequest(about, result);
}

async function boot() {
  try {
    await start();
  } catch (error) {
    log.boot = String(error?.message ?? error);
    setMode("prepared", "Not loaded");
    const again = el("button", { className: "link", type: "button", textContent: "Reload" });
    again.onclick = () => location.reload();
    $("run-note").replaceChildren("The centers' prepared receipt could not be loaded. The private workspace is unaffected. ", again);
    $("run-note").hidden = false;
  }
}

async function start() {
  window.addEventListener("message", (event) => { if (seam.receive(event)) renderSeam(); });
  renderSeam();
  $("vault").addEventListener("load", () => { vaultLoaded = true; postVault(); });
  $("vault").src = "./vault/";
  $("live").onclick = () => askLive();
  startPlanner();
  $("add-center").onsubmit = async (event) => {
    event.preventDefault();
    const value = $("center-url").value.trim();
    if (value) $("add-note").textContent = (await addCenter(value)).said;
  };
  renderKey();
  renderJudge();
  const connected = await finishConnect();
  if (connected) {
    state.notice = connected.message;
    renderKey();
  }
  const prepared = await loadPrepared();
  setMode("prepared", "Prepared receipt");
  const revealed = reveal(prepared);
  for (const link of addedCenters()) {
    const remembered = rememberedCenter(link);
    setCenter(remembered.id, remembered);
  }
  renderCenters();
  const waiting = connected?.waitingAsk;
  if (waiting && (!waiting.ids || waiting.ids.every((id) => state.centers.get(id)?.records))) revealed.then(() => askLive(waiting.ids));
  await readRegistry([...new Set(prepared.centers.flatMap((c) => c.records.trials.map((t) => t.nct)))]);
}

boot();
