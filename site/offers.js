import { sameOriginAsset } from "../runtime/action-transport.js";
import { offerId, recordsExpired, slotId } from "../publisher/offer.js";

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
  if (recordsExpired(live, now)) return `${live.center.name}'s records expired on ${live.valid_until}. This offer is historical; nothing was sent.`;
  if (live.records_version !== offer.offer_version) return `This offer is version ${offer.offer_version}; ${live.center.name} now publishes ${live.records_version}. Ask the centers live to refresh; nothing was sent.`;
  return null;
}

export function slotRequestPlan(offer, center, live, now = new Date()) {
  const bridge = live.manifest.actions?.bridge;
  if (!bridge) return { problem: `${live.records.center.name} takes no slot requests here. Nothing was sent.` };
  const problem = requestProblem(offer, live.records, now);
  if (problem) return { problem };
  try {
    return { bridgeUrl: sameOriginAsset(center.origin, bridge) };
  } catch (error) {
    return { problem: `${live.records.center.name}'s manifest points its confirmation window away from ${new URL(center.origin).host} (${error.message}). Nothing was opened or sent.` };
  }
}
