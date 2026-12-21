import { sameOriginAsset } from "../runtime/action-transport.js";
import { offerId, recordsExpired, requestBlock, slotId, takesRequests, visitPassed } from "../publisher/offer.js";
import { fullDate } from "./dates.js";

export function offersFrom(records, now = new Date()) {
  const historical = recordsExpired(records, now);
  return records.trials.flatMap((trial) => trial.cohorts.map((cohort) => ({
    offer_id: offerId(records.center.id, trial.nct, cohort.cohort_id),
    offer_version: records.records_version,
    slot_id: slotId(cohort),
    center: records.center,
    trial,
    cohort,
    historical,
    valid_until: records.valid_until,
    requestable: !historical && takesRequests(trial, cohort, now),
  })));
}

const COMPARED = ["status", "slots_open", "stipend", "first_visit"];

export function liveChanges(before, after) {
  const earlier = new Map(before.map((o) => [o.offer_id, o]));
  const now = new Set(after.map((o) => o.offer_id));
  const updated = after.flatMap((offer) => {
    const was = earlier.get(offer.offer_id);
    const changes = was ? COMPARED.filter((field) => was.cohort[field] !== offer.cohort[field]).map((field) => ({ field, from: was.cohort[field], to: offer.cohort[field] })) : [];
    if (was && !changes.length) return [];
    return [{ offer_id: offer.offer_id, added: !was, changes, quote: offer.evidence?.[0] ?? null }];
  });
  const removed = before.filter((o) => !now.has(o.offer_id)).map((o) => ({ offer_id: o.offer_id, removed: true, changes: [], quote: null }));
  return [...updated, ...removed];
}

export function requestProblem(offer, live, now = new Date()) {
  return requestRefusal(offer, live, now)?.problem ?? null;
}

const REFRESH = "Ask the center live to refresh; nothing was sent.";
const BEFORE_PREVIEW = {
  unknown: ({ live }) => `${live.center.name} no longer publishes this cohort. ${REFRESH}`,
  expired: ({ live }) => `${live.center.name}'s records expired on ${fullDate(live.valid_until)}. This offer is historical; nothing was sent.`,
  superseded: ({ live, offer }) => `This offer is version ${offer.offer_version}; ${live.center.name} now publishes ${live.records_version}. ${REFRESH}`,
  "no-requests": ({ live }) => `${live.center.name} takes no slot requests for this study now. Nothing was sent.`,
  "not-open": ({ live, cohort }) => `${cohort.label} is ${cohort.status} at ${live.center.name} now. ${REFRESH}`,
  "slot-changed": ({ live }) => `${live.center.name} now publishes a different first visit for this cohort. ${REFRESH}`,
  "visit-passed": ({ cohort }) => `The first visit on ${fullDate(cohort.first_visit)} has passed, so this slot can no longer be requested. Nothing was sent.`,
};

function requestRefusal(offer, live, now) {
  const block = requestBlock(live, offer, now);
  return block ? { kind: block.kind, problem: BEFORE_PREVIEW[block.kind]({ live, offer, cohort: block.cohort }) } : null;
}

export function slotRequestPlan(offer, center, live, now = new Date()) {
  const bridge = live.manifest.actions?.bridge;
  if (!bridge) return { kind: "no-requests", problem: `${live.records.center.name} takes no slot requests here. Nothing was sent.` };
  const refusal = requestRefusal(offer, live.records, now);
  if (refusal) return refusal;
  try {
    return { bridgeUrl: sameOriginAsset(center.origin, bridge) };
  } catch (error) {
    return { kind: "bridge", problem: `${live.records.center.name}'s manifest points its confirmation window away from ${new URL(center.origin).host} (${error.message}). Nothing was opened or sent.` };
  }
}

export function staleness(center, records, now = new Date()) {
  if (recordsExpired(records, now)) return "expired";
  return records.records_version === center.records.records_version ? null : "superseded";
}

export function supersededBy(offer, records) {
  const cohort = records.trials.find((t) => t.nct === offer.trial.nct)?.cohorts.find((c) => c.cohort_id === offer.cohort.cohort_id);
  return { offered: offer.offer_version, published: records.records_version, cohort: cohort ? { status: cohort.status, slots_open: cohort.slots_open, first_visit: cohort.first_visit } : null };
}

const NOT_OPEN = { paused: "This cohort is paused at this site, so it takes no slot request.", closed: "This cohort is closed at this site, so it takes no slot request." };

export function offerAction(offer, { records, superseded = null, registryStatus = null, now = new Date() }) {
  if (superseded) return { can: false, kind: "superseded", why: `${records.center.name} now publishes ${superseded}; this offer is version ${offer.offer_version}. Ask the center live before requesting a slot.` };
  if (recordsExpired(records, now)) return { can: false, kind: "expired", why: `${records.center.name}'s records expired on ${fullDate(records.valid_until)}. Shown for reference; slot requests are off.` };
  if (offer.cohort.status !== "open") return { can: false, kind: offer.cohort.status, why: NOT_OPEN[offer.cohort.status] ?? "This cohort takes no slot request." };
  if (!(offer.cohort.slots_open > 0)) return { can: false, kind: "full", why: "No slot is open in this cohort right now." };
  if (offer.trial.requests === "disabled") return { can: false, kind: "no-requests", why: "This center takes no slot requests for this study." };
  if (visitPassed(offer.cohort, now)) return { can: false, kind: "visit-passed", why: `The first visit on ${fullDate(offer.cohort.first_visit)} has passed, so this slot can no longer be requested.` };
  if (registryStatus && registryStatus !== "RECRUITING") return { can: false, kind: "registry", why: `ClinicalTrials.gov lists this study as ${registryStatus.toLowerCase().replaceAll("_", " ")}, so slot requests are off.` };
  return { can: true, kind: "requestable", why: null };
}

export function liveTally(centers, asked) {
  const from = centers.filter((c) => asked.has(c.id));
  return { asked: from, answered: from.filter((c) => c.shown && c.source === "live"), down: from.filter((c) => c.status === "unavailable") };
}

export function receiptLabel(centers, asked, published) {
  const { answered, down } = liveTally(centers, asked);
  if (!answered.length) return `Published ${fullDate(published)} · ${down.length ? "no live answer" : "not checked live yet"}`;
  const covered = centers.filter((c) => c.shown || asked.has(c.id));
  const at = new Date(Math.max(...answered.map((c) => c.at))).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `Live · ${answered.length} of ${covered.length} centers answered${down.length ? ` · ${down.length} unavailable` : ""} · ${at}`;
}

export function railStatus(centers, asked, published, asking) {
  if (asking) return { mode: "running", text: `Checking ${asking} center${asking === 1 ? "" : "s"}` };
  const { answered } = liveTally(centers, asked);
  if (!answered.length) return { mode: "prepared", text: published ? `Published ${fullDate(published)}` : "" };
  const at = new Date(Math.max(...answered.map((c) => c.at))).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return { mode: "live", text: `Live, checked ${at}` };
}

export const trialName = (offer) => offer.trial.short.split(" · ")[0];

export function unchangedText(answered) {
  const compared = new Set(answered.map((c) => c.comparedWith));
  if (compared.size > 1) return "No change since each center's last answer";
  return compared.has("live") ? "No change since the last live answer" : "No change from what the centers published";
}

export const resultApplies = (result, offer) => result.about.offer_id === offer.offer_id && result.about.offer_version === offer.offer_version && result.about.slot_id === offer.slot_id;
