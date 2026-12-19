import { sameOriginAsset } from "../runtime/action-transport.js";
import { offerId, recordsExpired, slotId } from "../publisher/offer.js";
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
    requestable: !historical && cohort.status === "open" && cohort.slots_open > 0 && trial.requests !== "disabled",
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

function requestRefusal(offer, live, now) {
  if (recordsExpired(live, now)) return { kind: "expired", problem: `${live.center.name}'s records expired on ${fullDate(live.valid_until)}. This offer is historical; nothing was sent.` };
  if (live.records_version !== offer.offer_version) return { kind: "superseded", problem: `This offer is version ${offer.offer_version}; ${live.center.name} now publishes ${live.records_version}. Ask the center live to refresh; nothing was sent.` };
  return null;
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

const NOT_OPEN = { paused: "This cohort is paused at this site, so it takes no slot request.", closed: "This cohort is closed at this site, so it takes no slot request." };

export function offerAction(offer, { records, superseded = null, registryStatus = null, now = new Date() }) {
  if (superseded) return { can: false, kind: "superseded", why: `${records.center.name} now publishes ${superseded}; this offer is version ${offer.offer_version}. Ask the center live before requesting a slot.` };
  if (recordsExpired(records, now)) return { can: false, kind: "expired", why: `${records.center.name}'s records expired on ${fullDate(records.valid_until)}. Shown for reference; slot requests are off.` };
  if (offer.cohort.status !== "open") return { can: false, kind: offer.cohort.status, why: NOT_OPEN[offer.cohort.status] ?? "This cohort takes no slot request." };
  if (!(offer.cohort.slots_open > 0)) return { can: false, kind: "full", why: "No slot is open in this cohort right now." };
  if (offer.trial.requests === "disabled") return { can: false, kind: "no-requests", why: "This center takes no slot requests for this study." };
  if (registryStatus && registryStatus !== "RECRUITING") return { can: false, kind: "registry", why: `ClinicalTrials.gov lists this study as ${registryStatus.toLowerCase().replaceAll("_", " ")}, so slot requests are off.` };
  return { can: true, kind: "requestable", why: null };
}
