export const OFFER_CONTRACT = "trialmatch-offer/v1";
export const REQUEST_ACTION = "request_prescreen_slot";
export const changedListing = (center) => `This listing has changed. Check ${center.name} for current slots.`;

const text = (maxLength = 600) => ({ type: "string", maxLength });
const list = (items, maxItems) => ({ type: "array", items, maxItems });

export const PROPOSAL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["contract", "records_version", "offers"],
  properties: {
    contract: { type: "string", enum: [OFFER_CONTRACT] },
    records_version: text(80),
    offers: list({
      type: "object",
      additionalProperties: false,
      required: ["nct", "cohort_id", "status", "slots_open", "stipend", "first_visit", "evidence"],
      properties: {
        nct: text(11),
        cohort_id: text(60),
        status: { type: "string", enum: ["open", "paused", "closed"] },
        slots_open: { type: "integer", minimum: 0, maximum: 99 },
        stipend: text(200),
        first_visit: text(10),
        evidence: list({
          type: "object",
          additionalProperties: false,
          required: ["memo_id", "quote"],
          properties: { memo_id: text(8), quote: text(400) },
        }, 4),
      },
    }, 12),
  },
};

export const REQUEST_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["offer_id", "offer_version", "slot_id", "request_nonce"],
  properties: {
    offer_id: { type: "string", maxLength: 120 },
    offer_version: { type: "string", maxLength: 80 },
    slot_id: { type: "string", maxLength: 80 },
    request_nonce: { type: "string", minLength: 32, maxLength: 64 },
  },
};

export const RECEIPT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "message"],
  properties: {
    status: { type: "string", enum: ["received", "refused", "unknown"] },
    message: { type: "string", maxLength: 600 },
    receipt_id: { type: "string", maxLength: 80 },
    received_at: { type: "string", maxLength: 40 },
    offer_id: { type: "string", maxLength: 120 },
    offer_version: { type: "string", maxLength: 80 },
    slot_id: { type: "string", maxLength: 80 },
    request_nonce: { type: "string", maxLength: 64 },
    read_back: { type: "boolean" },
  },
};

export const dayOf = (now) => now.toISOString().slice(0, 10);
export const recordsExpired = (records, now = new Date()) => dayOf(now) > records.valid_until;
export const offerId = (center, nct, cohort) => `${center}:${nct}:${cohort}`;
export const slotId = (cohort) => `${cohort.cohort_id}@${cohort.first_visit}`;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const visitPassed = (cohort, now = new Date()) => ISO_DAY.test(cohort.first_visit) && cohort.first_visit < dayOf(now);
export const takesRequests = (trial, cohort, now = new Date()) => cohort.status === "open" && cohort.slots_open > 0 && trial.requests !== "disabled" && !visitPassed(cohort, now);

export function findCohort(records, offer_id) {
  const [center, nct, cohortId] = String(offer_id).split(":");
  if (center !== records.center.id) return null;
  const trial = records.trials.find((t) => t.nct === nct);
  const cohort = trial?.cohorts.find((c) => c.cohort_id === cohortId);
  return cohort ? { trial, cohort } : null;
}

export function requestBlock(records, request, now = new Date()) {
  const found = findCohort(records, request.offer_id);
  if (!found) return { kind: "unknown" };
  const { trial, cohort } = found;
  if (recordsExpired(records, now)) return { kind: "expired", trial, cohort };
  if (request.offer_version !== records.records_version) return { kind: "superseded", trial, cohort };
  if (trial.requests === "disabled") return { kind: "no-requests", trial, cohort };
  if (cohort.status !== "open" || cohort.slots_open < 1) return { kind: "not-open", trial, cohort };
  if (request.slot_id !== slotId(cohort)) return { kind: "slot-changed", trial, cohort };
  if (visitPassed(cohort, now)) return { kind: "visit-passed", trial, cohort };
  return null;
}

export function readProposal(proposal, records, { now = new Date() } = {}) {
  const refusals = [];
  if (proposal?.contract !== OFFER_CONTRACT) return { ok: false, offers: [], refusals: [`Not a ${OFFER_CONTRACT} proposal`] };
  if (proposal.records_version !== records.records_version) return { ok: false, offers: [], refusals: [`Proposal cites records ${proposal.records_version}; ${records.center.name} publishes ${records.records_version}`] };
  if (recordsExpired(records, now)) return { ok: false, offers: [], refusals: [`${records.center.name}'s records expired on ${records.valid_until}`] };
  const offers = [];
  for (const offer of proposal.offers ?? []) {
    const trial = records.trials.find((t) => t.nct === offer.nct);
    const cohort = trial?.cohorts.find((c) => c.cohort_id === offer.cohort_id);
    const label = `${offer.nct} ${offer.cohort_id}`;
    if (!cohort) { refusals.push(`${label} is not in ${records.center.name}'s records`); continue; }
    const wrong = ["status", "slots_open", "stipend", "first_visit"].filter((key) => cohort[key] !== offer[key]);
    if (wrong.length) { refusals.push(`${label}: ${wrong.map((k) => `${k} ${JSON.stringify(offer[k])} ≠ records ${JSON.stringify(cohort[k])}`).join(", ")}`); continue; }
    const badQuote = (offer.evidence ?? []).find((e) => !records.memo.some((m) => m.id === e.memo_id && m.text.includes(e.quote)));
    if (badQuote) { refusals.push(`${label}: quote not found in memo ${badQuote.memo_id}`); continue; }
    if (!(offer.evidence ?? []).length) { refusals.push(`${label}: no memo quote`); continue; }
    const id = offerId(records.center.id, trial.nct, cohort.cohort_id);
    if (offers.some((o) => o.offer_id === id)) { refusals.push(`${label} is listed more than once; the repeat was ignored`); continue; }
    offers.push({
      offer_id: id,
      offer_version: records.records_version,
      slot_id: slotId(cohort),
      center: records.center,
      trial,
      cohort,
      evidence: offer.evidence,
      requestable: takesRequests(trial, cohort, now),
    });
  }
  const seen = new Set(offers.map((o) => o.offer_id));
  const missing = records.trials.flatMap((t) => t.cohorts.map((c) => offerId(records.center.id, t.nct, c.cohort_id))).filter((id) => !seen.has(id));
  return { ok: refusals.length === 0, offers, refusals, missing };
}
