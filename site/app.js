import { Engine } from "../runtime/engine.js";
import { OtariConnect } from "../runtime/otari-connect.js";
import { PUBLIC_BRIEF, asFailure, askCenter, failureText, forgetCenter, host, openCenter, splitLink } from "./centers.js";
import { fullDate } from "./dates.js";
import { OWN_RECEIPT, answerOf, chevron, el, resultBlock, showConsentDialog, showRequestPreview } from "./dialogs.js";
import { finishConnect, forgetKey, keepKey, startConnect, tabKey } from "./key.js";
import { requestArgs, requestSlot } from "./request.js";
import { readStudy, rulesetFromStudy } from "./rules.js";
import { liveChanges, liveTally, offerAction, offersFrom, railStatus, receiptLabel, resultApplies, slotRequestPlan, staleness, supersededBy, trialName, unchangedText } from "./offers.js";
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
  expanded: new Set(),
  unfolded: null,
  asking: 0,
  results: new Map(),
  receipts: [],
  check: null,
  asked: new Set(),
  liveBusy: false,
  plannerBusy: false,
  engine: null,
};
const log = { registryReads: [], runs: [], requests: [], planner: [], modelCalls: [], allowance: [] };
const seam = createSeam(() => document.getElementById("vault")?.contentWindow);
const numbers = new Map();
window.trialmatch = { state, log, seam: seam.counts };

const SITE = { open: "Open", paused: "Paused at this site", closed: "Closed at this site" };
const CHANGE = {
  status: (c) => `${SITE[c.from] ?? c.from} → ${SITE[c.to] ?? c.to}`,
  slots_open: (c) => `${c.from} → ${c.to} slot${c.to === 1 ? "" : "s"}`,
  first_visit: (c) => `first visit ${fullDate(c.from)} → ${fullDate(c.to)}`,
  stipend: (c) => `stipend now: ${c.to}`,
};
const changeText = (update) => (update.added ? "New cohort" : update.removed ? "No longer offered" : update.changes.map((c) => CHANGE[c.field](c)).join(", "));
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

function availabilityText(centers) {
  if (!state.prepared?.published) return null;
  const { answered, down } = liveTally(centers, state.asked);
  if (!answered.length) return `As published by the centers on ${fullDate(state.prepared.published)}. ${down.length ? "A live check got no answer." : "Not re-checked before this export."}`;
  const covered = centers.filter((c) => c.shown || state.asked.has(c.id)).length;
  const at = new Date(Math.max(...answered.map((c) => c.at)));
  const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `Checked live on ${day} at ${time}. ${answered.length} of ${covered} centers answered${down.length ? `; ${down.length} did not answer` : ""}.`;
}

let vaultLoaded = false;
function postVault() {
  if (!vaultLoaded) return;
  const centers = [...state.centers.values()];
  const offers = centers.filter((c) => c.shown).flatMap((c) => c.offers.map((offer) => vaultOffer(c, offer)));
  const needed = new Set(offers.map((o) => o.nct));
  const rulesets = [...state.rulesets.values()].filter((r) => needed.has(r.nct));
  seam.deliver({ type: "trialmatch-public/v1", rulesets, offers, receipt: { label: receiptLabel(centers, state.asked, state.prepared?.published ?? ""), availability: availabilityText(centers) } });
  renderSeam();
}

function renderSeam() {
  const sent = seam.counts.bytes.toLocaleString("en-GB");
  $("bytes-sent").textContent = sent;
  $("privacy").toggleAttribute("data-breach", seam.counts.bytes > 0);
  $("privacy-label").textContent = seam.counts.bytes > 0 ? `${sent} bytes left the workspace` : "Privacy";
}

function startPrivacy() {
  const show = (open) => {
    $("privacy-pop").hidden = !open;
    $("privacy").setAttribute("aria-expanded", String(open));
  };
  $("privacy").onclick = () => show($("privacy-pop").hidden);
  document.addEventListener("pointerdown", (event) => { if (!event.target.closest(".privacy-wrap")) show(false); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") show(false); });
  window.addEventListener("blur", () => show(false));
}

function renderStatus() {
  const status = railStatus([...state.centers.values()], state.asked, state.prepared?.published ?? "", state.asking);
  state.mode = status.mode;
  $("run-meta").textContent = status.text;
  $("run-meta").dataset.mode = status.mode;
  $("live").textContent = status.mode === "live" ? "Check again" : "Check live availability";
}

const pad = (n) => String(n).padStart(2, "0");
const SLIP_STATE = { prepared: "prepared", asking: "asking", live: "live", partial: "partial", unavailable: "unavailable", added: "prepared" };
const nameOf = (center) => center.records?.center.name ?? host(center.origin);
const ours = (center) => Boolean(state.prepared?.centers.some((c) => c.id === center.id));
const clock = (at) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function slipRecord(center) {
  if (center.source !== "live" || center.status === "unavailable") return null;
  const published = center.records.published;
  return `Checked live at ${clock(center.at)}.${published ? ` Published ${fullDate(published)}.` : ""}`;
}

function actionFor(center, offer) {
  return offerAction(offer, { records: center.records, superseded: center.superseded?.records_version ?? null, registryStatus: state.registry.get(offer.trial.nct)?.status ?? null });
}

function select(offerId) {
  state.check = null;
  state.opened = state.selected === offerId ? null : offerId;
  state.selected = offerId;
  if (vaultLoaded) seam.select(offerId);
  renderCenters();
}

function toggleCenter(id) {
  if (state.expanded.delete(id)) state.unfolded = null;
  else {
    state.expanded.add(id);
    state.unfolded = id;
  }
  renderCenters();
}

const SENT = new Set(["received", "unknown"]);
const receiptsFor = (offerId) => state.receipts.filter((r) => r.about.offer_id === offerId);

function requestButton(center, offer, result) {
  const checking = state.check?.offerId === offer.offer_id && state.check.phase === "checking";
  const button = el("button", { className: "btn quiet request", type: "button", disabled: checking, textContent: checking ? "Checking…" : result?.status === "unconfirmed" ? "Try again" : "Request a slot" });
  button.dataset.focusKey = `request:${offer.offer_id}`;
  button.onclick = () => {
    if (state.selected !== offer.offer_id) select(offer.offer_id);
    startRequest(center.id, offer.offer_id);
  };
  return button;
}

function offerDetail(center, offer, action, update, result, id) {
  const reg = state.registry.get(offer.trial.nct);
  const records = center.records;
  const registry = !reg ? "Reading the registry…" : reg.error ? "Unavailable just now" : `${title(reg.status)}, record updated ${fullDate(reg.version)}`;
  const facts = el("dl", { className: "facts" },
    el("dt", { textContent: "Study" }), el("dd", {}, el("a", { className: "nct", href: `https://clinicaltrials.gov/study/${offer.trial.nct}`, target: "_blank", rel: "noopener noreferrer", textContent: offer.trial.nct })),
    el("dt", { textContent: "Registry" }), el("dd", { textContent: registry }),
    el("dt", { textContent: "Stipend" }), el("dd", { textContent: offer.cohort.stipend === "none" ? "None published" : offer.cohort.stipend }),
    el("dt", { textContent: "Offer" }), el("dd", { textContent: `${records.published ? `Published ${fullDate(records.published)}, valid` : "Valid"} until ${fullDate(records.valid_until)}` }));
  const why = action.can || result?.status === "refused" ? null : el("p", { className: "offer-why", textContent: action.why });
  const ask = action.kind === "superseded" ? el("button", { className: "btn quiet", type: "button", disabled: state.liveBusy, textContent: `Check ${nameOf(center)} live` }) : null;
  if (ask) {
    ask.dataset.focusKey = `ask:${center.id}`;
    ask.onclick = () => askLive([center.id]);
  }
  const live = update ? el("div", { className: "live-update" },
    el("strong", { textContent: "Updated live from center agent" }),
    el("span", { className: "change", textContent: changeText(update) }),
    update.quote ? el("q", { textContent: update.quote.quote }) : null,
    update.quote ? el("span", { className: "quote-check", textContent: "Quoted word for word from the center's memo" }) : null) : null;
  return el("div", { className: `offer-detail${state.opened === offer.offer_id ? " is-new" : ""}`, id, role: "region", ariaLabel: `${trialName(offer)} details` }, live, facts, why, ask, result ? resultBlock(result) : null, ...receiptsFor(offer.offer_id).map((r) => resultBlock(r)));
}

function offerRow(center, offer) {
  const reg = state.registry.get(offer.trial.nct);
  const action = actionFor(center, offer);
  const stale = ["expired", "superseded", "visit-passed"].includes(action.kind);
  const open = !stale && offer.cohort.status === "open";
  const published = open && center.source !== "live";
  const update = center.updates?.find((u) => u.offer_id === offer.offer_id);
  const receipts = receiptsFor(offer.offer_id).filter((r) => r.status === "received");
  const requested = receipts.some((r) => resultApplies(r, offer));
  const selected = state.selected === offer.offer_id;
  const noted = state.results.get(offer.offer_id);
  const result = noted && resultApplies(noted, offer) ? noted : null;
  const id = `offer-detail-${pad(numberOf(offer))}`;
  const flag = action.kind === "expired" ? "Records expired" : action.kind === "superseded" ? "Superseded, check live" : action.kind === "visit-passed" ? "Visit passed" : reg?.status === "RECRUITING" && !open ? "Registry says recruiting" : "";
  const pick = el("button", { className: "offer-pick", type: "button", ariaExpanded: String(selected) },
    el("span", { className: "offer-t", textContent: trialName(offer) }),
    el("span", { className: "offer-c", textContent: offer.cohort.label }));
  if (selected) pick.setAttribute("aria-controls", id);
  pick.dataset.focusKey = `pick:${offer.offer_id}`;
  pick.onclick = () => select(offer.offer_id);
  const cells = el("div", { className: "cells" },
    stale ? null : published ? el("span", { textContent: "Not checked live" }) :
      el("span", { className: `st st-${offer.cohort.status}` }, el("i", { ariaHidden: "true" }), SITE[offer.cohort.status] ?? offer.cohort.status),
    open ? el("span", { className: "sl", textContent: `${offer.cohort.slots_open} slot${offer.cohort.slots_open === 1 ? "" : "s"}` }) : null,
    open ? el("span", { className: "visit", textContent: `First visit ${fullDate(offer.cohort.first_visit)}` }) : null,
    update && !stale ? el("span", { className: "updated", textContent: "Updated" }) : null,
    flag ? el("span", { className: "flag", textContent: flag }) : null);
  const row = el("li", { className: `offer${update ? " updated" : ""}${selected ? " selected" : ""}` }, pick, cells,
    receipts.length && !selected ? el("span", { className: "row-note", textContent: ours(center) ? OWN_RECEIPT : "Receipt recorded" }) : null,
    action.can && !requested ? requestButton(center, offer, result) : null,
    selected ? offerDetail(center, offer, action, update, result, id) : null);
  row.dataset.offer = offer.offer_id;
  row.dataset.action = action.kind;
  return row;
}

function centerBody(center, listed, id) {
  const body = el("div", { className: `slip-body${state.unfolded === center.id ? " is-new" : ""}`, id });
  const record = slipRecord(center);
  if (record) body.append(el("p", { className: "slip-rec", textContent: record }));
  if (center.reason) body.append(el("p", { className: "slip-reason", textContent: center.reason }));
  if (center.status === "unavailable") {
    const retry = el("button", { className: "btn quiet retry", type: "button", disabled: state.liveBusy, textContent: `Retry ${nameOf(center)}` });
    retry.dataset.focusKey = `retry:${center.id}`;
    retry.onclick = () => retryCenter(center.id);
    body.append(el("div", { className: "slip-retry" }, retry));
  }
  if (center.status === "remembered") {
    const load = el("button", { className: "btn quiet", type: "button", disabled: Boolean(center.loading), textContent: `Load ${host(center.origin)}` });
    load.dataset.focusKey = `load:${center.id}`;
    load.onclick = () => reloadCenter(center);
    const drop = el("button", { className: "link", type: "button", textContent: "Remove" });
    drop.dataset.focusKey = `drop:${center.id}`;
    drop.onclick = () => dropCenter(center);
    body.append(el("div", { className: "slip-retry" }, load, drop));
  }
  const unlisted = state.receipts.filter((r) => r.about.center === center.id && !listed.some((o) => o.offer_id === r.about.offer_id));
  if (unlisted.length) body.append(el("div", { className: "slip-receipts" }, ...unlisted.map((r) => resultBlock(r, true))));
  if (listed.length) body.append(el("ul", { className: "offers" }, ...listed.map((offer) => offerRow(center, offer))));
  return body;
}

function centerCard(center) {
  const open = state.expanded.has(center.id);
  const listed = center.shown ? center.offers : [];
  const updates = (center.updates ?? []).length;
  const bodyId = `center-body-${center.id}`;
  const head = el("button", { className: "slip-head", type: "button", ariaExpanded: String(open) },
    el("span", {},
      el("span", { className: "slip-name", textContent: nameOf(center) }),
      el("span", { className: "slip-kind", textContent: ours(center) ? "Test center" : "Added by you" })),
    el("span", { className: "slip-side" },
      el("span", {},
        updates ? el("span", { className: "slip-new", textContent: `${updates} update${updates === 1 ? "" : "s"}` }) : null,
        listed.length ? el("span", { className: "slip-count", textContent: `${listed.length} cohort${listed.length === 1 ? "" : "s"}` }) : null),
      el("span", { className: "slip-state", textContent: center.statusText })),
    chevron());
  if (open) head.setAttribute("aria-controls", bodyId);
  head.dataset.focusKey = `center:${center.id}`;
  head.onclick = () => toggleCenter(center.id);
  const card = el("li", { className: `slip center-${center.status}` }, head, open ? centerBody(center, listed, bodyId) : null);
  card.dataset.center = center.id;
  card.dataset.state = SLIP_STATE[center.status] ?? "prepared";
  return card;
}

function renderCenters() {
  const focused = document.activeElement?.dataset?.focusKey;
  const all = [...state.centers.values()];
  renderStatus();
  $("centers").replaceChildren(...all.map(centerCard));
  state.opened = null;
  state.unfolded = null;
  if (focused) document.querySelector(`[data-focus-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  const added = all.filter((c) => !ours(c));
  $("added-note").hidden = !added.length;
  $("added-note").textContent = added.length ? `Added by you: ${[...new Set(added.map((c) => host(c.origin)))].join(", ")}. Not run or verified by TrialMatch.` : "";
  $("run-note").textContent = state.notice ?? "";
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
  $("registry-meta").textContent = done.length ? `${done.length} ${done.length === 1 ? "study" : "studies"}` : "";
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
  return { id, link, origin, network, records, manifest, source, offers, historical, shown: true, status: source === "live" ? "live" : "prepared", statusText: source === "live" ? "Answered" : historical ? "Historical" : "", reason: historical ? `Records valid until ${fullDate(records.valid_until)} have expired. Shown for reference; slot requests are off.` : null, superseded: null, at: Date.now() };
}

async function loadPrepared() {
  const response = await fetch("./prepared.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`prepared.json answered ${response.status}`);
  const prepared = await response.json();
  state.prepared = prepared;
  for (const r of prepared.rulesets) state.rulesets.set(r.nct, r);
  return prepared;
}

function showPrepared(prepared) {
  for (const c of prepared.centers) {
    const center = centerFromRecords({ ...c, source: "prepared" });
    center.offers.forEach(numberOf);
    setCenter(c.id, center);
  }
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
  setCenter(id, { ...centerFromRecords({ id, link: center.link, records: center.records, manifest: center.manifest, source: "added" }), shown: false, status: "added", statusText: "Not asked yet", reason: `${host(center.origin)} describes itself as “${center.records.center.label}”. TrialMatch does not run it. Check live availability to get its cohorts from its own agent.` });
  state.expanded.add(id);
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

const FUNDED = Object.freeze({ funded: true, key: "", router: "", model: "" });
const namesOf = (centers) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(centers.map(nameOf));
const DECLINED_SAID = {
  "ran-out": (centers) => `Free live checks ran out before ${namesOf(centers)} answered. Their published cohorts are shown.`,
  stalled: (centers) => `Free live checks could not finish for ${namesOf(centers)}. Their published cohorts are shown.`,
};

async function publicAllowance() {
  const read = { at: new Date().toISOString() };
  log.allowance.push(read);
  let response;
  try {
    response = await fetch("/api/public-otari/status", { cache: "no-store" });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    read.failure = error.message;
    return { open: false, reason: "unavailable" };
  }
  read.status = response.status;
  if (response.status === 429) return { open: false, reason: "exhausted" };
  if (!response.ok) return { open: false, reason: "unavailable" };
  const status = await response.json();
  read.remaining = status.remaining;
  if (status.active && status.remaining > 0) return { open: true };
  return { open: false, reason: status.reason === "quota_exhausted" ? "exhausted" : "unavailable" };
}

function consentCard(centers, setup, reason) {
  return showConsentDialog(centers, setup, reason, {
    nameOf,
    ours,
    judgeToken: judge.token,
    onOwnKey: () => {
      state.engine = null;
      renderKey();
    },
  });
}

function endJudge() {
  clearJudge(sessionStorage);
  judge.token = null;
  state.engine = null;
  $("judge").hidden = true;
  renderKey();
}

async function renderJudge() {
  if (!judge.token && judge.address === null) return;
  const note = $("judge");
  note.hidden = false;
  const status = judge.token ? await judgeStatus(judge.token) : { active: false };
  note.dataset.state = status.active ? "active" : "refused";
  $("judge-text").textContent = status.active ? "Judge access active" : "Judge link not recognised";
  $("judge-clear").hidden = !status.active;
  $("judge-clear").onclick = endJudge;
  if (!status.active) {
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
    ? "Judge access, no key needed"
    : `${shown.provider} key ••••${shown.keyEnd}, ${MODEL || shown.model}, sent only to ${shown.host}`;
}

const SANDBOX = new URL("../runtime/sandbox-worker.js", import.meta.url).href;
let ownKeyRoute = null;

// WHY: the runtime probes any router override that differs from the site's default; a key for the site's published own-key route needs no override.
async function overrideFor(setup) {
  const router = setup.router || OtariConnect.routerFor(setup.key);
  if (ownKeyRoute === null) {
    const response = await fetch("./agent-manifest.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`agent-manifest.json answered ${response.status}`);
    ownKeyRoute = (await response.json()).llm_router.byok_router;
  }
  return router === ownKeyRoute ? "" : router;
}

async function engineFor(setup) {
  const same = state.engine && state.engine.byokKey === setup.key && state.engine.setupRouter === setup.router && state.engine.setupModel === setup.model;
  const engine = same ? state.engine : setup.funded
    ? new Engine({ originUrl: location.origin, sandboxWorkerUrl: SANDBOX })
    : new Engine({ originUrl: location.origin, byokKey: setup.key, routerOverride: await overrideFor(setup), modelOverride: MODEL || setup.model, sandboxWorkerUrl: SANDBOX });
  // WHY: nsdeploy otherwise discovers actions in cross-origin frames. Center agents have no actions here. Only the user's confirmation window loads them.
  engine.actions.remoteLoads = new Map([...state.centers.values()].map(({ origin, network }) => [engine.registry.cacheKey(origin, network), Promise.resolve()]));
  if (same) return engine;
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
    meta.textContent = `${said} in ${((performance.now() - started) / 1000).toFixed(1)} s, ${calls.length} model call${calls.length === 1 ? "" : "s"}${hosts ? ` to ${hosts}` : ""}, ${seam.counts.bytes.toLocaleString("en-GB")} report bytes sent`;
  };
  return {
    on(event) {
      if (event.type === "tool.started") {
        const step = stepOf(event);
        const out = el("span", { className: "step-out", textContent: "…" });
        const row = el("li", {}, el("span", { className: "step-who", textContent: `${step.by} →` }), el("span", { className: "step-name", textContent: step.name }), el("span", { className: "step-kind", textContent: step.kind }), out);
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
    engineFor(kept.setup).catch((error) => { $("planner-note").textContent = plannerProblem(error); });
  };
  $("planner-connect").onclick = () => startConnect((said) => { $("planner-key-note").textContent = said; }, null);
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

const WITHHELD = "Its cohorts are withheld until it answers. The other centers are unaffected.";

function settleCenter(c, result, live) {
  if (result.status === "answered") {
    const offers = result.read.offers;
    const complete = result.read.ok && !result.read.missing.length;
    return { ...c, ...live, source: "live", offers, updates: liveChanges(c.shown ? c.offers : c.withheld ?? [], offers), comparedWith: c.source === "live" ? "live" : "prepared", withheld: null, shown: true, superseded: null, at: Date.now(), status: complete ? "live" : "partial", statusText: complete ? "Answered" : "Answered in part", reason: [...result.read.refusals, ...(result.read.missing.length ? [`Not offered by the agent: ${result.read.missing.join(", ")}`] : [])].join(" · ") || null };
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

const MODEL_SIDE = new Set(["agent", "no-proposal"]);

const NO_FALLBACK = Object.freeze({ cut: [], reason: null });

// WHY: the control that opened a dialog is disabled or redrawn meanwhile, so the dialog cannot hand focus back to it. Focus then rests on the page, or for a moment still on a button inside the closed dialog.
function refocus(keys) {
  if (document.activeElement !== document.body && document.activeElement.checkVisibility()) return;
  const opener = keys.map((key) => document.querySelector(`[data-focus-key="${CSS.escape(key)}"]:enabled`)).find(Boolean);
  (opener ?? $("live")).focus({ preventScroll: true });
}

async function runAsk(ids, { consent, reason = null, returnTo = null }) {
  if (state.liveBusy) return NO_FALLBACK;
  state.liveBusy = true;
  state.notice = null;
  const opener = document.activeElement?.dataset?.focusKey;
  $("live").disabled = true;
  const run = { started: new Date().toISOString(), centers: [], retry: !consent };
  const before = new Map(state.centers);
  const askedBefore = new Set(state.asked);
  try {
    const candidates = [...state.centers.values()].filter((c) => c.records && (!ids || ids.includes(c.id)));
    let setup = activeSetup();
    let blocked = null;
    if (!setup) {
      // WHY: a check that is here because the free one just failed goes straight to the visitor's own key.
      const allowance = reason ? { open: false, reason } : await publicAllowance();
      if (allowance.open) setup = FUNDED;
      else blocked = allowance.reason;
    }
    let chosen = candidates.map((c) => c.id);
    if (consent || !setup) ({ setup = null, chosen } = await consentCard(candidates, setup, blocked));
    run.allowed = chosen;
    run.blocked = blocked;
    if (!chosen.length) {
      run.outcome = "declined";
      state.notice = DECLINED_SAID[reason]?.(candidates) ?? "No center was asked.";
      return NO_FALLBACK;
    }
    run.model = setup.funded ? "site-funded" : MODEL || "site default";
    const allowAt = performance.now();
    run.allowAt = allowAt;
    const picked = candidates.filter((c) => chosen.includes(c.id));
    for (const c of picked) setCenter(c.id, { ...c, status: "asking", statusText: "Asking…", reason: null });
    state.asking = picked.length;
    renderCenters();
    let engine;
    try {
      engine = await engineFor(setup);
    } catch (error) {
      run.outcome = "not started";
      run.detail = String(error?.message ?? error);
      for (const c of picked) setCenter(c.id, before.get(c.id));
      state.notice = "The live check could not start, so no center was contacted. Try again.";
      return NO_FALLBACK;
    }
    for (const c of picked) {
      engine.runtimeAllowedPeers.add(c.origin);
      state.asked.add(c.id);
    }
    await Promise.all(picked.map((c) => askOne(engine, c, allowAt, run)));
    run.totalMs = Math.round(performance.now() - allowAt);
    run.outcome = "ran";
    // WHY: a free check that failed on the model side, whether the allowance ran out or the relay or provider was down, is not the center's answer. Its earlier offers come back and the visitor is offered their own key.
    const cut = setup.funded ? picked.filter((c) => MODEL_SIDE.has(run.centers.find((r) => r.id === c.id)?.failure)) : [];
    run.fallback = !cut.length ? null : (await publicAllowance()).open ? "stalled" : "ran-out";
    for (const c of cut) {
      setCenter(c.id, before.get(c.id));
      if (!askedBefore.has(c.id)) state.asked.delete(c.id);
    }
    run.cut = cut.map((c) => c.id);
    if (cut.length) postVault();
    for (const c of picked) if (state.centers.get(c.id).status === "unavailable") state.expanded.add(c.id);
    const updates = picked.flatMap((c) => (state.centers.get(c.id).updates ?? []).map((u) => ({ center: c.id, ...u })));
    run.updates = updates;
    state.asking = 0;
    renderLive();
    return { cut: run.cut, reason: run.fallback };
  } finally {
    log.runs.push(run);
    state.liveBusy = false;
    state.asking = 0;
    $("live").disabled = false;
    renderCenters();
    refocus(returnTo ?? (opener ? [opener] : []));
  }
}

async function checkLive(ids, options) {
  const { cut, reason } = await runAsk(ids, options);
  if (cut.length) await runAsk(cut, { ...options, consent: true, reason });
}

const askLive = (ids = null) => checkLive(ids, { consent: true });
const retryCenter = (id) => checkLive([id], { consent: false });

function renderLive() {
  const { asked, answered, down } = liveTally([...state.centers.values()], state.asked);
  const banner = $("live-banner");
  banner.hidden = !asked.length;
  if (!asked.length) return;
  const updates = answered.flatMap((center) => (center.updates ?? []).map((update) => ({ center, update })));
  banner.dataset.state = down.length ? "partial" : "live";
  const offerOf = (center, id) => center.offers.find((o) => o.offer_id === id) ?? center.offers[0];
  banner.replaceChildren(...[
    el("strong", { textContent: `${answered.length} of ${asked.length} centers answered live` }),
    ...down.map((center) => el("span", { className: "banner-down" }, el("b", { textContent: nameOf(center) }), " unavailable, retry in its row")),
    ...updates.map(({ center, update }) => el("span", { className: "banner-update" }, el("b", { textContent: "Updated live" }), ` ${center.records.center.name}, ${update.removed ? update.offer_id : trialName(offerOf(center, update.offer_id))}: ${changeText(update)}`)),
    updates.length || down.length ? null : el("span", { textContent: unchangedText(answered) }),
  ].filter(Boolean));
}

function previewRequest(center, offer, args, check, current) {
  return showRequestPreview(center, offer, args, check, current, { ours });
}

function noteRequest(about, result) {
  if (SENT.has(result.status)) state.receipts.push({ ...result, about });
  else state.results.set(about.offer_id, { ...result, about });
  renderCenters();
  refocus([`request:${about.offer_id}`, `pick:${about.offer_id}`]);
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
  const about = { center: centerId, center_name: nameOf(center), origin: center.origin, own: ours(center), offer_id: offer.offer_id, offer_version: offer.offer_version, slot_id: offer.slot_id, nct: offer.trial.nct, name: trialName(offer), label: offer.cohort.label };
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
    if (plan.kind === "superseded") {
      renderCenters();
      await checkLive([centerId], { consent: true, returnTo: [`request:${offerId}`, `ask:${centerId}`, `pick:${offerId}`] });
      return;
    }
    noteRequest(about, { status: "refused", message: plan.problem });
    return;
  }
  check.phase = "preview";
  renderCenters();
  const target = { ...center, ...live, bridgeUrl: plan.bridgeUrl };
  const args = requestArgs(offer);
  const confirmed = `${live.records.center.name} still publishes this offer, valid until ${fullDate(live.records.valid_until)}. It confirms the request in its own window.`;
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
    const again = el("button", { className: "link", type: "button", textContent: "Reload" });
    again.onclick = () => location.reload();
    $("run-note").replaceChildren("The centers' published cohorts could not be loaded. The private workspace is unaffected. ", again);
  }
}

async function start() {
  window.addEventListener("message", (event) => { if (seam.receive(event)) renderSeam(); });
  renderSeam();
  startPrivacy();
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
  const [connected, prepared] = await Promise.all([finishConnect(), loadPrepared()]);
  if (connected) {
    state.notice = connected.message;
    renderKey();
    if (connected.status === "connected" && !connected.waitingAsk) $("agents").open = true;
  }
  showPrepared(prepared);
  for (const link of addedCenters()) {
    const remembered = rememberedCenter(link);
    setCenter(remembered.id, remembered);
    state.expanded.add(remembered.id);
  }
  renderCenters();
  renderRegistry();
  postVault();
  const waiting = connected?.waitingAsk;
  if (waiting && (!waiting.ids || waiting.ids.every((id) => state.centers.get(id)?.records))) askLive(waiting.ids);
  await readRegistry([...new Set(prepared.centers.flatMap((c) => c.records.trials.map((t) => t.nct)))]);
}

boot();
